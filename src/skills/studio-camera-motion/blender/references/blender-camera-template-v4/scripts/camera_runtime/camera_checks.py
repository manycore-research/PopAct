"""Camera acceptance checks shared by the Blender and PopAct geometry backends."""
import math
from .camera_contract import normalize_shots, sample_frames, validate_controls


def difference(a, b):
    return [x-y for x, y in zip(a,b)]


def dot(a, b):
    return sum(x*y for x,y in zip(a,b))


def midpoint(box):
    return [(a+b)/2 for a, b in zip(box['min'], box['max'])]


def in_frame(rect, depth, margin=0.01):
    return depth > .001 and min(rect[0], rect[1], 1-rect[2], 1-rect[3]) >= -margin


def assess(geo, shot, poses):
    s = normalize_shots([shot])[0]
    if len(poses) != s['end']-s['start']+1:
        raise ValueError('Path length does not match inclusive frame range')
    for pose in poses:
        validate_controls([dict(pose, t=0), dict(pose, t=1)])
    original = geo.scene.frame_current
    failures, samples = [], []
    try:
        for f in sample_frames(s):
            geo.scene.frame_set(f)
            geo.refresh()
            pose = poses[f-s['start']]
            rect, depth = geo.project(geo.roi(s, f), pose)
            row = {'frame': f, 'roi_rect': rect, 'failed': []}
            if not in_frame(rect, depth): row['failed'].append('subject_roi_clipped')
            if not s['occupancy'][0] <= rect[3]-rect[1] <= s['occupancy'][1]: row['failed'].append('roi_scale')
            u = (f-s['start'])/(s['end']-s['start'])
            cx = s['composition'][0]*(1-u)+s['composition'][1]*u
            if abs((rect[0]+rect[2])/2-cx) > .08: row['failed'].append('composition')
            for key in [s['subject'], *s['required']]:
                if key != s['subject'] and not in_frame(*geo.project(geo.at(f, key), pose)):
                    row['failed'].append('required_clipped:'+key)
                if not geo.visible(key, pose): row['failed'].append('occluded_or_ray_unresolved:'+key)
            for key in s['exclude']:
                r, z = geo.project(geo.at(f, key), pose)
                if z > 0 and r[2] >= 0 and r[0] <= 1 and r[3] >= 0 and r[1] <= 1:
                    row['failed'].append('excluded_in_frame:'+key)
            samples.append(row)
        failures.extend(x for r in samples for x in r['failed'])
        if geo.allowed and any(any(v < lo or v > hi for v, lo, hi in zip(p['position'], geo.allowed['min'], geo.allowed['max'])) for p in poses):
            failures.append('camera_bounds')
        c = s['constraints']
        first, last = poses[0], poses[-1]
        locked = s['motions'] == ['static'] and not s['follow']
        for key, condition in [('position', c.get('fixed_position') or locked), ('target', c.get('fixed_target') or locked)]:
            if condition and any(math.dist(first[key], p[key]) > 1e-5 for p in poses): failures.append('fixed_'+key)
        if c.get('fixed_lens') or locked:
            if any(abs(first['lens_mm']-p['lens_mm']) > 1e-5 for p in poses): failures.append('fixed_lens')
        if locked and any(abs(first[k]-p[k]) > 1e-5 for p in poses for k in ('shift_x','shift_y')): failures.append('fixed_shift')
        origin = midpoint(geo.at(s['start'], s['subject']))
        end_anchor = midpoint(geo.at(s['end'], s['subject'])) if s['follow'] else origin
        r0 = math.dist(first['position'][:2], origin[:2]); r1 = math.dist(last['position'][:2], end_anchor[:2])
        if 'push' in s['motions'] and r0-r1 <= .001: failures.append('push_direction')
        if 'pull' in s['motions'] and r1-r0 <= .001: failures.append('pull_direction')
        heading = math.hypot(*s['forward'])
        forward = [s['forward'][0]/heading, s['forward'][1]/heading, 0]
        right = [-forward[1], forward[0], 0]
        displacement = difference(last['position'], first['position'])
        if s['follow'] or 'follow' in s['motions']:
            subject_delta = difference(midpoint(geo.at(s['end'],s['subject'])), origin)
            if math.hypot(*subject_delta) > .01 and dot(displacement, subject_delta) <= 0:
                failures.append('follow_direction')
            relative_delta = difference(displacement, subject_delta)
        else:
            relative_delta = displacement
        for mode,sign in [('truck_right',1),('truck_left',-1)]:
            if mode in s['motions'] and dot(relative_delta, right)*sign<=.001: failures.append(mode+'_direction')
        for mode,sign in [('orbit_left',-1),('orbit_right',1)]:
            if mode in s['motions']:
                bearings=[]
                for i,p in enumerate(poses):
                    anchor=midpoint(geo.at(s['start']+i,s['subject'])) if s['follow'] else origin
                    v=difference(p['position'], anchor)
                    bearings.append(math.atan2(dot(v,right),dot(v,forward)))
                angle=sum((b-a+math.pi)%(2*math.pi)-math.pi for a,b in zip(bearings,bearings[1:]))
                if angle*sign<=.001: failures.append(mode+'_direction')
        for mode, sign in [('rise',1),('descend',-1)]:
            if mode in s['motions'] and (last['position'][2]-first['position'][2])*sign <= .001: failures.append(mode+'_direction')
        if c.get('max_step_m') is not None and any(math.dist(a['position'],b['position']) > c['max_step_m'] for a,b in zip(poses,poses[1:])): failures.append('position_jump')
        if s.get('lens_mm') and (abs(first['lens_mm']-s['lens_mm'][0]) > .01 or abs(last['lens_mm']-s['lens_mm'][1]) > .01): failures.append('explicit_focal_length')
        unsupported = sorted(set(c)-{'fixed_position','fixed_target','fixed_lens','max_step_m'})
        return {'numeric_pass': not failures, 'failed': sorted(set(failures)), 'samples': samples,
                'unverified_constraints': unsupported, 'scope': 'sampled_geometry_only; narrative, framing intent, cuts and continuous video require review'}
    finally:
        geo.scene.frame_set(original)


class SubjectRegion:
    def roi(self, shot, frame):
        box = self.at(frame, shot['subject'])
        u = (frame-shot['start'])/(shot['end']-shot['start'])
        frac = [a+(b-a)*u for a, b in zip(*shot['roi_z'])]
        lo, hi = box['min'][:], box['max'][:]
        h = hi[2]-lo[2]
        lo[2], hi[2] = lo[2]+h*frac[0], lo[2]+h*frac[1]
        return {'min': lo, 'max': hi}
