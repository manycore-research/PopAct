"""Generate place_assets.py placements from source-frame density and support masks."""
import argparse
import json
import math
import os
import random
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def mask(path, size):
    with Image.open(path) as img:
        if img.size != size:
            raise ValueError(f"{path} does not match the source frame {size}")
        return np.asarray(img.convert("L"))


def make(spec_path, output):
    if output.exists():
        raise FileExistsError(output)
    spec = json.loads(spec_path.read_text(encoding="utf-8-sig"))
    width, height = spec["image_size"]
    if width < 1 or height < 1:
        raise ValueError("Expected positive source dimensions")
    size = (width, height)
    base = spec_path.parent
    rng = random.Random(spec["seed"])
    layers = spec["layers"]
    if not layers or len({layer["id"] for layer in layers}) != len(layers):
        raise ValueError("Provide layers with unique IDs")
    cell = max(float(layer["radius_px"][1]) for layer in layers)
    if not math.isfinite(cell) or cell <= 0:
        raise ValueError("Invalid footprint radii")
    cells = defaultdict(list)
    placements, coverage = [], []
    for layer in layers:
        count = layer["count"]
        low, high = map(float, layer["radius_px"])
        if not isinstance(count, int) or count < 0 or not 0 < low <= high:
            raise ValueError("Invalid count or radius_px")
        density = mask(base/layer["density"], size).astype(float)
        allowed = mask(base/layer["allowed"], size) > 127
        free = cv2.distanceTransform(np.pad(allowed.astype(np.uint8), 1), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)[1:-1,1:-1]
        density[free < low] = 0
        indices = np.flatnonzero(density)
        cdf = np.cumsum(density.flat[indices])
        variants = layer["variants"]
        if not variants:
            raise ValueError("No calibrated GLB variants")
        for variant in variants:
            if not (base/variant["glb"]).is_file():
                raise FileNotFoundError(base/variant["glb"])
            if not (len(variant["anchor_xyz"]) == 3 and 0 < variant["scale"][0] <= variant["scale"][1]):
                raise ValueError("Each variant requires a contact anchor and a positive scale range")
        requested_attempts = layer.get("max_draws",max(64,40*count))
        if not isinstance(requested_attempts, int) or requested_attempts < 0:
            raise ValueError("Expected nonnegative max_draws")
        accepted = draws = 0
        while len(cdf) and accepted < count and draws < requested_attempts:
            draws += 1
            idx = indices[min(np.searchsorted(cdf, rng.random()*cdf[-1],side="right"),len(indices)-1)]
            y, x = divmod(int(idx), width)
            t = rng.random()
            radius = low + (high-low)*t
            if free[y,x] < radius+.5:
                continue
            cx, cy = math.floor(x/cell), math.floor(y/cell)
            neighbors = (point for i in range(cx-2,cx+3) for j in range(cy-2,cy+3) for point in cells.get((i,j),()))
            if any((x-px)**2+(y-py)**2 < (radius+r)**2 for px,py,r in neighbors):
                continue
            variant = rng.choice(variants)
            lo, hi = variant["scale"]
            path = (base/variant["glb"]).resolve()
            try:
                location = os.path.relpath(path, output.parent)
            except ValueError:
                location = str(path)
            props = {k:variant[k] for k in ("orientation_deg","mounts") if k in variant}
            yaw = rng.uniform(*layer["yaw_deg"])
            placements.append(dict(id=f'{layer["id"]}-{accepted+1}',glb=location,support=layer["support"],
                                   contact_xy=[x+.5,y+.5],anchor_xyz=variant["anchor_xyz"],
                                   blockers=layer.get("blockers",[]),scale_candidates=[lo+(hi-lo)*t],
                                   yaw_deg_candidates=[yaw],**props))
            cells[(cx,cy)].append((x,y,radius))
            accepted += 1
        coverage.append(dict(layer=layer["id"],requested=count,accepted=accepted,draws=draws))
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x",encoding="utf-8") as handle:
        json.dump(dict(image_size=size,seed=spec["seed"],placements=placements,coverage=coverage),handle,ensure_ascii=False,indent=2)
    return coverage


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec",type=Path)
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    print(json.dumps(make(args.spec.resolve(),args.output.resolve()),ensure_ascii=False))
