"""Camera input and output contract. Pure Python; no network, files or model calls."""
import copy
import json
import math

VERSION = 'camera-contract-v2-local-20261027'
POSE_KEYS = ('position', 'target', 'lens_mm', 'shift_x', 'shift_y')


class CameraContractError(ValueError):
    def __init__(self, path, message):
        super().__init__(path+': '+message)
        self.diagnostic = {'code': 'camera_contract', 'paths': [path], 'message': message}


def _vector(value, size):
    return isinstance(value, (list, tuple)) and len(value) == size and all(finite(x) for x in value)


def forward_from_yaw(yaw_degrees):
    """Character convention: yaw=0 faces -Y, positive yaw about +Z."""
    if not finite(yaw_degrees):
        raise CameraContractError('/forward/yaw', 'Expected finite yaw in degrees.')
    angle = math.radians(yaw_degrees)
    return [math.sin(angle), -math.cos(angle)]


def make_shot(id, start, end, subject, **options):
    """Explicit constructor; forward defaults to -Y, never repairs explicit zero."""
    row = dict(options, id=id, start=start, end=end, subject=subject)
    return normalize_shots([row])[0]


def make_control(t, position, target, lens_mm, *, shift_x=0, shift_y=0):
    row = dict(t=t, position=list(position), target=list(target), lens_mm=lens_mm,
               shift_x=shift_x, shift_y=shift_y)
    _validate_control(row, '/control')
    return row


def preflight(shots, response=None):
    """Pure contract check, before Blender execution; no model calls or fixes."""
    try:
        normalized = normalize_shots(shots)
        if response is not None:
            direct_paths(normalized, response)
        return {'ok': True, 'shots': normalized, 'version': VERSION}
    except (ValueError, TypeError, KeyError, IndexError) as error:
        return {'ok': False, 'issue': getattr(error, 'diagnostic', {'code': 'camera_contract', 'paths': ['/'], 'message': str(error)})}


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def normalize_shots(shots):
    if not isinstance(shots, list) or not shots:
        raise CameraContractError('/shots', 'Expected a nonempty shot list.')
    result = copy.deepcopy(shots)
    seen = set()
    for index, s in enumerate(result):
        path = f'/shots/{index}'
        if not isinstance(s, dict):
            raise CameraContractError(path, 'Expected shot object.')
        if not isinstance(s.get('id'), str) or not s['id'] or s['id'] in seen:
            raise ValueError('Shot IDs must be unique nonempty strings')
        seen.add(s['id'])
        if any(not isinstance(s.get(k), int) or isinstance(s[k], bool) for k in ('start', 'end')) or s['end'] <= s['start']:
            raise ValueError('Use inclusive integer frame ranges with at least two frames')
        if not isinstance(s.get('subject'), str) or not s['subject']:
            raise ValueError('Explicit subject binding required')
        s.setdefault('required', [])
        s.setdefault('exclude', [])
        s.setdefault('critical_frames', [])
        s.setdefault('roi_z', [[0, 1], [0, 1]])
        s.setdefault('composition', [0.5, 0.5])
        s.setdefault('occupancy', [0.25, 0.94])
        s.setdefault('motions', ['static'])
        s.setdefault('follow', False)
        s.setdefault('speed', 'smooth')
        s.setdefault('forward', [0, -1])
        s.setdefault('tune', {})
        s.setdefault('constraints', {})
        s.setdefault('fallback_reasons', [])
        s.setdefault('text', '')
        for field in ('required', 'exclude', 'critical_frames', 'motions', 'fallback_reasons'):
            if not isinstance(s[field], list):
                raise CameraContractError(path+'/'+field, 'Expected a list.')
        for field in ('required', 'exclude', 'motions', 'fallback_reasons'):
            if any(not isinstance(v, str) or not v for v in s[field]):
                raise CameraContractError(path+'/'+field, 'Expected nonempty strings.')
        if not isinstance(s['follow'], bool):
            raise CameraContractError(path+'/follow', 'Expected boolean.')
        if not isinstance(s['constraints'], dict) or not isinstance(s['tune'], dict):
            raise CameraContractError(path, 'constraints and tune must be objects.')
        if not isinstance(s['roi_z'], list) or len(s['roi_z']) != 2 or not all(_vector(r, 2) for r in s['roi_z']):
            raise CameraContractError(path+'/roi_z', 'Expected [[bottom,top],[bottom,top]] with finite fractions.')
        for field in ('composition', 'occupancy'):
            if not _vector(s[field], 2):
                raise CameraContractError(path+'/'+field, 'Expected two finite numbers.')
        if s['speed'] not in ('linear', 'smooth'):
            raise ValueError('speed must be linear or smooth')
        for r in s['roi_z']:
            if len(r) != 2 or not all(finite(x) for x in r) or not 0 <= r[0] < r[1] <= 1:
                raise ValueError('roi_z is two [bottom, top] fractional ranges')
        if len(s['roi_z']) != 2 or len(s['composition']) != 2 or not all(finite(x) and 0 <= x <= 1 for x in s['composition']):
            raise ValueError('Invalid endpoint ROI/composition')
        if len(s['occupancy']) != 2 or not all(finite(x) for x in s['occupancy']) or not 0 < s['occupancy'][0] <= s['occupancy'][1] <= 1:
            raise ValueError('Invalid ROI occupancy interval')
        if not _vector(s['forward'], 2) or math.hypot(*s['forward']) < 1e-8:
            raise CameraContractError(path+'/forward', f'Nonzero horizontal forward required; got {s["forward"]!r}. Use [dx,dy], e.g. [0,-1] for world -Y, or forward_from_yaw(degrees); not a target point or 3D XYZ.')
        if 'lens_mm' in s and (not _vector(s['lens_mm'], 2) or min(s['lens_mm']) <= 0):
            raise CameraContractError(path+'/lens_mm', 'Expected two positive endpoint focal lengths in mm.')
        if any(isinstance(f, bool) or not isinstance(f, int) or not s['start'] <= f <= s['end'] for f in s['critical_frames']):
            raise ValueError('Critical frames must be inside the shot')
    ordered = sorted(result, key=lambda s: s['start'])
    if any(a['end'] >= b['start'] for a, b in zip(ordered, ordered[1:])):
        raise ValueError('Shot ranges overlap')
    return ordered


def sample_frames(s):
    return sorted(set([s['start'] + round((s['end'] - s['start']) * i / 4) for i in range(5)] + s['critical_frames']))


def _validate_control(c, path):
    expected = {'t', *POSE_KEYS}
    if not isinstance(c, dict):
        raise CameraContractError(path, 'Expected control object.')
    if set(c) != expected:
        raise CameraContractError(path, f'Missing={sorted(expected-set(c))}, extra={sorted(set(c)-expected)}; use make_control(t, position, target, lens_mm). shift_x/shift_y are required in raw JSON.')
    for key in ('t', 'lens_mm', 'shift_x', 'shift_y'):
        if not finite(c[key]):
            raise CameraContractError(path+'/'+key, 'Expected finite number, not null/string/bool.')
    for key in ('position', 'target'):
        if not isinstance(c[key], list) or not _vector(c[key], 3):
            raise CameraContractError(path+'/'+key, 'Expected world XYZ list of three finite numbers.')
    if c['lens_mm'] <= 0 or math.dist(c['position'], c['target']) < 1e-6:
        raise CameraContractError(path, 'Positive lens and distinct camera position/target required.')
    if not 0 <= c['t'] <= 1:
        raise CameraContractError(path+'/t', 'Normalized time must be in [0,1].')


def validate_controls(controls):
    if not isinstance(controls, list) or len(controls) < 2:
        raise ValueError('At least two controls required')
    for index, c in enumerate(controls):
        _validate_control(c, f'/controls/{index}')
    if controls[0]['t'] != 0 or controls[-1]['t'] != 1 or any(a['t'] >= b['t'] for a, b in zip(controls, controls[1:])):
        raise ValueError('Controls must increase strictly from t=0 to t=1')
    return controls


def interpolate(controls, u, speed='smooth'):
    i = next((i for i in range(len(controls)-1) if controls[i+1]['t'] >= u), len(controls)-2)
    a, b = controls[i:i+2]
    t = min(1., max(0., (u-a['t'])/(b['t']-a['t'])))
    if speed == 'smooth':
        t = t*t*(3-2*t)
    mix = lambda x, y: x + (y-x)*t
    return {k: [mix(x, y) for x, y in zip(a[k], b[k])] if isinstance(a[k], list) else mix(a[k], b[k]) for k in POSE_KEYS}


def direct_paths(shots, response):
    by_id = {s['id']: s for s in normalize_shots(shots)}
    if not isinstance(response, dict) or not isinstance(response.get('shots'), list) or any(not isinstance(r, dict) or not isinstance(r.get('id'), str) or 'controls' not in r for r in response['shots']):
        raise CameraContractError('/response/shots', 'Expected shot objects with id and controls.')
    rows = response['shots']
    if len(rows) != len(by_id) or {r['id'] for r in rows} != set(by_id):
        raise ValueError('Return exactly the requested shot IDs; no duplicates or omitted shots')
    paths = {}
    for row in rows:
        s = by_id[row['id']]
        controls = validate_controls(row['controls'])
        paths[s['id']] = [interpolate(controls, (f-s['start'])/(s['end']-s['start']), s['speed']) for f in range(s['start'], s['end']+1)]
    return paths


def direct_prompt(shots, context, feedback=None):
    """Only requested shots and related sampled geometry; no skill text or catalog."""
    specs = normalize_shots(shots)
    ids = {s['id'] for s in specs}
    subset = {k: v for k, v in context.items() if k != 'shots'}
    subset['shots'] = {k: v for k, v in context['shots'].items() if k in ids}
    body = {'shots': specs, 'scene': subset}
    if feedback is not None:
        body['feedback'] = feedback
    return (
        'Generate only cameras for the existing immutable Blender performance. '
        'Return JSON {"shots":[{"id":"requested ID","controls":[{"t":0,"position":[0,-5,2],'
        '"target":[0,0,1],"lens_mm":35,"shift_x":0,"shift_y":0},...]}]}. '
        'Example numbers are illustrative, not a solution. Use world XYZ, Z up, lens in mm. '
        'Use the fewest controls that preserve the requested path; include t=0 and t=1, strictly increasing. '
        'Respect scene sensor/aspect, speed, all subjects/props, critical action times and original text. '
        'Do not move actors, replace dolly movement with zoom, or omit a requirement to pass numeric checks. '
        'shift_x positive moves image left; shift_y positive moves image down. '
        'Fixed camera means fixed position, target, focal length and shift unless explicitly told to pan/zoom.\n'
        + json.dumps(body, ensure_ascii=False, separators=(',', ':')))
