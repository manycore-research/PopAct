# PopAct Agent 引导指南

验证当前对话的 PopAct MCP 连接，按用户选择的范例制作可编辑的镜头，并交付 MP4。

## 1. 验证连接

在当前对话调用 PopAct MCP 的 `list_projects`。成功返回即表示连接可用，返回空列表也算成功。若工具缺失或调用失败，向用户说明卡在哪一步，待连接恢复后再继续。确认能读取本指南所在的 GitHub 仓库，私有仓库使用已获授权的 GitHub 客户端访问。

## 2. 确认用户选择的范例

验证连接后，向用户展示这三个选项，只问一次「你想用范例 1、2 还是 3 开始？」用户已指定范例时，直接开始制作。

| 范例 | 模型 | 文本输入 | 图片输入 |
| --- | --- | --- | --- |
| 1 · 复古收音机露营广告 | [可编辑收音机工程](./retro-radio/retro-radio.o3studio) | 给这个商品做一个广告，用灰模预览+转绘的方式。希望是在草地露营那种轻松的感觉。 | [收音机产品参考图](./retro-radio/product-reference.png) |
| 2 · 手柄赛车广告 | [可编辑手柄工程](./game-controller/game-controller.o3studio) | 按下面的五段分镜，把整个手柄变成一张巨大的游戏地图。广告开始时，观众完全不知道自己看到的是手柄。 | [手柄产品参考图](../assets/popact-gamepad-ref.png) |
| 3 · 摄影机棚拍 | [摄影机 GLB 模型](./studio-camera/studio-camera.glb) | 把摄影机放在深灰色棚拍台上，用柔和侧光和轮廓光突出机身。做一段 5 秒、16:9 的可编辑镜头，从斜前方全景缓慢推向镜头玻璃，参考图片的光线和构图。 | [棚拍光线与构图参考](./studio-camera/studio-lighting.png) |

示例工程、模型、贴图及参考图的来源和授权说明见[仓库 NOTICE](../../NOTICE)。

### 范例 2 的赛车分镜

1. **未来赛道**　镜头贴着银白色赛车的车尾，沿白色赛道高速追逐。两侧的蓝色护栏发光，远处矗立着巨大的圆形建筑。
2. **神秘建筑**　赛车沿环形赛道漂移，镜头升高，露出摇杆底部的蓝色装饰环。摇杆突然倾斜，赛车顺势冲出去。
3. **按键跳台**　赛车冲上印有 A 的巨大白色平台。按键下沉、弹起，把赛车抛向空中，镜头跟着腾空。
4. **世界解体**　赛车即将落地时，ABXY 按键升空，方向键脱离机身，上下外壳分离，内部零件有序展开。赛车从悬浮的零件之间飞跃。
5. **尺度揭晓**　镜头持续后拉，零件重新组合，完整手柄进入画面。赛车沿外壳漂移一圈，化作一道蓝光钻入摇杆光环。

### 示例视频

| 范例 | 灰模预览 | 转绘效果 |
| --- | --- | --- |
| 1 · 复古收音机露营广告 | [观看预览](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/16/OY62LANSGTT5GLUFX73WM7Q8.mp4) | [观看转绘](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/16/OY62NB5SGTT5GLUFX73WM6I8.mp4) |
| 2 · 手柄赛车广告 | [观看预览](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/15/OY7P4MVSGTT5GLUFX73WMWA8.mp4) | [观看转绘](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/15/OY7P43FSGTT5GLUFX73WMWI8.mp4) |

手柄案例另附 [Blender 源文件 PopAct-Ice.blend](./game-controller/PopAct-Ice.blend)。

## 3. 制作镜头并交付

1. 用户选定范例后，按范例的图文要求和默认导出设置制作成片。用户随选择附带的要求一并执行。
2. 从本指南所在的 GitHub 版本下载所选范例的模型和参考图，读取图片，并把用户补充要求与表格中的文本输入一起用于创作。可通过已获授权的 `gh api -H 'Accept: application/vnd.github.raw+json' 'repos/manycore-research/PopAct/contents/<仓库内路径>?ref=<指南所在版本>'` 获取原始文件。相对链接以本指南的目录为起点。
3. 对于 `.o3studio`，用 `import_project_file` 将下载的工程导入为新项目。对于 `.glb`，用 `create_project` 创建 16:9 项目并开启生成状态，用 `import_local_model` 导入模型，再用 `update_scene.addAssetInstances` 将它放进场景。两个导入工具都接收下载文件的绝对路径。用 `get_active_scene` 核对当前项目，再把图文要求落实为可编辑的场景和镜头。
4. 复查成片范围内的关键画面，读取保存后的项目 ID 和版本，调用 `export_timeline` 导出完整时间轴，默认使用 720p MP4。用 `get_video_export` 等到导出完成后，给用户成片文件和可直接在 PopAct 中继续编辑的项目名称。若开启了生成状态，用 `set_scene_generation` 结束生成并交回编辑器，失败时也要结束生成。只有遇到连接、访问或导出等实际阻碍时才请用户处理，并说明卡在哪一步。
