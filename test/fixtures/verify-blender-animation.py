"""Compare reopened Blender animation with Studio's posed GLB snapshots."""
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


expected = json.loads(Path(sys.argv[sys.argv.index('--') + 1]).read_text())
scene = bpy.context.scene
roots = {obj['objectId']: obj for obj in scene.objects if 'objectId' in obj and obj.parent is None}
parts = {(owner, obj['studio_part_key']): obj for owner, root in roots.items()
         for obj in root.children_recursive if 'studio_part_key' in obj}
animated = 0
for owner, part in expected['animated']:
    obj = parts[(owner, part)]
    # A static manual override can legitimately produce no action curves.
    if obj.animation_data and obj.animation_data.action:
        action = obj.animation_data.action
        bag = action.layers[0].strips[0].channelbag(obj.animation_data.action_slot)
        assert any(len(curve.keyframe_points) > 1 for curve in bag.fcurves)
        animated += 1
assert animated >= 12, animated

checks = 0
for sample in expected['samples'] + list(reversed(expected['samples'])):
    frame = sample['frame']
    scene.frame_set(math.floor(frame), subframe=frame % 1)
    for spec in sample['objects']:
        obj = parts[(spec['id'], spec['part'])] if spec.get('part') else roots[spec['id']]
        for point, wanted in zip([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)], spec['points']):
            actual = obj.matrix_world @ Vector(point)
            error = (actual - Vector(wanted)).length
            assert error < 0.002, (frame, spec['id'], spec.get('part'), tuple(actual), wanted, error)
            checks += 1
print('CHARACTER_ANIMATION_VERIFIED ' + json.dumps({'animatedParts': animated, 'pointChecks': checks}), flush=True)
