# 按截面生成 PopAct 零件

从参考图取尺寸，或从原脚本的 `turned_body`、`arch_wall` 调用处读取实参。用 `get_skill` 返回的 `directory` 定位 [profile_parts.py](../scripts/profile_parts.py)。在包的 `scripts` 目录用普通 Python 3 运行下面的示例。函数只计算局部几何，位置、颜色和采样数按当前任务填写。

```python
import json
from profile_parts import arch_wall, turned_body

plinth = turned_body("stone", [(-.24, 1.39), (-.21, 1.46), (-.04, 1.46), (0, 1.41)],
                     color="#b49c80")
arch = arch_wall("masonry", width=3, height=5, depth=.24, span=2.5,
                 spring=2.1, rise=1.15, color="#ad917b")
models = [
    {"name": "展台", "position": [0, 0, 0], "rotation": [0, 0, 0], "parts": [plinth]},
    {"name": "后景拱墙", "role": "surroundings", "position": [-3.15, -.25, -3.4],
     "rotation": [0, 0, 0], "parts": [arch]},
]
print(json.dumps({"addModels": models}, ensure_ascii=False, allow_nan=False))
```

将输出的 `addModels` 连同当前 `projectId`、`expectedRevision` 和本批 `requestId` 传给 `update_scene`。给已有对象补件时只取对应零件，用 `appendParts`；替换同 key 的旧截面用 `replaceParts`。函数已经转换局部坐标。原脚本的对象位置另按 `(x, y, z) → (x, z, -y)` 转一次。拱墙零件自带的旋转用于竖起墙面，应保留在零件上。

用 `get_active_scene` 按返回的对象 ID 读回零件。此例展台应有 4 圈，最大直径 2.92 米，顶面标高为 0。拱墙有两个相距 0.24 米的截面，正视可看到净宽 2.5 米、拱顶距墙底 3.25 米的贯通开口；侧视可检查墙厚。

单个旋转体支持 2–24 个严格递增的高度，每圈 3–256 个点。原脚本允许同高变径的台阶；遇到这种截面时沿台阶拆为同一对象的上下零件，保留实际尺寸。拱墙的弧段数为 3–249。遇到依赖布尔、细分或修改器求值的其他造型，单独判断 PopAct 的表达方式。PopAct 的 `scene_run_python` 当前仅能创建盒、球、圆柱，这两个函数生成的 loft 通过 `update_scene` 提交。
