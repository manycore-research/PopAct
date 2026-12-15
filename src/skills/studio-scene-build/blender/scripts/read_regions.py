"""Read displayed reference values before building; optionally compare an existing preview.

python read_regions.py reference.png regions.json [--preview preview.png]
Regions map names to polygons in normalized, top-left image coordinates.
Input files must depict the same crop in sRGB, with no transparency.
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps


def read_image(path):
    with Image.open(path) as source:
        image = ImageOps.exif_transpose(source)
        if image.convert("RGBA").getchannel("A").getextrema()[0] != 255:
            raise ValueError("Composite transparent images over the intended background first")
        return image.convert("RGB")


def measure(image, polygons):
    if not polygons:
        raise ValueError("Select at least one region")
    rgb = np.asarray(image)
    w, h = image.size
    result = {}
    for name, points in polygons.items():
        if len(points) < 3 or any(len(p) != 2 or not all(math.isfinite(v) and 0 <= v <= 1 for v in p) for p in points):
            raise ValueError(f"Invalid normalized polygon for {name}")
        vertices = [(round(x * (w - 1)), round(y * (h - 1))) for x, y in points]
        mask = Image.new("L", image.size)
        ImageDraw.Draw(mask).polygon(vertices, fill=255)
        pixels = rgb[np.asarray(mask) != 0]
        if len(pixels) < 4:
            raise ValueError(f"Region too small: {name}")
        luma = pixels @ np.array([0.2126, 0.7152, 0.0722])
        result[name] = {"rgb50": np.median(pixels, axis=0).tolist(),
                        "luma10_50_90": np.percentile(luma, [10, 50, 90]).round(2).tolist()}
    return result


def compare(reference, regions, preview=None):
    expected = measure(reference, regions)
    result = {"reference": expected}
    if preview is not None:
        if abs(preview.width - preview.height * reference.width / reference.height) > 1:
            raise ValueError("Preview and reference aspect ratios differ")
        actual = measure(preview, regions)
        result["preview"] = actual
        result["preview_minus_reference_luma50"] = {
            label: round(actual[label]["luma10_50_90"][1] - ref["luma10_50_90"][1], 2)
            for label, ref in expected.items()
        }
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("regions", type=Path)
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    regions = json.loads(args.regions.read_text(encoding="utf-8-sig"))
    preview = read_image(args.preview) if args.preview else None
    print(json.dumps(compare(read_image(args.reference), regions, preview), ensure_ascii=False, indent=2))
