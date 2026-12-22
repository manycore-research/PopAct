"""Read back the exported cameras and measure the actual opaque render gate."""
import json
import math
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

scene = bpy.context.scene
assert json.loads(scene['studio_skipped_object_tracks']) == ['missing-target']
viewport = next(a.spaces.active for a in bpy.context.screen.areas if a.type == 'VIEW_3D')
assert viewport.shading.type == 'MATERIAL'
assert viewport.shading.use_scene_lights and viewport.shading.use_scene_world
scene.render.engine = 'CYCLES'
scene.cycles.samples = 1
scene.cycles.device = 'CPU'
scene.render.resolution_percentage = 10
png = Path(bpy.data.filepath).with_suffix('.png')
scene.render.filepath = str(png)

next(m for m in scene.timeline_markers if m.frame == 31).frame = 25
mode = sys.argv[sys.argv.index('--') + 1]
assert mode in ('mixed', 'migrated')
canvas_aspect = 4 / 3
assert scene.render.resolution_x / scene.render.resolution_y == canvas_aspect
for frame, camera_id, original_aspect in [(24, 'A', 4 / 3), (25, 'B', 9 / 16), (60, 'B', 9 / 16), (61, 'B', 2.4)]:
    aspect = canvas_aspect if mode == 'migrated' else original_aspect
    scene.frame_set(frame)
    assert scene.camera['studio_camera_id'] == camera_id, (frame, scene.camera.name)
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(str(png), check_existing=False)
    w, h = image.size
    pixels = image.pixels[:]
    bpy.data.images.remove(image)
    gate_w = min(w, h * aspect)
    gate_h = gate_w / aspect
    origin = ((w - gate_w) / 2, (h - gate_h) / 2)
    assert math.isclose(scene.camera.data['studio_aspect'], aspect, rel_tol=1e-6), (frame, scene.camera.name)
    # Lens filmback and the matte must agree; a correct black rectangle alone
    # does not prove the content inside it matches the Studio camera.
    p = Vector((0.3, 0, 0.5))
    ndc = world_to_camera_view(scene, scene.camera, p)
    # Migration preserves horizontal FOV as the vertical gate changes.
    half = 3 * math.tan(math.radians(45) / 2) * original_aspect / aspect
    assert abs(ndc.x - (0.5 + 0.5 * p.x / (half * aspect) * gate_w / w)) < 1e-5
    assert abs(ndc.y - (0.5 + 0.5 * p.z / half * gate_h / h)) < 1e-5
    xs, ys = set(), set()
    for y in range(h):
        for x in range(w):
            i = 4 * (w * y + x)
            assert pixels[i + 3] > 0.99
            if max(pixels[i:i + 3]) > 0.05:
                xs.add(x)
                ys.add(y)
    actual = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
    expected = (*origin, origin[0] + gate_w, origin[1] + gate_h)
    assert all(abs(a - e) <= 1 for a, e in zip(actual, expected)), (frame, actual, expected)
