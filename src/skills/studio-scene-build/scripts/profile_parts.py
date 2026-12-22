"""Build editable PopAct loft parts from the dimensions used by profile_mesh.py."""

import math


def _segments(count, maximum):
    if type(count) is not int or not 3 <= count <= maximum:
        raise ValueError(f"segments must be an integer from 3 to {maximum}")


def turned_body(key, profile, segments=64, *, color):
    """Revolve (height, radius) samples about the vertical axis, in metres."""
    _segments(segments, 256)
    if not 2 <= len(profile) <= 24:
        raise ValueError("A PopAct loft requires 2 to 24 rings")
    rings = []
    for height, radius in profile:
        if not (-10000 <= height <= 10000 and 0 < radius <= 10000):
            raise ValueError("Invalid height or radius for a PopAct loft")
        if rings and height <= rings[-1]["height"]:
            raise ValueError("A single PopAct loft requires strictly increasing heights")
        outline = []
        for i in range(segments):
            angle = math.tau * i / segments
            outline.append([radius * math.cos(angle), -radius * math.sin(angle)])
        rings.append({"height": height, "outline": outline})
    return {"key": key, "color": color, "geometry": {"kind": "loft", "rings": rings}}


def arch_wall(key, width, height, depth, span, spring, rise, segments=40, *, color):
    """Extrude a solid wall with an elliptical opening and a base-centred pivot."""
    # Two jamb points, the sampled arc (count + 1) and four outer corners.
    _segments(segments, 256 - 7)
    if not (0 < span < width <= 20000 and 0 < depth <= 20000
            and 0 < spring < spring + rise < height <= 10000):
        raise ValueError("The arch must fit inside the wall and PopAct coordinate bounds")
    half_width, half_span = width / 2, span / 2
    outline = [[-half_width, 0], [-half_span, 0]]
    for i in range(segments + 1):
        angle = math.pi * (1 - i / segments)
        outline.append([half_span * math.cos(angle), spring + rise * math.sin(angle)])
    outline.extend([[half_span, 0], [half_width, 0], [half_width, height], [-half_width, height]])
    rings = [{"height": level, "outline": outline} for level in (-depth / 2, depth / 2)]
    # Turn the loft's extrusion axis towards -Z, mapping the drawn arch height to +Y.
    return {"key": key, "color": color, "rotation": [-90, 0, 0],
            "geometry": {"kind": "loft", "rings": rings}}
