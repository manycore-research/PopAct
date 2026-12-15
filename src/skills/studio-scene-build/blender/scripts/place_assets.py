"""Place shared GLB instances from image anchors; see SKILL.md for the manifest."""
import itertools
import json
import math
import sys
import tempfile
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree


def world_mesh(obj, deps):
    evaluated = obj.evaluated_get(deps)
    mesh = evaluated.to_mesh()
    try:
        return ([evaluated.matrix_world @ v.co for v in mesh.vertices],
                [tuple(p.vertices) for p in mesh.polygons])
    finally:
        evaluated.to_mesh_clear()


def load_asset(path, deps):
    previous = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    imported = set(bpy.data.objects) - previous
    meshes = [world_mesh(obj, deps) for obj in imported if obj.type == "MESH"]
    if not meshes:
        raise ValueError(f"No mesh in {path}")
    asset = bpy.data.collections.new(path.stem)
    for obj in imported:
        for parent in list(obj.users_collection):
            parent.objects.unlink(obj)
        asset.objects.link(obj)
    return asset, meshes


def pixel_ray(scene, camera, pixel, size):
    # Pixel coordinates measure from the top-left image boundary.
    u, v = pixel[0] / size[0], pixel[1] / size[1]
    if not (0 <= u <= 1 and 0 <= v <= 1):
        raise ValueError(f"Contact pixel outside frame: {pixel}")
    frame = camera.data.view_frame(scene=scene)
    xs, ys = [p.x for p in frame], [p.y for p in frame]
    local = Vector((min(xs) + u * (max(xs) - min(xs)),
                    max(ys) - v * (max(ys) - min(ys)), frame[0].z))
    world = camera.matrix_world.normalized()
    if camera.data.type == "ORTHO":
        origin = world @ Vector((local.x, local.y, 0))
        return origin, world.to_quaternion() @ Vector((0, 0, -1))
    return world.translation, world.to_quaternion() @ local.normalized()


def pixel_error(scene, cam, size, transform, landmarks):
    distances = []
    for point in landmarks:
        p = world_to_camera_view(scene, cam, transform @ Vector(point["asset_xyz"]))
        if p.z <= 0:
            raise ValueError("Landmark behind the camera")
        x, y = point["image_xy"]
        distances.append(math.hypot(p.x * size[0] - x, (1 - p.y) * size[1] - y))
    return math.sqrt(sum(d*d for d in distances) / len(distances)) if distances else None


def solve(scene, camera, size, job, asset_meshes, surfaces):
    origin, direction = pixel_ray(scene, camera, job["contact_xy"], size)
    support = surfaces[job["support"]]
    hit, _, _, _ = support.ray_cast(origin, direction)
    if hit is None:
        raise ValueError(f'{job["id"]}: ray missed {job["support"]}')
    anchor = Vector(job["anchor_xyz"])
    orient = Euler(tuple(map(math.radians, job.get("orientation_deg", [0, 0, 0])))).to_matrix().to_4x4()
    best = None
    yaws = job.get("yaw_deg_candidates", [0])
    scales = job.get("scale_candidates", [1])
    fit = job.get("fit", [])
    if len(yaws)*len(scales) > 1 and not fit:
        raise ValueError("Searching yaw/scale requires fit landmarks")
    blockers = [surfaces[name] for name in job.get("blockers", [])]
    mounts = job.get("mounts", [])
    for mount in mounts:
        if not math.isfinite(mount["max_gap"]) or mount["max_gap"] < 0:
            raise ValueError("Mount tolerance must be finite and nonnegative")
    for yaw, scale in itertools.product(yaws, scales):
        if not math.isfinite(scale) or scale <= 0:
            raise ValueError("Scale must be finite and positive")
        transform = (Matrix.Translation(hit) @ Matrix.Rotation(math.radians(yaw), 4, 'Z')
                     @ orient @ Matrix.Scale(scale, 4) @ Matrix.Translation(-anchor))
        if blockers:
            crossed = False
            for verts, faces in asset_meshes:
                tree = BVHTree.FromPolygons([transform @ v for v in verts], faces)
                if any(tree.overlap(blocker) for blocker in blockers):
                    crossed = True
                    break
            if crossed:
                continue
        gaps = []
        for mount in mounts:
            pos = transform @ Vector(mount["asset_xyz"])
            hit_mount = surfaces[mount["object"]].find_nearest(pos)
            if hit_mount[0] is None or hit_mount[3] > mount["max_gap"]:
                break
            gaps.append(dict(object=mount["object"], gap=hit_mount[3]))
        if len(gaps) != len(mounts):
            continue
        score = pixel_error(scene, camera, size, transform, fit)
        if best is None or (score is not None and score < best[1]["fit_rms_px"]):
            best = transform, dict(yaw_deg=yaw, scale=scale, contact_xyz=list(hit), fit_rms_px=score, mounts=gaps)
    if best is None:
        raise ValueError(f'{job["id"]}: no feasible pose in supplied candidates')
    best[1]["holdout_rms_px"] = pixel_error(scene, camera, size, best[0], job.get("holdout", []))
    if "max_holdout_rms_px" in job:
        limit = job["max_holdout_rms_px"]
        residual = best[1]["holdout_rms_px"]
        if not math.isfinite(limit) or limit < 0 or residual is None or residual > limit:
            raise ValueError(f"{job['id']}: independent landmark error {residual} px, limit {limit}")
    return best


def main(manifest_path, output):
    if output.exists():
        raise FileExistsError(f"Use a new output directory: {output}")
    cfg = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    scene = bpy.context.scene
    cam = scene.camera
    if not cam or cam.data.type not in {"PERSP", "ORTHO"}:
        raise ValueError("Active perspective or orthographic camera required")
    render = scene.render
    size = cfg["image_size"]
    if (len(size) != 2 or min(size) <= 0 or size[0]*render.resolution_y != size[1]*render.resolution_x
            or render.use_border):
        raise ValueError("Match full reference and render aspect; disable render borders")
    jobs = cfg["placements"]
    if not jobs or len({j["id"] for j in jobs}) != len(jobs):
        raise ValueError("Placements must have unique IDs and cannot be empty")
    deps = bpy.context.evaluated_depsgraph_get()
    names = {name for j in jobs for name in [j["support"], *j.get("blockers", [])]}
    names.update(m["object"] for job in jobs for m in job.get("mounts", []))
    surfaces = {name: BVHTree.FromPolygons(*world_mesh(scene.objects[name], deps)) for name in names}
    assets = {}
    results = []
    for job in jobs:
        path = (manifest_path.parent / job["glb"]).resolve(strict=True)
        if path not in assets:
            assets[path] = load_asset(path, deps)
        collection, meshes = assets[path]
        transform, metrics = solve(scene, cam, size, job, meshes, surfaces)
        obj = bpy.data.objects.new(job["id"], None)
        scene.collection.objects.link(obj)
        obj.instance_type = 'COLLECTION'
        obj.instance_collection = collection
        obj.matrix_world = transform
        results.append(dict(id=job["id"], object=obj.name, asset=str(path), support=job["support"],
                            matrix_world=[list(row) for row in transform], **metrics))
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp)/"result"
        stage.mkdir()
        # Keep saved file at the final directory depth, so Blender can remap external links.
        staged_blend = Path(tmp)/"placed.blend"
        bpy.ops.wm.save_as_mainfile(filepath=str(staged_blend), copy=True, relative_remap=True)
        bpy.ops.wm.open_mainfile(filepath=str(staged_blend))
        for row in results:
            obj = bpy.context.scene.objects[row["object"]]
            if not obj.instance_collection or not len(obj.instance_collection.objects):
                raise ValueError(f"Missing asset after reopen: {obj.name}")
            expected = Matrix(row["matrix_world"])
            if max(abs(obj.matrix_world[i][j] - expected[i][j]) for i in range(4) for j in range(4)) > 1e-4:
                raise ValueError(f"Instance transform changed after reopen: {obj.name}")
        staged_blend.rename(stage/"placed.blend")
        (stage/"placements.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        stage.rename(output)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--")+1:]
    main(*(Path(arg).resolve() for arg in args))
