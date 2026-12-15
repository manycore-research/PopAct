"""Fit a Blender heightfield to source ridge traces and paired river banks before assembly."""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt


def read_number(value, name, positive=False):
    value = float(value)
    if not math.isfinite(value) or (positive and value <= 0):
        raise ValueError(f"Invalid {name}: {value}")
    return value


def view_point(scene, camera, uv, *, depth=None, level=None):
    u, v = map(float, uv)
    if not (0 <= u <= 1 and 0 <= v <= 1):
        raise ValueError(f"UV outside full source frame: {uv}")
    frame = camera.data.view_frame(scene=scene)
    x = min(p.x for p in frame) + u * (max(p.x for p in frame) - min(p.x for p in frame))
    y = max(p.y for p in frame) - v * (max(p.y for p in frame) - min(p.y for p in frame))
    world = camera.matrix_world.normalized()
    if camera.data.type == 'ORTHO':
        origin = world @ Vector((x, y, 0))
        per_depth = world.to_quaternion() @ Vector((0, 0, -1))
    else:
        origin = world.translation
        per_depth = world.to_quaternion() @ (Vector((x, y, frame[0].z)) / abs(frame[0].z))
    if depth is None:
        if abs(per_depth.z) < 1e-7:
            raise ValueError("Bank ray parallel to the specified water level")
        depth = (level - origin.z) / per_depth.z
    distance = read_number(depth, "axial depth", positive=True)
    return np.array(origin + distance * per_depth, dtype=float)


def segment(xy, a, b):
    delta = b[:2] - a[:2]
    length2 = float(delta @ delta)
    if length2 < 1e-12:
        raise ValueError("Consecutive controls have the same ground position")
    t = np.clip(((xy[:, 0] - a[0]) * delta[0] + (xy[:, 1] - a[1]) * delta[1]) / length2, 0, 1)
    nearest = a[:2] + t[:, None] * delta
    return t, xy - nearest


def triangle_coordinates(xy, a, b, c):
    ab, ac = b[:2] - a[:2], c[:2] - a[:2]
    det = ab[0] * ac[1] - ab[1] * ac[0]
    if abs(det) < 1e-10:
        raise ValueError("Degenerate bank cross-section")
    delta = xy - a[:2]
    u = (delta[:, 0]*ac[1] - delta[:, 1]*ac[0]) / det
    v = (ab[0]*delta[:, 1] - ab[1]*delta[:, 0]) / det
    return det, (u >= -1e-8) & (v >= -1e-8) & (u+v <= 1+1e-8), u, v


def water_mesh(polygons, level, material, collection):
    # Constrained triangulation unions all same-level reaches, including forks.
    vertices, faces = [], []
    for polygon in polygons:
        signed_area = sum(p[0]*q[1] - q[0]*p[1] for p,q in zip(polygon, polygon[1:]+polygon[:1]))
        if signed_area < 0:
            polygon = polygon[::-1]
        faces.append(list(range(len(vertices), len(vertices) + len(polygon))))
        vertices.extend(Vector(tuple(p[:2])) for p in polygon)
    verts, _, triangles, _, _, owners = delaunay_2d_cdt(vertices, [], faces, 0, 1e-6)
    surface = [tuple(face) for face, ids in zip(triangles, owners) if ids]
    if not surface:
        raise ValueError("No positive-area water domain")
    mesh = bpy.data.meshes.new("River channels")
    mesh.from_pydata([(p.x, p.y, level) for p in verts], [], surface)
    mesh.update()
    obj = bpy.data.objects.new("WaterSurface", mesh)
    collection.objects.link(obj)
    mesh.materials.append(material)
    return obj


def apply(scene, spec):
    camera = scene.objects[spec["camera"]]
    if camera.data.type not in {"ORTHO", "PERSP"} or scene.render.use_border:
        raise ValueError("Use an uncropped perspective or orthographic reference camera")
    w, h = spec["image_size"]
    render = scene.render
    if min(w, h) <= 0 or not math.isclose(w / h, render.resolution_x * render.pixel_aspect_x / (render.resolution_y * render.pixel_aspect_y), rel_tol=1e-5):
        raise ValueError("Source and camera frame must have the same display aspect")
    obj = scene.objects[spec["terrain"]]
    if obj.type != 'MESH' or obj.modifiers:
        raise ValueError("Use an editable base heightfield before adding terrain modifiers")
    group = obj.vertex_groups[spec["top_group"]].index
    indices = [v.index for v in obj.data.vertices if any(g.group == group and g.weight > .5 for g in v.groups)]
    if not indices:
        raise ValueError("Top-surface vertex group is empty")
    world = obj.matrix_world.copy()
    inverse = world.inverted()
    points = np.asarray([world @ obj.data.vertices[i].co for i in indices], dtype=float)
    xy, initial = points[:, :2], points[:, 2].copy()
    if not (spec.get("ridges") or spec.get("rivers")):
        raise ValueError("Provide at least one ridge or river")
    heights = initial.copy()
    best_weight = np.zeros(len(points))
    for ridge in spec.get("ridges", []):
        width = read_number(ridge["shoulder_width"], "ridge shoulder", True)
        crest = [view_point(scene, camera, p[:2], depth=p[2]) for p in ridge["uv_depth"]]
        if len(crest) < 2:
            raise ValueError("Ridge needs two or more samples")
        # Use the nearest segment within each ridge, then apply the strongest influence.
        nearest = np.full(len(points), np.inf)
        target = initial.copy()
        for a, b in zip(crest, crest[1:]):
            t, delta = segment(xy, a, b)
            distance = np.linalg.norm(delta, axis=1)
            use = distance < nearest
            target[use] = a[2] + t[use] * (b[2] - a[2])
            nearest = np.minimum(nearest, distance)
        if np.min(nearest) >= width:
            raise ValueError('Ridge missed terrain. Check its depth and surface domain.')
        s = np.clip(1 - nearest / width, 0, 1)
        weight = s * s * (3 - 2*s)
        use = weight > best_weight
        heights[use] = initial[use] + weight[use] * (target[use] - initial[use])
        best_weight = np.maximum(best_weight, weight)
    material = bpy.data.materials[spec["water_material"]] if spec.get("rivers") else None
    water = {}
    before_carving = heights.copy()
    for river in spec.get("rivers", []):
        level = read_number(river["water_z"], "water level")
        bed = read_number(river["depth"], "bed depth", True)
        shoulder = read_number(river["bank_blend"], "bank blend", True)
        left = [view_point(scene, camera, pair[0], level=level) for pair in river["banks_uv"]]
        right = [view_point(scene, camera, pair[1], level=level) for pair in river["banks_uv"]]
        if len(left) < 2:
            raise ValueError("River needs at least two paired cross-sections")
        bank_dist = np.full(len(points), np.inf)
        bed_profile = np.full(len(points), np.inf)
        for j in range(len(left)-1):
            a, b, c, d = left[j], right[j], right[j+1], left[j+1]
            sign1, inside1, u1, v1 = triangle_coordinates(xy, a, b, c)
            sign2, inside2, u2, v2 = triangle_coordinates(xy, a, c, d)
            if sign1 * sign2 <= 0:
                raise ValueError("Bank cross-sections cross; check left/right sample order")
            if not np.any(inside1 | inside2):
                raise ValueError("Channel missed vertices. Refine the grid or check its extent.")
            # Signed transverse coordinates are -1 on the left bank and +1 on the right.
            for inside, lateral in [(inside1, -1+2*(u1+v1)), (inside2, -1+2*u2)]:
                profile = level - bed*(1 - lateral[inside]**2)
                bed_profile[inside] = np.minimum(bed_profile[inside], profile)
            water.setdefault(level, []).append([a,b,c,d])
            for p, q in [(a,d), (b,c)]:
                _, delta = segment(xy,p,q)
                bank_dist = np.minimum(bank_dist, np.linalg.norm(delta, axis=1))
        blend = np.clip(bank_dist / shoulder, 0, 1)
        blend = blend * blend * (3-2*blend)
        shelf = level + blend*(before_carving-level)
        heights = np.minimum(heights, np.minimum(shelf,bed_profile))

    # Independent edits need a new output scene; leave shared mesh datablocks untouched.
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    points[:, 2] = heights
    for i, pos in zip(indices, points):
        obj.data.vertices[i].co = inverse @ Vector(pos)
    obj.data.update()
    waters = []
    if water:
        for level, polys in water.items():
            waters.append(water_mesh(polys, level, material, scene.collection).name)
    return {"surface_vertices":len(indices), "displaced":int(np.count_nonzero(np.abs(heights-initial) > 1e-5)), "water_objects":waters}


if __name__ == "__main__":
    spec_path, out = map(Path, sys.argv[sys.argv.index("--")+1:])
    if out.exists() or out.suffix.lower() != ".blend":
        raise ValueError("Choose a new .blend output")
    spec = json.loads(spec_path.read_text(encoding="utf-8-sig"))
    print("TERRAIN_GUIDES", json.dumps(apply(bpy.context.scene, spec)))
    bpy.ops.wm.save_as_mainfile(filepath=str(out.resolve()), copy=True)
