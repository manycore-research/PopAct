"""Inspect declared mesh interfaces and asset pairs in a reopened Blender scene."""
import json
import subprocess
import sys
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


class Geometry:
    def __init__(self, scene):
        bpy.context.window.scene = scene
        self.scene = scene
        self.graph = bpy.context.evaluated_depsgraph_get()
        self.meshes = {}

    def triangles(self, name):
        obj = self.scene.objects[name].evaluated_get(self.graph)
        mesh = obj.to_mesh()
        try:
            mesh.calc_loop_triangles()
            verts = [obj.matrix_world @ v.co for v in mesh.vertices]
            return verts, [tuple(t.vertices) for t in mesh.loop_triangles]
        finally:
            obj.to_mesh_clear()

    def floor(self, q):
        faces = []
        for name in q["objects"]:
            verts, triangles = self.triangles(name)
            for tri in triangles:
                if all(abs(verts[i].z-q["z"]) <= q["z_tolerance"] for i in tri):
                    faces.append([list(verts[i][:2]) for i in tri])
        footprints = []
        for name in q["blockers"]:
            verts, _ = self.triangles(name)
            if verts and max(v.z for v in verts) > q["z"] and min(v.z for v in verts) < q["z"]+q["clear_height"]:
                footprints.append([list(v[:2]) for v in verts])
        command = [q.get("python", "python"), str(Path(__file__).with_name("floor_audit.py"))]
        reply = subprocess.run(command, input=json.dumps([q, faces, footprints]), text=True,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if reply.returncode:
            raise ValueError("Floor audit failed: " + reply.stderr.strip())
        return json.loads(reply.stdout)

    def camera_probe(self, q):
        cam = self.scene.camera.evaluated_get(self.graph)
        frame = cam.data.view_frame(scene=self.scene)
        u, v = q["uv"]
        if cam.data.type not in {"PERSP","ORTHO"} or not (0 <= u <= 1 and 0 <= v <= 1):
            raise ValueError("Expected a perspective/orthographic camera and normalized image point")
        lo, hi = min(p.x for p in frame), max(p.x for p in frame)
        bot, top = min(p.y for p in frame), max(p.y for p in frame)
        point = Vector((lo+u*(hi-lo), top-v*(top-bot), frame[0].z))
        origin = Vector((point.x, point.y, 0)) if cam.data.type == "ORTHO" else Vector((0,0,0))
        direction = cam.matrix_world.to_3x3() @ (point-origin)
        hit, _, _, _, obj, _ = self.scene.ray_cast(self.graph, cam.matrix_world @ origin, direction.normalized())
        name = obj.name if hit else None
        return {"pass": name in q["expected_objects"], "hit": name}

    def mesh(self, name):
        if name not in self.meshes:
            obj = self.scene.objects[name].evaluated_get(self.graph)
            if obj.type != "MESH":
                raise ValueError(f"Expected mesh: {name}")
            mesh = obj.to_mesh()
            try:
                self.meshes[name] = BVHTree.FromPolygons(
                    [obj.matrix_world @ v.co for v in mesh.vertices],
                    [tuple(p.vertices) for p in mesh.polygons])
            finally:
                obj.to_mesh_clear()
        return self.meshes[name]

    def check(self, q):
        if q["type"] == "floor_plan":
            return self.floor(q)
        if q["type"] == "camera_hit":
            return self.camera_probe(q)
        if q["type"] == "z_bounds":
            verts, _ = self.triangles(q["object"])
            low, high = min(v.z for v in verts), max(v.z for v in verts)
            return {"pass": max(abs(low-q["min_z"]), abs(high-q["max_z"])) <= q["tolerance"],
                    "actual_min_z": low, "actual_max_z": high}
        if q["type"] == "intersection":
            pairs = self.mesh(q["a"]).overlap(self.mesh(q["b"]))
            return {"pass": not pairs, "surface_triangle_pairs": len(pairs)}
        if q["type"] == "support":
            loc, _, _, gap = self.mesh(q["surface"]).find_nearest(Vector(q["world_point"]))
            return {"pass": loc is not None and gap <= q["tolerance"], "distance": gap}
        if q["type"] not in ("seam", "escalator_transition"):
            raise ValueError(f"Unknown check type: {q['type']}")
        # Edge center is at the before-side finished elevation. Travel is horizontal.
        center = Vector(q["center"])
        direction = Vector((*q["travel_xy"], 0))
        if direction.length < 1e-8:
            raise ValueError("Zero travel direction")
        direction.normalize()
        lateral = Vector((direction.y, -direction.x, 0))
        width, offset, tol = q["width"], q["probe_offset"], q["tolerance"]
        rise = q.get("expected_rise", 0)
        if q["type"] == "escalator_transition" and rise != 0:
            raise ValueError("A horizontal escalator transition requires zero expected rise")
        search = q["search_height"]
        if min(width, offset, search) <= 0 or tol < 0:
            raise ValueError("Invalid seam dimensions")
        samples = []
        for fraction in (-.48, -.24, 0, .24, .48):
            heights, top_visible = [], []
            for sign, objname, target in [(-1, q["before"], center.z), (1, q["after"], center.z+rise)]:
                origin = center + direction*(sign*offset) + lateral*(fraction*width)
                origin.z = target + search
                down = Vector((0, 0, -1))
                loc = self.mesh(objname).ray_cast(origin, down, 2*search)[0]
                hit, surface, *_ = self.scene.ray_cast(self.graph, origin, down, distance=2*search)
                heights.append(loc.z if loc is not None else None)
                top_visible.append(bool(hit and loc is not None and abs(surface.z-loc.z) <= tol))
            ok = (all(top_visible) and abs(heights[1]-heights[0]-rise) <= tol
                  and abs(heights[0]-center.z) <= tol)
            samples.append({"across_fraction": fraction, "z": heights, "unobstructed": top_visible, "pass": ok})
        return {"pass": all(s["pass"] for s in samples), "samples": samples}


def main(spec, output):
    plan = json.loads(spec.read_text(encoding="utf-8-sig"))
    checks = plan["checks"]
    if not checks or len({q["id"] for q in checks}) != len(checks):
        raise ValueError("Expected a nonempty list with unique check IDs")
    geo = Geometry(bpy.data.scenes[plan["scene"]])
    rows = []
    for q in checks:
        try:
            outcome = geo.check(q)
        except (KeyError, ValueError, TypeError, OSError, RuntimeError, AttributeError) as exc:
            outcome = {"pass": False, "error": str(exc)}
        rows.append(dict(id=q["id"], type=q["type"], **outcome))
    report = {"project": bpy.data.filepath, "scene": geo.scene.name, "pass": all(r["pass"] for r in rows),
              "scope": "Declared sample points, objects and routes", "checks": rows}
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    if not report["pass"]:
        raise ValueError(f"Geometry checks failed: {output}")


if __name__ == "__main__":
    main(*(Path(a).resolve() for a in sys.argv[sys.argv.index("--")+1:]))
