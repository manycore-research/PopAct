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
        if (row["route"] != "图生" or len(scores) != 4 or
                not all(type(v) is int and 0 <= v <= limit for v, limit in zip(scores, (30, 30, 30, 10))) or
                sum(scores) < 79):
            raise ValueError(f"Invalid selection: {row}")
        selected.append(row)
    if output.exists():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp) / "inputs"
        work.mkdir()
        write_json(work / "pending.json", selected)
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
                mode = row["prep"]
                box = row["bbox"]
                if mode not in ("直送", "裁切", "局部补图") or len(box) != 4 or not all(type(v) in (int,float) and 0 <= v <= 1 for v in box):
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
                if mode == "局部补图":
                    entry["status"] = "待补图"
                    continue
                if row["category"] not in categories:
                    raise ValueError("Category has no configured route")
                filename = entry["crop"]
                if mode == "直送":
                    filename = key+"-source"+source.suffix
                    t = perf_counter()
                    shutil.copyfile(source, work / filename)
                    entry["write_seconds"] += perf_counter()-t
                ready.append(dict(id=key, category=row["category"], image=filename))
                entry["status"] = "就绪"
            except (ValueError, KeyError, TypeError) as exc:
                entry.update(status="待核对", error=str(exc))
        write_json(work/"ready.json",ready)
        write_json(work/"preparation.json",dict(decode_seconds=decode,items=audit,elapsed_seconds=perf_counter()-start))
        work.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "scores", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    prepare(args.source, json.loads(args.scores.read_text(encoding="utf-8-sig")), args.output)
