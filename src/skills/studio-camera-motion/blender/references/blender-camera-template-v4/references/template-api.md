# 模板本地匹配与微调



将本技能 `scripts` 加入sys.path后，导入 `camera_templates`。它只加载本目录内的 camera_runtime 和规则资产，不连接数据库或模型服务。



```python

from camera_templates import plan_local

local = plan_local(shots, geo)

miss_ids = {item['id'] for item in local['fallback']}

miss_shots = [s for s in shots if s['id'] in miss_ids]

# miss_shots 非空时使用本目录内置直接生成，不调用其他 skill。

from camera_runtime.camera_contract import direct_prompt, direct_paths

from camera_runtime.camera_blender import assess, apply_paths

if miss_shots:

    prompt_text = direct_prompt(miss_shots, geo.context(miss_shots), feedback=local['fallback'])

    # 当前模型按 prompt_text 返回 response 后继续；不是固定示例响应。

    direct = direct_paths(miss_shots, response)

    reports = {s['id']: assess(geo, s, direct[s['id']]) for s in miss_shots}

    # 未通过分镜先局部修正，达到预算后明确返回失败，不作为通过路径应用。

    local['paths'].update({s['id']: direct[s['id']] for s in miss_shots if reports[s['id']]['numeric_pass']})

# 最后对已通过分镜合并应用；检查及失败记录另外保留。

passed = [s for s in shots if s['id'] in local['paths']]

cameras = apply_paths(geo.scene, passed, local['paths'], '本次序列ID', geo.sensor)

```



返回 `paths`（只含已通过数字检查的本地路径）、`matches`（规则ID/名称/拟合值）、`reports`、`fallback`（逐镜ID与原因）。读取全部规则名称用 `list_rules()`，按类型读取用 `list_rules('MOTION_TRAJECTORY')`；常规命中流程不把34条定义送入模型。



当前本地常见路径：固定、推、拉、左右横移、左右环绕、升、降、跟随；每镜最多两项同时叠加。更多阶段用独立分镜；同一镜复杂的先后动作或语义不支持时进入内置直接生成，不擅自增加切镜。目录保留原始34条规则，低位/鸟瞰等特殊规则并未全部作为自动命中开放。



## tune 快捷参数



| 字段 | 含义 |

| --- | --- |

| `scale_mode` | 默认per_axis：XYZ分别按实际/参考包围盒尺寸缩放；uniform_height：三轴统一使用高度比。 |

| `scale_x/y/z` | 在包围盒适配结果上追加各轴比例，正数，默认1。参考1.7、实际3.4时Z已自动×2，不要重复手动×2。 |

| `offset` | 世界XYZ平移，默认[0,0,0]。 |

| `radius` | 环绕水平半径，正数；可与角度一起设置。 |

| `angle_degrees` | 环绕角度幅值，正数；左右方向由motion指定。 |

| `travel` | 单一直线运动的路径长度，非负；复合路径/弧线不接受这个字段。 |

| `height` | 起点相对主体包围盒底部的高度，保留后续升降差值。 |

| `auto_fit` | 指定任何tune后默认不额外自动缩放半径；只有显式true才允许本地拟合再改变半径比例。 |



距离参数均为Blender世界单位；米需按工程单位转换。坐标适配顺序：参考底部中心归一化→按轴缩放→对象朝向旋转→实际基点平移。复合运动以首条曲线为基准，叠加其他曲线相对起点的位移，避免重复加入基点。



无显式微调时仅尝试有限半径比例及候选焦距，并保留用户给定焦距。命中失败、无法取景、冲突或超出实现范围进入内置直接生成；不得继续无上限搜索。模板拟合通过后仍检查关键帧/视频，不能把数值拟合等同于剧情达标。



资产 `rules.json` 由历史SQL提取，只包含规则与来源哈希。该技能接口为生产整理版，不能用历史测评结果宣称本版本已达到同样耗时或质量。

