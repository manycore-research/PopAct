"""Make a same-crop comparison from the original and the existing whole-scene preview."""
import argparse
import json
import math
from pathlib import Path


from PIL import Image, ImageDraw, ImageFont, ImageOps

from read_regions import read_image


def make_pair(reference, preview, regions, output):
    if output.resolve() in (reference.resolve(), preview.resolve()):
        raise ValueError("Choose a separate output file")
    images = [read_image(path) for path in (reference, preview)]
    if abs(images[1].width - images[1].height * images[0].width / images[0].height) > 1:
        raise ValueError("Reference and preview must have the same camera frame")
    if not isinstance(regions, dict):
        raise ValueError("Expected a mapping from region name to normalized box")
    for box in regions.values():
        x0, y0, x1, y1 = box
        if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
            raise ValueError("Invalid normalized crop")
    try:
        font = ImageFont.truetype("msyh.ttc", 17)
    except OSError:
        font = ImageFont.truetype("DejaVuSans.ttf", 17)
    width = 560
    rows = [("Reference / matching camera view", (0, 0, 1, 1), 470)]
    rows.extend((name, box, 210) for name, box in regions.items())
    parts = []
    for label, (x0, y0, x1, y1), limit in rows:
        crops = []
        for im in images:
            box = (int(x0 * im.width), int(y0 * im.height),
                   math.ceil(x1 * im.width), math.ceil(y1 * im.height))
            crops.append(ImageOps.contain(im.crop(box), (width, limit), Image.Resampling.LANCZOS))
        height = max(c.height for c in crops)
        row = Image.new("RGB", (2 * width + 8, height + 32), "#202424")
        ImageDraw.Draw(row).text((8, 3), label, fill="white", font=font)
        for i, crop in enumerate(crops):
            row.paste(crop, (i * (width + 8) + (width - crop.width) // 2, 32))
        parts.append(row)
    sheet = Image.new("RGB", (parts[0].width, sum(row.height for row in parts)))
    y = 0
    for row in parts:
        sheet.paste(row, (0, y))
        y += row.height
    sheet.save(output)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("reference", "preview", "output"):
        p.add_argument(arg, type=Path)
    p.add_argument("--regions", type=Path)
    args = p.parse_args()
    boxes = json.loads(args.regions.read_text(encoding="utf-8-sig")) if args.regions else {}
    make_pair(args.reference, args.preview, boxes, args.output)
