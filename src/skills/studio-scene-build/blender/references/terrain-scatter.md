# 地形上的重复资产

独立主石、显眼的树或建筑按身份逐个定位。背景资产群用参考图中的覆盖范围、尺度分布和空地约束一次生成。把近中远景或不同树种分层，以便每层使用适当的源模型、实际比例和占幅。源 GLB 的形态问题在原始资产归因中单列。

[scatter_from_masks.py](../scripts/scatter_from_masks.py) 在图像平面依密度采样锚点，做可变半径的间距拒绝，再把结果交现有 [place_assets.py](../scripts/place_assets.py) 从参考相机投射到真实承托网格。复用同一随机种子。排斥半径表示在参考图上应保留的间距，不等于树冠半径；需要树冠重叠时可降低排斥半径。近景跨越大深度时拆层。三维接触、穿插和通道净空仍在最终网格复核。

1. 外部 Python 环境需有 Pillow、NumPy 和 OpenCV。准备与原图同画幅的两张灰度图。`density` 的亮度表示相对取样权重。`allowed` 的白色区域允许放置，黑色用来保护水道、桥头、广场或构图留白。透明掩膜先导出灰度。给遮挡和树冠投影留出实际需要的边距。
2. 运行 `python scatter_from_masks.py layers.json placements.json`。输入含 `image_size`、`seed` 和 `layers`。每层提供 `id, density, allowed, support, count, radius_px, yaw_deg, variants`。半径和角度分别为像素和度数的二元范围。每个变体提供 `glb, anchor_xyz, scale`，锚点使用源资产坐标，scale 是该深度层校准后的统一缩放范围；可指定已有接口支持的 mounts、orientation_deg。可选 `blockers` 指向实际网格。路径相对于说明它的 JSON。
3. 读取各层实际采到的数目。禁止区或空间不足时保留短缺记录。把单独定位的关键资产与散布结果合入现有摆放清单，使用同一承托网格：`blender -b terrain.blend --python-exit-code 1 --python place_assets.py -- placements.json output_dir`。全部为零时跳过摆放并记录原因。
4. 当路由允许程序化建石，生成脚本可导入 [weathered_clast.py](../scripts/weathered_clast.py) 的 `make_clast(name, dimensions, material, seed, subdivisions=4)`。它返回底面中心为锚点的网格，按给定长宽高、非对称断面、局部裂隙和多尺度起伏生成，传入调用方已审核的材质。主石和细砾按参考占幅选择细分级别，链接少量几何变体。需要半埋时按真实地面和石形设置锚点。亚像素月尘或土粒优先体现在世界尺度的颜色、粗糙度与微法线中。

参考 Infinigen 的形态生成、表面选择与密度控制。这里的掩膜采样和岩石几何是本地实现；完整 Infinigen 场景生成需要另行验证其耗时和适用范围。[Infinigen](https://infinigen.cs.princeton.edu/)
