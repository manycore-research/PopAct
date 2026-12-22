"""Prepare first-read selections locally; publish a new output directory."""
import argparse
import json
import math
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from time import perf_counter

from PIL import Image, ImageOps
from plan_generation import asset_routes as routes


# Accept category and preparation values from earlier scoring files.
LEGACY_CATEGORIES = {
    "\u5305\u88c5\u4e0e\u54c1\u724c\u6807\u8bc6": "Packaging and branding",
    "\u6d88\u8d39\u7535\u5b50\u4e0e\u786c\u8d28\u5916\u58f3": "Consumer electronics and rigid housings",
    "\u8f6f\u5305\u4e0e\u7b80\u6d01\u5bb6\u5177": "Upholstered objects and simple furniture",
    "\u7ec4\u5408\u4e0e\u88c5\u9970\u5bb6\u5177": "Modular and decorative furniture",
    "\u670d\u88c5\u4e0e\u8863\u88d9": "Clothing and dresses",
    "\u978b\u5c65\u3001\u624b\u5957\u4e0e\u62a4\u5177": "Footwear, gloves, and protective gear",
    "\u89c4\u5219\u96f6\u4ef6\u4e0e\u786c\u58f3\u8bbe\u5907": "Regular parts and hard-shell equipment",
    "\u7ba1\u8def\u3001\u5173\u8282\u4e0e\u64cd\u4f5c\u8bbe\u5907": "Pipes, joints, and controls",
    "\u81ea\u7136\u7269\u4e0e\u65e7\u5316\u9053\u5177": "Natural objects and weathered props",
    "\u96d5\u9970\u4e0e\u56fe\u6848\u9053\u5177": "Carved and patterned props",
    "\u900f\u660e\u676f\u74f6\u4e0e\u5bb6\u5177": "Transparent drinkware, bottles, and furniture",
    "\u5f69\u8272\u73bb\u7483\u4e0e\u6db2\u4f53\u7ec4\u5408": "Colored glass and liquids",
    "\u4eba\u7269\u4e0e\u89d2\u8272": "People and characters",
    "\u7c97\u679d\u5bbd\u53f6": "Thick branches and broad leaves",
    "\u7ec6\u679d\u53f6\u3001\u82b1\u74e3": "Fine twigs, leaves, and petals",
    "\u5f85\u5f52\u7c7b": "unclassified",
}
LEGACY_PREPARATION = {
    "\u76f4\u9001": "source",
    "\u88c1\u5207": "crop",
    "\u5c40\u90e8\u8865\u56fe": "repair",
}
LEGACY_IMAGE_ROUTE = "\u56fe\u751f"


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def prepare(source, rows, output):
    start = perf_counter()
    categories = routes()
    selected = []
    for row in rows:
        if row["route"] == "Blender":
            continue
        scores = row["scores"]
        if (row["route"] not in ("image-to-3d", LEGACY_IMAGE_ROUTE) or len(scores) != 4 or
                not all(type(v) is int and 0 <= v <= limit for v, limit in zip(scores, (30, 30, 30, 10))) or
                sum(scores) < 79):
            raise ValueError(f"Invalid selection: {row}")
        selected.append({**row, "route": "image-to-3d"})
    if output.exists():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp) / "inputs"
        work.mkdir()
        t = perf_counter()
        if selected:
            with Image.open(source) as original:
                image = ImageOps.exif_transpose(original).copy()
        decode = perf_counter() - t
        audit, ready, seen = [], [], set()
        for row in selected:
            entry = {"id": row.get("id"), "crop_seconds": 0, "write_seconds": 0}
            audit.append(entry)
            try:
                key = row["id"]
                if not re.fullmatch(r"[A-Za-z0-9_-]+", key) or key.lower() in seen:
                    raise ValueError("Invalid or duplicate asset ID")
                seen.add(key.lower())
                mode = LEGACY_PREPARATION.get(row["prep"], row["prep"])
                category = row.get("category")
                row["prep"] = mode
                if isinstance(category, str):
                    category = LEGACY_CATEGORIES.get(category, category)
                    row["category"] = category
                box = row["bbox"]
                if mode not in ("source", "crop", "repair") or len(box) != 4 or not all(type(v) in (int,float) and 0 <= v <= 1 for v in box):
                    raise ValueError("Invalid preparation method or normalized coordinates")
                x1,y1,x2,y2 = box
                if not (x1 < x2 and y1 < y2):
                    raise ValueError("Empty or reversed box")
                w,h = image.size
                px = (math.floor(x1*w), math.floor(y1*h), math.ceil(x2*w), math.ceil(y2*h))
                entry["pixels"] = px
                t = perf_counter()
                crop = image.crop(px)
                entry["crop_seconds"] = perf_counter()-t
                t = perf_counter()
                crop.save(work / (key+".png"))
                entry["crop"] = key+".png"
                entry["write_seconds"] = perf_counter()-t
                if mode == "repair":
                    entry["status"] = "needs-repair"
                    continue
                if category not in categories:
                    raise ValueError("Category has no configured route")
                filename = entry["crop"]
                if mode == "source":
                    filename = key+"-source"+source.suffix
                    t = perf_counter()
                    shutil.copyfile(source, work / filename)
                    entry["write_seconds"] += perf_counter()-t
                ready.append(dict(id=key, category=category, image=filename))
                entry["status"] = "ready"
            except (ValueError, KeyError, TypeError) as exc:
                entry.update(status="needs-review", error=str(exc))
        write_json(work / "pending.json", selected)
        write_json(work/"ready.json",ready)
        write_json(work/"preparation.json",dict(decode_seconds=decode,items=audit,elapsed_seconds=perf_counter()-start))
        work.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "scores", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    prepare(args.source, json.loads(args.scores.read_text(encoding="utf-8-sig")), args.output)
