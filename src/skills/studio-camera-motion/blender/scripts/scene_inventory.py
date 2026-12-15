"""Collect scene facts once, before the first model-authored Blender job."""
from collections import Counter
from mathutils import Vector


def collect(scene, deps):
    objects = []
    for obj in scene.objects:
        if obj.type not in {'MESH','CURVE','EMPTY','CAMERA','ARMATURE','SURFACE','FONT'}:
            continue
        ev = obj.evaluated_get(deps)
        matrix = ev.matrix_world
        row = dict(name=obj.name, kind=obj.type, parent=obj.parent.name if obj.parent else None,
                   render_visible_flag=not obj.hide_render, rotation_mode=obj.rotation_mode)
        if obj.type not in {'CAMERA','EMPTY'}:
            corners = [matrix @ Vector(c) for c in ev.bound_box]
            row['world_bounds'] = [[round(fn(v[i] for v in corners),5) for i in range(3)]
                                   for fn in (min,max)]
        objects.append(row)
    r = scene.render
    return dict(frame=scene.frame_current, fps=r.fps/r.fps_base,
                camera=scene.camera.name if scene.camera else None,
                cameras=[obj.name for obj in scene.objects if obj.type=='CAMERA'],
                resolution=[r.resolution_x,r.resolution_y,r.resolution_percentage],
                counts=dict(Counter(row['kind'] for row in objects)), objects=objects)
