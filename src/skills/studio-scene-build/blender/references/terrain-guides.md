# 按参考线生成地形

从原图登记相机画幅、可见山脊、河道左右岸和遮挡区。硬装衍生图可补充连续性。保留一部分可见边界用于独立比较。点只要覆盖形状转折和河宽变化，树冠或建筑挡住的河段标为推定。机位不确定时先用相机模块选定投影。

在首次组装前运行 [terrain_guides.py](../scripts/terrain_guides.py)。它在已有 Blender 地形的顶面上拟合山脊高度、按每个截面的两岸位置下切河床，并把相交的同水位支流合成一张水面。基础地形要覆盖整个可见范围，网格要能分辨最窄的河段与坡面，平面尺度用当前工程单位。被挡住的背坡延续基础地貌。山崖、悬挑、洞穴另外建立实体，按原图分别决定外海与高处河段的水位。不同水位相交处由实体跌水或坡降连接。

输入 JSON 使用当前场景对象名。命令为 `blender -b base.blend --python-exit-code 1 --python terrain_guides.py -- guides.json terrain.blend`。输出使用新路径。已有场景生成脚本也可导入 `apply(scene, spec)`，在摆实例前调用一次。

| 字段 | 来源和作用 |
|---|---|
| `image_size, camera, terrain, top_group` | 原图宽高、已匹配相机、无修改器的基础网格、只含可变顶面顶点的顶点组。顶面可来自已有高程图或点图生成的地形。 |
| `ridges[].uv_depth` | 有序的 `[u,v,轴向深度]`，UV 以画面左上为原点归一化。深度为沿相机前向轴的正距离，由已知尺度、点图或粗模估计，保留其依据。 |
| `ridges[].shoulder_width` | 山脊影响宽度，按基底尺寸在世界单位下给出。 |
| `rivers[].banks_uv` | 顺流排列的截面，每项为 `[[左岸u,v],[右岸u,v]]`。弯道、分叉、岸宽变化处单独采样。 |
| `rivers[].water_z, depth, bank_blend` | 世界水位、河床深度、岸坡过渡宽度。水位可分段，指定工程内已有的 `water_material`。单图估计要标明。 |

裸地形照片有可信相机与高程范围时可另选 Pixels2Peaks。作者实现从相机和点图估计可见高度，用高程扩散模型补遮挡区；依赖和推理成本需单独计量。模型默认的海拔、倾角及补全区域都是先验。插画俯视图、室内和大面积前景遮挡应按可辨证据选路。[作者论文与代码入口](https://aryamaanjain.github.io/)

这套轻量脚本借鉴视点约束的山脊编辑和用河网约束地形的做法。它接收已经登记的参考特征，输出可编辑网格。保留原机位和全局视图分别检查轮廓和水体连通。[Terrain Sketching](https://pubs.cs.uct.ac.za/id/eprint/516/) · [Hydrology-based terrain](https://perso.liris.cnrs.fr/apeytavi/website/publication/hal-01339224/)
