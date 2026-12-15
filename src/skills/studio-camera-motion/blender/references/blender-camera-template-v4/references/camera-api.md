# 内置相机与直接回退接口



在 Blender 的同一 Python 上下文中将本技能 `scripts` 目录加入 `sys.path`，导入 `camera_runtime.camera_contract` 和 `camera_runtime.camera_blender`。路径由本技能实际位置解析；所有运行文件均位于本目录。



```python

from camera_runtime.camera_contract import normalize_shots, direct_prompt, direct_paths

from camera_runtime.camera_blender import CameraScene, assess, apply_paths



bindings = {"lead": {"objects": ["已有角色ROOT名称"]},

            "bowl": {"objects": ["已有道具名称"]}}

shots = normalize_shots([{

    "id": "s01", "start": 1, "end": 144, "subject": "lead",

    "required": ["bowl"], "text": "完整原始剧情和本镜需求",

    "roi_z": [[0, 1], [0, 1]], "composition": [0.5, 0.5],

    "occupancy": [0.45, 0.9], "motions": ["push"],

    "speed": "linear", "critical_frames": [60, 90]

}])

geo = CameraScene(bpy.context.scene, bindings, obstacle_objects=[])

context = geo.context(shots)

prompt_text = direct_prompt(shots, context)

# 当前模型按 prompt_text 返回 response；不能把示例数值当作实际解。

paths = direct_paths(shots, response)

reports = {s['id']: assess(geo, s, paths[s['id']]) for s in shots}

# 完成必要的局部修正/关键帧查看后应用：

cameras = apply_paths(bpy.context.scene, shots, paths, '用户确认的序列ID', geo.sensor)

```



## 输入



| 字段 | 约定 |

| --- | --- |

| `bindings` | 语义ID→实际对象名列表；ROOT自动包含其网格子对象。双人/多人可绑定为联合主体。只采样需要的对象，找不到对象会明确报错。 |

| `start/end` | 含首尾的真实帧号；秒转帧按工程 fps/fps_base 做一次。路径接口至少2帧且不重叠；单帧预览直接设置相机姿态，不创建运动路径。 |

| `subject/required/exclude` | 主体、必须完整入画的其他绑定、不得入画的绑定；不能只写主角而漏掉剧情道具。 |

| `roi_z` | 起止两组主体高度比例 `[下界,上界]`；全身 `[0,1]`。中/近景根据实际部件确定比例，不固定所有角色都为1.7m。非人体道具使用完整轮廓或明确部件绑定。 |

| `composition` | 起止主体ROI的屏幕横向中心，0..1。 |

| `occupancy` | ROI屏幕高度允许区间；按目标景别明确设置。数字初筛不替代景别语义。 |

| `motions` | 模板匹配常见值：static、push、pull、truck_left/right、orbit_left/right、rise、descend、follow；更复杂动作直接生成。 |

| `follow` | 相机是否跟随主体世界位移，默认false。跟随与人物自身动作是两层不同数据。 |

| `forward` | 参考对象的水平正面方向，默认世界-Y；正面不明确时执行者确认或按场景确定。 |

| `speed` | linear匀速，smooth区间缓入缓出；默认smooth。控制点之间按此插值，再烘焙相机关键帧。 |

| `lens_mm` | 可选起止焦距；未给时生成器选择。显式值必须保留。 |

| `critical_frames` | 拿放、共同支撑、转身、遮挡变化等关键帧，加入常规5个采样时刻。 |

| `constraints` | 自动支持fixed_position、fixed_target、fixed_lens、max_step_m（世界单位）；其他要求保留在原文与此字段，报告unverified，需定向检查。模板匹配对未知约束回退直接生成。 |

| `fallback_reasons` | 执行者识别到的模板不支持项，如contact、subject_switch、reuse_camera、match_cut、precise_angle_or_timing；任何非空值触发直接生成。不能用空列表掩盖原文复杂要求。 |



世界位置使用 Blender 世界单位；输入以米表达时除以 `scene.unit_settings.scale_length`。lens始终为mm。工程的fps、画幅与像素宽高比保持原值；新相机统一水平sensor-fit，传入真实sensor-width（默认沿用当前相机或36mm），上下文明确记录。新相机裁切面等渲染兼容参数由当前执行者按已有场景范围设置。



墙体、门框等会影响路径时，向 `obstacle_objects` 传入相关对象名，context只输出其起点包围盒。移动遮挡物应另外绑定并提供其关键帧状态，不将起点障碍摘要视为整个动画；环境没有相关阻挡时传空列表。`allowed_camera_box` 可选显式世界min/max，不能套用宫殿测试的固定边界。



## 输出与局部修改



直接生成返回 `{"shots":[{"id":"s01","controls":[{"t":0,"position":[x,y,z],"target":[x,y,z],"lens_mm":35,"shift_x":0,"shift_y":0}, ...]}]}`。每镜至少起止两点，按路径需要增加，t严格递增至1。摄像机沿局部-Z看向target、Y朝上；用四元数保持旋转连续。直上直下取景依赖Blender的track-quaternion姿态，精确滚转需要定向实现，不能忽略原要求。



`direct_paths` 验证数量、字段与有限数值，生成每帧路径。`assess` 用相同检查评估直接生成与模板路径的ROI、必要道具、粗遮挡、方向、锁定、范围与显式焦距；输出 `numeric_pass/failed/unverified_constraints/samples`。射线中心测试可能漏掉细部遮挡或报告不确定，不是完整视频验收。



`apply_paths` 只更新给定sequence_id和shot_id拥有的相机/切点，不设置工程帧率、渲染、材质、人物动作、保存路径。其他相机切点与指定范围冲突时明确报错，由当前执行者决定编辑范围。修改绑定、表演或几何后重新建立CameraScene，避免使用过期采样缓存。



本技能补回退时只将miss_shots交给direct_prompt/direct_paths；将返回paths与模板成功paths按ID合并，最后一次应用。完整剧情需要跨镜关系时携带必要的相邻镜头参数，不能重写已通过镜头。

