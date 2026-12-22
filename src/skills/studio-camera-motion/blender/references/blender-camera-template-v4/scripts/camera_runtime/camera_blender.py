"""In-process camera scene sampling, projection, checks and scoped application.

Does not open/save files, render, call a model, change actors, or clear the timeline.
"""
import math
import bpy
from mathutils import Vector
from .camera_contract import normalize_shots, sample_frames, validate_controls


def corners(lo, hi):
    return [Vector((x, y, z)) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]


def bounds(points):
    if not points:
        raise ValueError('Empty geometry binding')
    return [[min(p[k] for p in points) for k in range(3)], [max(p[k] for p in points) for k in range(3)]]


from .camera_checks import assess, midpoint, in_frame, SubjectRegion


class CameraScene(SubjectRegion):
    def __init__(self, scene, bindings, allowed_camera_box=None, sensor_mm=None, obstacle_objects=None):
        self.scene = scene
        self.bindings = bindings
        self.allowed = allowed_camera_box
        self.cache = {}
        self.obstacle_objects=[]
        for name in obstacle_objects or []:
            ob=scene.objects.get(name)
            if ob is None: raise ValueError('Missing obstacle: '+name)
            self.obstacle_objects.extend(o for o in [ob,*ob.children_recursive] if o.type=='MESH')
        self.sensor = sensor_mm or (scene.camera.data.sensor_width if scene.camera else 36.)
        r = scene.render
        self.aspect = r.resolution_x*r.pixel_aspect_x/(r.resolution_y*r.pixel_aspect_y)
        self.fps = r.fps/r.fps_base
        if self.sensor <= 0 or self.aspect <= 0:
            raise ValueError('Invalid sensor/aspect')
        self.objects = {}
        for key, binding in bindings.items():
            objects = []
            for name in binding['objects']:
                obj = scene.objects.get(name)
                if obj is None:
                    raise ValueError(f'Missing bound object {key}: {name}')
                objects.extend(o for o in [obj, *obj.children_recursive] if o.type == 'MESH')
            self.objects[key] = list({o.name: o for o in objects}.values())
            if not self.objects[key]:
                raise ValueError(f'Binding has no mesh: {key}')

    def at(self, frame, key):
        if (frame, key) not in self.cache:
            self.scene.frame_set(frame)
            bpy.context.view_layer.update()
            deps = bpy.context.evaluated_depsgraph_get()
            points = [o.evaluated_get(deps).matrix_world @ Vector(p) for o in self.objects[key] for p in o.evaluated_get(deps).bound_box]
            lo, hi = bounds(points)
            self.cache[frame, key] = {'min': lo, 'max': hi}
        return self.cache[frame, key]

    def refresh(self):
        bpy.context.view_layer.update()

    def project(self, box, pose):
        return projection(box, pose, self)

    def visible(self, key, pose):
        return _visible(self, key, pose)

    def context(self, shots):
        shots = normalize_shots(shots)
        original = self.scene.frame_current
        try:
            data = {}
            for s in shots:
                keys = list(dict.fromkeys([s['subject'], *s['required'], *s['exclude']]))
                data[s['id']] = [{'frame': f, 'bounds': {key: self.at(f, key) for key in keys}, 'subject_roi': self.roi(s, f)} for f in sample_frames(s)]
            self.scene.frame_set(shots[0]['start'] if shots else original)
            bpy.context.view_layer.update()
            deps=bpy.context.evaluated_depsgraph_get()
            obstacles=[]
            for ob in {o.name:o for o in self.obstacle_objects}.values():
                ev=ob.evaluated_get(deps)
                lo,hi=bounds([ev.matrix_world @ Vector(p) for p in ev.bound_box])
                obstacles.append({'name':ob.name,'min':lo,'max':hi})
            return {'units': 'Blender world units; convert input metres using scene scale_length', 'unit_scale_m': self.scene.unit_settings.scale_length,
                    'fps': self.fps, 'aspect': self.aspect, 'sensor_mm': self.sensor, 'sensor_fit': 'HORIZONTAL',
                    'allowed_camera_box': self.allowed, 'obstacles_at_start':obstacles, 'shots': data}
        finally:
            self.scene.frame_set(original)


def projection(box, pose, geo):
    pos = Vector(pose['position'])
    direction = Vector(pose['target'])-pos
    if direction.length < 1e-8:
        raise ValueError('Degenerate camera direction')
    inv = direction.to_track_quat('-Z', 'Y').inverted()
    points = []
    for point in corners(box['min'], box['max']):
        local = inv @ (point-pos)
        depth = -local.z
        z = depth if abs(depth) > 1e-9 else 1e-9
        points.append((.5+local.x/z*pose['lens_mm']/geo.sensor-pose['shift_x'],
                       .5+local.y/z*pose['lens_mm']/geo.sensor*geo.aspect-pose['shift_y']*geo.aspect, depth))
    return [min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)], min(p[2] for p in points)


def _visible(geo, key, pose):
    """Coarse ray test to evaluated mesh centers; not complete action acceptance."""
    deps = bpy.context.evaluated_depsgraph_get()
    targets = geo.objects[key]
    origin = Vector(pose['position'])
    for obj in targets:
        ev = obj.evaluated_get(deps)
        point = sum((ev.matrix_world @ Vector(p) for p in ev.bound_box), Vector())/8
        delta = point-origin
        if delta.length < .001:
            continue
        hit, _, _, _, ob, _ = geo.scene.ray_cast(deps, origin, delta.normalized(), distance=delta.length+.01)
        if hit and ob.original in targets:
            return True
    return False


def apply_paths(scene, shots, paths, sequence_id, sensor_mm=36.):
    """Replace only owned cameras/markers for supplied shots; keep other scene state."""
    specs = normalize_shots(shots)
    if not sequence_id or set(paths) != {s['id'] for s in specs}:
        raise ValueError('Explicit sequence ownership and exact shot IDs required')
    # Local Blender producers may supply mathutils.Vector or tuple XYZ.
    paths = {shot_id: [dict(p) for p in poses] for shot_id, poses in paths.items()}
    for poses in paths.values():
        for pose in poses:
            for key in ("position", "target"):
                if isinstance(pose.get(key), (Vector, tuple)):
                    pose[key] = list(pose[key])
    for s in specs:
        if len(paths[s['id']]) != s['end']-s['start']+1: raise ValueError('Frame count mismatch')
        for p in paths[s['id']]: validate_controls([dict(p,t=0),dict(p,t=1)])
        for marker in scene.timeline_markers:
            if marker.camera and s['start'] <= marker.frame <= s['end']:
                if marker.camera.get('camera_skill_sequence') != sequence_id or marker.camera.get('camera_skill_shot') != s['id']:
                    raise ValueError('Existing camera cut overlaps requested scope; resolve ownership before applying')
    original_frame = scene.frame_current
    cameras = {}
    try:
        for s in specs:
            owned = [o for o in scene.objects if o.type == 'CAMERA' and o.get('camera_skill_sequence') == sequence_id and o.get('camera_skill_shot') == s['id']]
            for marker in list(scene.timeline_markers):
                if marker.camera in owned:
                    scene.timeline_markers.remove(marker)
            for obj in owned:
                data = obj.data
                bpy.data.objects.remove(obj, do_unlink=True)
                if data.users == 0: bpy.data.cameras.remove(data)
            data = bpy.data.cameras.new(f'{sequence_id}:{s["id"]}')
            camera = bpy.data.objects.new(data.name, data)
            scene.collection.objects.link(camera)
            camera['camera_skill_sequence'] = sequence_id
            camera['camera_skill_shot'] = s['id']
            data.sensor_fit = 'HORIZONTAL'; data.sensor_width = sensor_mm
            camera.rotation_mode = 'QUATERNION'
            previous = None
            for f, p in enumerate(paths[s['id']], s['start']):
                camera.location = p['position']
                q = (Vector(p['target'])-Vector(p['position'])).to_track_quat('-Z','Y')
                if previous is not None and previous.dot(q) < 0: q.negate()
                camera.rotation_quaternion = q; previous = q.copy()
                data.lens=p['lens_mm']; data.shift_x=p['shift_x']; data.shift_y=p['shift_y']
                for k in ('location','rotation_quaternion'): camera.keyframe_insert(k, frame=f)
                for k in ('lens','shift_x','shift_y'): data.keyframe_insert(k, frame=f)
            for owner in (camera, data):
                action = owner.animation_data.action
                for layer in action.layers:
                    for strip in layer.strips:
                        for bag in strip.channelbags:
                            for curve in bag.fcurves:
                                for key in curve.keyframe_points: key.interpolation = 'LINEAR'
            marker = scene.timeline_markers.new(f'{sequence_id}:{s["id"]}', frame=s['start'])
            marker.camera = camera
            if s['start'] == scene.frame_start: scene.camera = camera
            cameras[s['id']] = camera
        return cameras
    finally:
        scene.frame_set(original_frame)
