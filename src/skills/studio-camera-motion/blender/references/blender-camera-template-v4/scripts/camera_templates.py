"""Deterministic local template matching and fitting with per-shot direct fallbacks.

Uses the bundled camera_runtime; never calls a model or API.
"""
import copy
import json
import math
from pathlib import Path

from camera_runtime.camera_contract import normalize_shots, sample_frames, VERSION

ASSET = Path(__file__).resolve().parents[1]/'assets'/'rules.json'
CATALOG = json.loads(ASSET.read_text(encoding='utf-8'))
RULES = {r['id']: r for r in CATALOG['rules']}
MOTION = {'static':3,'push':1,'pull':10,'truck_right':4,'truck_left':12,
          'orbit_left':2,'orbit_right':11,'rise':5,'descend':13,'follow':3}


def list_rules(kind=None):
    return [{'id':r['id'],'name':r['name'],'type':r['rule_type']} for r in RULES.values() if kind is None or r['rule_type']==kind]


def curve_point(curve, t):
    xyz = lambda p: [p[k] for k in 'xyz']
    if curve['tp'] == 'LS': return [a+(b-a)*t for a,b in zip(xyz(curve['p0']),xyz(curve['p1']))]
    if curve['tp'] == 'BEZ':
        points = [xyz(p) for p in curve['cv']]
        while len(points)>1: points=[[a+(b-a)*t for a,b in zip(p,q)] for p,q in zip(points,points[1:])]
        return points[0]
    if curve['tp'] == 'ARC':
        c=curve['circle'];cs=c['ccs'];angle=curve['s']+(curve['e']-curve['s'])*t
        return [cs['o'][k]+c['r']*(cs['dx'][k]*math.cos(angle)+cs['dy'][k]*math.sin(angle)) for k in 'xyz']
    raise ValueError('Unsupported curve')


def adapt_point(point, reference, actual, forward=(0,-1), reference_forward=(0,-1), mode='per_axis'):
    """Scale around reference bottom center; rotate to actual facing; translate once."""
    lo=[reference['min'][k] for k in 'xyz'];hi=[reference['max'][k] for k in 'xyz']
    dims=[b-a for a,b in zip(lo,hi)]
    if min(dims)<=0: raise ValueError('Reference box must have positive dimensions')
    scale=[(b-a)/d for a,b,d in zip(actual['min'],actual['max'],dims)]
    if min(scale)<=0: raise ValueError('Actual box must have positive dimensions')
    if mode=='uniform_height': scale=[scale[2]]*3
    elif mode!='per_axis': raise ValueError('Invalid scale mode')
    a=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,lo[2]]
    q=[point[i]-a[i] for i in range(3)]
    yaw=math.atan2(reference_forward[1],reference_forward[0])+math.pi/2
    c,s=math.cos(-yaw),math.sin(-yaw)
    q=[(q[0]*c-q[1]*s)*scale[0],(q[0]*s+q[1]*c)*scale[1],q[2]*scale[2]]
    yaw=math.atan2(forward[1],forward[0])+math.pi/2;c,s=math.cos(yaw),math.sin(yaw)
    return [(actual['min'][0]+actual['max'][0])/2+q[0]*c-q[1]*s,
            (actual['min'][1]+actual['max'][1])/2+q[0]*s+q[1]*c,actual['min'][2]+q[2]]


def match(shot):
    s=normalize_shots([shot])[0]
    reasons=list(s['fallback_reasons'])
    if len(s['motions'])>2 or any(m not in MOTION for m in s['motions']): reasons.append('unsupported_motion_combination')
    if len(set(s['motions']))!=len(s['motions']): reasons.append('duplicate_motion')
    if {'push','pull'}<=set(s['motions']) or {'rise','descend'}<=set(s['motions']): reasons.append('conflicting_motion')
    if s['exclude']: reasons.append('exclusion_requires_direct_plan')
    if set(s['constraints'])-{'fixed_position','fixed_target','fixed_lens','max_step_m'}: reasons.append('complex_or_cross_shot_constraint')
    if s.get('lens_mm') and s['lens_mm'][0]!=s['lens_mm'][1]: reasons.append('zoom_requires_direct_plan')
    if set(s['tune'])-{'scale_mode','scale_x','scale_y','scale_z','offset','radius','travel','height','angle_degrees','auto_fit'}: reasons.append('unsupported_tuning')
    if s['tune'].get('travel') is not None and len(s['motions'])!=1: reasons.append('travel_override_requires_single_linear_motion')
    if s['tune'].get('radius') is not None and not any(m.startswith('orbit') for m in s['motions']): reasons.append('radius_requires_orbit')
    if s['tune'].get('angle_degrees') is not None and not any(m.startswith('orbit') for m in s['motions']): reasons.append('angle_requires_orbit')
    if s['follow'] and s['constraints'].get('fixed_position'): reasons.append('follow_conflicts_with_locked_camera')
    if reasons: return {'hit':False,'reasons':sorted(set(reasons))}
    ids=[MOTION[m] for m in s['motions']]
    return {'hit':True,'rule_ids':ids,'names':[RULES[i]['name'] for i in ids], 'source_sha256':CATALOG['source_sha256']}


def relative_path(selection, actual, u, tune=None, forward=(0,-1)):
    tune=tune or {}
    origin=[(actual['min'][0]+actual['max'][0])/2,(actual['min'][1]+actual['max'][1])/2,actual['min'][2]]
    definitions=[RULES[i]['definition_json'] for i in selection['rule_ids']]
    def adapt(definition, t):
        orient=definition['referenceObjectOrientation']
        curve=definition['curve']
        if curve['tp']=='ARC' and tune.get('angle_degrees') is not None:
            if not math.isfinite(tune['angle_degrees']) or tune['angle_degrees']<=0: raise ValueError('Positive finite orbit magnitude required; choose direction by motion name')
            curve=copy.deepcopy(curve);curve['e']=curve['s']+math.copysign(math.radians(tune['angle_degrees']),curve['e']-curve['s'])
        return adapt_point(curve_point(curve,t),definition['referenceObjectBoundingBox'],actual,(0,-1),(orient['x'],orient['y']),tune.get('scale_mode','per_axis'))
    first=definitions[0]
    p=adapt(first,u)
    for definition in definitions[1:]:
        a,b=adapt(definition,0),adapt(definition,u)
        p=[p[i]+b[i]-a[i] for i in range(3)]
    scales=[tune.get(k,1.) for k in ('scale_x','scale_y','scale_z')]
    if any(not math.isfinite(v) or v<=0 for v in scales): raise ValueError('Scales must be finite and positive')
    p=[origin[i]+(p[i]-origin[i])*scales[i] for i in range(3)]
    if tune.get('travel') is not None:
        if len(definitions)!=1 or first['curve']['tp']!='LS' or not math.isfinite(tune['travel']) or tune['travel']<0:
            raise ValueError('travel requires one line and nonnegative finite distance')
        a,b=adapt(first,0),adapt(first,1);delta=[(b[i]-a[i])*scales[i] for i in range(3)];length=math.sqrt(sum(x*x for x in delta))
        if length<1e-8: raise ValueError('Cannot set travel on static path')
        p=[origin[i]+(a[i]-origin[i])*scales[i]+u*tune['travel']*delta[i]/length for i in range(3)]
    if tune.get('radius') is not None:
        radius=tune['radius'];dx,dy=p[0]-origin[0],p[1]-origin[1];old=math.hypot(dx,dy)
        if not math.isfinite(radius) or radius<=0 or old<1e-8: raise ValueError('Invalid orbit radius')
        p[0],p[1]=origin[0]+dx/old*radius,origin[1]+dy/old*radius
    if tune.get('height') is not None:
        if not math.isfinite(tune['height']): raise ValueError('Invalid height')
        # Offset the full path so its first height matches; retain rise/descend.
        z0=adapt(first,0)[2]
        p[2]+=tune['height']-(z0-origin[2])*scales[2]
    yaw=math.atan2(forward[1],forward[0])+math.pi/2;c,s=math.cos(yaw),math.sin(yaw)
    dx,dy=p[0]-origin[0],p[1]-origin[1]
    p[0],p[1]=origin[0]+dx*c-dy*s,origin[1]+dx*s+dy*c
    offset=tune.get('offset',[0,0,0])
    if len(offset)!=3 or not all(math.isfinite(v) for v in offset): raise ValueError('Invalid offset')
    return [p[i]+offset[i] for i in range(3)]


def plan_local(shots, geo):
    """No mutations. Use returned paths only for hits that pass shared checks."""
    from camera_runtime.camera_checks import assess, midpoint
    result={'version':VERSION,'paths':{},'matches':{},'reports':{},'fallback':[]}
    original=geo.scene.frame_current
    try:
        for s in normalize_shots(shots):
            sel=match(s);result['matches'][s['id']]=sel
            if not sel['hit']:
                result['fallback'].append({'id':s['id'],'reasons':sel['reasons']});continue
            actual=geo.at(s['start'],s['subject']);base=midpoint(actual)
            if min(b-a for a,b in zip(actual['min'],actual['max']))<=0:
                result['fallback'].append({'id':s['id'],'reasons':['degenerate_bbox_requires_direct_plan']});continue
            locked=s['motions']==['static'] and not s['follow']
            factors=[1.,.75,1.5,.5,2.,3.,4.]
            if s['tune'] and not s['tune'].get('auto_fit',False): factors=[1.]
            lenses=[s['lens_mm'][0]] if s.get('lens_mm') else [35.,24.,50.]
            best=None
            for factor in factors:
                for lens in lenses:
                    poses=[]
                    for f in range(s['start'],s['end']+1):
                        t=(f-s['start'])/(s['end']-s['start']);u=t if s['speed']=='linear' else t*t*(3-2*t)
                        pos=relative_path(sel,actual,u,s['tune'],s['forward'])
                        pos[:2]=[base[i]+(pos[i]-base[i])*factor for i in range(2)]
                        if s['follow'] or 'follow' in s['motions']:
                            now=midpoint(geo.at(f,s['subject']));pos=[pos[i]+now[i]-base[i] for i in range(3)]
                        roi=geo.roi(s,s['start'] if locked else f)
                        target=midpoint(roi)
                        pose={'position':pos,'target':target,'lens_mm':lens,'shift_x':0.,'shift_y':0.}
                        rect,_=geo.project(roi,pose)
                        cx=s['composition'][0]*(1-u)+s['composition'][1]*u
                        pose['shift_x']=(rect[0]+rect[2])/2-cx
                        pose['shift_y']=((rect[1]+rect[3])/2-.5)/geo.aspect
                        if locked and poses: pose=copy.deepcopy(poses[0])
                        poses.append(pose)
                    report=assess(geo,s,poses)
                    if best is None or len(report['failed'])<len(best[1]['failed']):best=(poses,report,factor,lens)
                    if report['numeric_pass']: break
                if best[1]['numeric_pass']: break
            result['reports'][s['id']]=best[1]
            if best[1]['numeric_pass']:
                result['paths'][s['id']]=best[0]
                sel['fit']={'radial_factor':best[2],'lens_mm':best[3]}
            else:
                result['fallback'].append({'id':s['id'],'reasons':best[1]['failed']})
    finally:
        geo.scene.frame_set(original)
    return result
