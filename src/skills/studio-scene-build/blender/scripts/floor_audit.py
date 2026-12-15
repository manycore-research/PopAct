"""Planar audit helper invoked by Blender using a Python with Shapely installed."""
import json
import sys
from shapely.geometry import MultiPoint, Point, Polygon
from shapely.ops import unary_union


def audit(spec, triangles, blockers):
    if min(spec["max_difference_area"], spec["z_tolerance"]) < 0 or spec["clear_height"] <= 0:
        raise ValueError("Invalid floor tolerances or clearance")
    floor = unary_union([Polygon(t) for t in triangles if Polygon(t).area > 0])
    target = unary_union([Polygon(p["exterior"], p.get("holes", [])) for p in spec["plan"]])
    if target.is_empty or not target.is_valid:
        raise ValueError("Invalid planned floor polygons")
    missing = target.difference(floor).area
    extra = floor.difference(target).area
    obstacles = unary_union([MultiPoint(v).convex_hull for v in blockers])
    routes = []
    for route in spec["routes"]:
        radius = route["diameter"]/2
        if radius <= 0:
            raise ValueError("Route diameter must be positive")
        # Dilate obstacles separately so linear obstacle footprints also block travel.
        free = floor.buffer(-radius).difference(obstacles.buffer(radius))
        parts = getattr(free, "geoms", [free])
        ok = any(p.geom_type == "Polygon" and p.covers(Point(route["from"])) and p.covers(Point(route["to"]))
                 for p in parts)
        routes.append({"id": route["id"], "pass": ok})
    return {"pass": not floor.is_empty and missing+extra <= spec["max_difference_area"] and all(r["pass"] for r in routes),
            "missing_area_m2": missing, "extra_area_m2": extra, "routes": routes,
            "scope": "2D plan; each declared blocker uses its conservative XY convex hull"}


if __name__ == "__main__":
    print(json.dumps(audit(*json.load(sys.stdin))))
