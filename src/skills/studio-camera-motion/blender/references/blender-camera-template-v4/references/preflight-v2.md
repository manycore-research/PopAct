# 相机参数预检

```python
from camera_runtime.camera_contract import (
    make_shot, make_control, forward_from_yaw, preflight)

shot = make_shot('s01', 1, 48, 'A',
                 forward=forward_from_yaw(0), motions=['push'])
# yaw=0面向世界-Y，yaw=90面向世界+X；输入已知世界方向时直接给[dx,dy]。
response = {'shots': [{'id': 's01', 'controls': [
    make_control(0, (0,-7,2), (0,0,0.9), 35),
    make_control(1, (0,-5,2), (0,0,0.9), 35)]}]}
report = preflight([shot], response)
if not report['ok']:
    raise ValueError(report['issue'])
```

纯Python预检可在启动Blender前执行。构造函数显式填充文档约定的默认字段；
验证器仍拒绝原始JSON中缺失字段、错误类型、NaN/Infinity、零方向、相机位置等于目标等问题。
不把 `[0,0]` 自动改为默认朝向，也不从目标点猜人物正面，不静默修补原始模型响应。
显式焦距为起止正数 `[35,35]`，`forward` 为二维方向，`position/target` 为三维世界坐标，
控制点必须包含 `t/position/target/lens_mm/shift_x/shift_y`。错误带对应字段路径与修正提示。

预检不证明相机可见性、连续支撑、接触或镜头语义正确；之后仍运行实际场景采样与assess。
修改几何或表演后重建CameraScene，不能复用过期的缓存。
