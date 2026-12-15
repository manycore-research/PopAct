"""Project independently annotated features on the actual saved mesh."""
import base64
import hashlib
import html
import json
import math
import mimetypes
from pathlib import Path
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view


def measure(plan):
    scene = bpy.data.scenes[plan["scene"]]
    bpy.context.window.scene = scene
    camera = scene.camera
    width, height = plan["image_size"]
    render = scene.render
    if not camera or render.use_border or min(width, height) <= 0:
        raise ValueError("Expected the active reference camera and full image")
    aspect = render.resolution_x * render.pixel_aspect_x / (render.resolution_y * render.pixel_aspect_y)
    if not math.isclose(aspect, width / height, rel_tol=1e-4):
        raise ValueError("Source and camera frame differ")
    observations = plan["holdouts"]
    if not observations or len({p["id"] for p in observations}) != len(observations):
        raise ValueError("Independent holdouts need unique feature IDs")
    deps = bpy.context.evaluated_depsgraph_get()
    rows = []
    for point in observations:
        obj = scene.objects[point["object"]].evaluated_get(deps)
        index = point["vertex"]
        if obj.type != "MESH" or not 0 <= index < len(obj.data.vertices):
            raise ValueError(f"Invalid evaluated mesh vertex for {point['id']}")
        pos = obj.matrix_world @ obj.data.vertices[index].co
        p = world_to_camera_view(scene, camera, pos)
        xy = [p.x * width, (1 - p.y) * height]
        tolerance = point["max_px"]
        target = point["xy"]
        if not math.isfinite(tolerance) or tolerance < 0 or not (0 <= target[0] <= width and 0 <= target[1] <= height):
            raise ValueError("Invalid source point or tolerance")
        error = math.dist(xy, target)
        visible = p.z > 0 and 0 <= p.x <= 1 and 0 <= p.y <= 1
        rows.append(dict(id=point["id"], measured_xy=xy, error_px=error,
                         in_frame=visible, passed=visible and error <= tolerance))
    return rows


def write_overlay(spec, plan, rows, output):
    width, height = plan["image_size"]
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}">']
    for field, opacity in [("source_image", 1), ("preview_image", .5)]:
        path = (spec.parent / plan[field]).resolve(strict=True)
        image = bpy.data.images.load(str(path), check_existing=False)
        try:
            w, h = image.size
            if min(w,h) < 1 or abs(h - w * height / width) > 1.1:
                raise ValueError(f"Frame mismatch: {path}")
        finally:
            bpy.data.images.remove(image)
        data = base64.b64encode(path.read_bytes()).decode("ascii")
        mime = mimetypes.guess_type(path.name)[0]
        if mime not in {"image/jpeg","image/png"}:
            raise ValueError("Expected PNG or JPEG")
        parts.append(f'<image width="{width}" height="{height}" preserveAspectRatio="none" opacity="{opacity}" href="data:{mime};base64,{data}"/>')
    for target, row in zip(plan["holdouts"], rows):
        x,y = target["xy"]
        u,v = row["measured_xy"]
        label = html.escape(str(row["id"]))
        parts.extend([f'<path d="M{x},{y} L{u},{v}" stroke="yellow" stroke-width="2"/>',
                      f'<circle cx="{x}" cy="{y}" r="4" fill="cyan"/><circle cx="{u}" cy="{v}" r="2.5" fill="magenta"/>',
                      f'<text x="{x+5}" y="{y-5}" fill="white" stroke="black" stroke-width="2" paint-order="stroke">{label}</text>'])
    output.write_text("".join(parts)+"</svg>",encoding="utf-8")


if __name__ == "__main__":
    spec, output = (Path(p) for p in sys.argv[sys.argv.index("--") + 1:])
    plan = json.loads(spec.read_text(encoding="utf-8-sig"))
    rows = measure(plan)
    if "source_image" in plan or "preview_image" in plan:
        write_overlay(spec,plan,rows,output.with_suffix(".svg"))
    report = dict(project=bpy.data.filepath, specification_sha256=hashlib.sha256(spec.read_bytes()).hexdigest(),
                  camera=bpy.data.scenes[plan["scene"]].camera.name,
                  passed=all(p["passed"] for p in rows), points=rows)
    output.write_text(json.dumps(report, indent=2), encoding="utf-8")
    if not report["passed"]:
        raise RuntimeError("Camera or geometry misses independent reference landmarks; see report")
