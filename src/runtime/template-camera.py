"""Run the bundled Blender planner with the desktop scene geometry adapter."""
import json
import math
from itertools import product
from camera_runtime.camera_checks import SubjectRegion, assess, dot, difference
from camera_runtime.camera_contract import direct_paths, normalize_shots, sample_frames
from camera_templates import plan_local


def cross(a, b):
    return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]


def unit(v):
    length = math.hypot(*v)
    return [x/length for x in v]


class Geometry(SubjectRegion):
    sensor = 36.

    def __init__(self, aspect, allowed, bounds, visible):
        self.aspect = aspect
        self.allowed = allowed
        self.bounds = bounds
        self.ray_visible = visible
        self.scene = self
        self.frame_current = 0

    def frame_set(self, frame):
        self.frame_current = frame

    def refresh(self):
        pass  # The host supplies the evaluated geometry for the requested frame.

    def at(self, frame, key):
        return self.bounds[frame if len(self.bounds)>1 else 0][key]

    def visible(self, key, pose):
        return self.ray_visible(self.frame_current, key, *pose['position'])

    def project(self, box, pose):
        p = pose['position']
        forward = unit(difference(pose['target'], p))
        right = cross(forward, [0,0,1])
        # Blender's -Z/Y tracking orientation at the vertical pole.
        right = unit(right) if math.hypot(*right)>1e-12 else [1,0,0]
        up = cross(right,forward)
        points = []
        for corner in product(*zip(box['min'],box['max'])):
            delta = difference(corner,p)
            depth = dot(delta,forward)
            scale = pose['lens_mm']/self.sensor/(depth if abs(depth)>1e-9 else 1e-9)
            points.append((.5+dot(delta,right)*scale-pose['shift_x'],
                           .5+(dot(delta,up)*scale-pose['shift_y'])*self.aspect, depth))
        x,y,z = zip(*points)
        return [min(x),min(y),max(x),max(y)],min(z)


def compile_shot(encoded, visible):
    request = json.loads(encoded)
    shot = normalize_shots([request['shot']])[0]
    geo = Geometry(request['aspect'],request['allowed'],request['bounds'],visible)
    result = plan_local([shot],geo)
    key = shot['id']
    source = 'template'
    if result['fallback']:
        reasons = result['fallback'][0]['reasons']
        if not request['controls']:
            raise ValueError(f"{key}: direct controls required: {', '.join(reasons)}")
        paths = direct_paths([shot], {'shots':[{'id':key,'controls':request['controls']}]})
        report = assess(geo,shot,paths[key])
        if not report['numeric_pass']:
            raise ValueError(f"{key}: direct path failed: {report['failed']}; samples: {report['samples']}")
        source = 'direct_fallback'
    else:
        paths = result['paths']
        report = result['reports'][key]
    return json.dumps(dict(poses=paths[key],receipt=dict(shotId=key,source=source,
        match=result['matches'][key],fallback=result['fallback'],report=report)),allow_nan=False)
