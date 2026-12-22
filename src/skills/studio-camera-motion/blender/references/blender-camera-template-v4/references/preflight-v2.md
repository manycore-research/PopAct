# Camera Parameter Precheck

```python
from camera_runtime.camera_contract import (
    make_shot, make_control, forward_from_yaw, preflight)

shot = make_shot('s01', 1, 48, 'A',
                 forward=forward_from_yaw(0), motions=['push'])
# yaw=0 faces world -Y and yaw=90 faces world +X. Pass [dx, dy] for a known world direction.
response = {'shots': [{'id': 's01', 'controls': [
    make_control(0, (0,-7,2), (0,0,0.9), 35),
    make_control(1, (0,-5,2), (0,0,0.9), 35)]}]}
report = preflight([shot], response)
if not report['ok']:
    raise ValueError(report['issue'])
```

Pure Python pre-screening can be performed before Blender starts. Construct a function visible to fill the default field agreed in the document;
The certifier still rejects the missing field, error type, NaN/Infinity, zero direction, camera position equal to target in the original JSON.
`[0,0]` does not automatically change to a default orientation, nor does it guess from the point of target the person's face, and does not silently repair the original model response.
`[35,35]`, `forward`, 2D direction, `position/target` coordinates of 3D world,
Control points must contain `t/position/target/lens_mm/shift_x/shift_y`. Error with the corresponding field path and correction hint.

Pre-screening does not justify camera visibility, continuous support, contact or lens synonyms; After that, the actual scene sampling and the assss were run.
Rebuild CameraScene after changing geometry or performance. Expired caches cannot be reused.
