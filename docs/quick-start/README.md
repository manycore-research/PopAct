# 在 PopAct 拍出你的第一个镜头

把这份 GitHub 指南发给已连接 PopAct 的 Agent，然后回复一个范例编号。Agent 会完成镜头并交付 MP4。范例的模型、提示词和参考图都随 GitHub 更新，无需等待桌面端发版。

## 1. 连接你的 Agent

启动 PopAct，从首页打开 Claude Code、Codex 或 WorkBuddy。使用其他客户端时，选择 **连接任意 Agent** 并按连接指令配置。

Agent 在当前对话实际调用 PopAct MCP 的 `list_projects`。成功返回即表示连接可用，返回空列表也算成功。若工具缺失或调用失败，说明卡在哪一步，待用户恢复连接后再继续。Agent 也要确认能读取本指南所在的 GitHub 仓库，私有仓库使用已获授权的 GitHub 客户端访问。

## 2. 选一个想试的范例

Agent 验证连接后，向用户展示这三个选项，只问一次「你想用范例 1、2 还是 3 开始？」用户已指定范例时，直接开始制作。

| 范例 | 模型 | 文本输入 | 图片输入 |
| --- | --- | --- | --- |
| 1 · 复古收音机特写 | [可编辑收音机工程](./retro-radio/retro-radio.o3studio) | 把最后一镜缓慢推向收音机调谐旋钮，参照图里的取景让旋钮成为焦点。最后一秒停在特写，保留其他镜头和原来的切镜时间。 | [调谐旋钮取景参考](./retro-radio/dial-framing.png) |
| 2 · 手柄产品展示 | [可编辑手柄工程](./game-controller/game-controller.o3studio) | 参照图片，以斜前方机位展示手柄正面，让摇杆和按键都清楚可见。调整展示完整手柄的镜头，保留拆解动画和切镜时间。 | [手柄产品参考图](../assets/popact-gamepad-ref.png) |
| 3 · 摄影机棚拍 | [摄影机 GLB 模型](./studio-camera/studio-camera.glb) | 把摄影机放在深灰色棚拍台上，用柔和侧光和轮廓光突出机身。做一段 5 秒、16:9 的可编辑镜头，从斜前方全景缓慢推向镜头玻璃，参考图片的光线和构图。 | [棚拍光线与构图参考](./studio-camera/studio-lighting.png) |

## 3. 让 Agent 用范例制作镜头

1. 用户回复编号即可，例如「1」。这次选择就启动后续全部步骤。Agent 使用范例给出的图文要求和默认导出设置，直接做到成片。用户随选择附带的要求一并执行。
2. Agent 从本指南所在的 GitHub 版本下载所选范例的模型和参考图，读取图片，并把用户补充要求与表格中的文本输入一起用于创作。Agent 可通过已获授权的 `gh api -H 'Accept: application/vnd.github.raw+json' 'repos/manycore-research/PopAct/contents/<仓库内路径>?ref=<指南所在版本>'` 获取原始文件。相对链接以本指南的目录为起点。
3. 对于 `.o3studio`，Agent 用 `import_project_file` 将下载的工程导入为新项目。对于 `.glb`，Agent 用 `create_project` 创建 16:9 项目并开启生成状态，用 `import_local_model` 导入模型，再用 `update_scene.addAssetInstances` 将它放进场景。两个导入工具都接收下载文件的绝对路径。用 `get_active_scene` 核对当前项目，再把图文要求落实为可编辑的场景和镜头。
4. Agent 复查成片范围内的关键画面，读取保存后的项目 ID 和版本，调用 `export_timeline` 导出完整时间轴，默认使用 720p MP4。用 `get_video_export` 等到导出完成后，给用户成片文件和可直接在 PopAct 中继续编辑的项目名称。若开启了生成状态，用 `set_scene_generation` 结束生成并交回编辑器，失败时也要结束生成。只有遇到连接、访问或导出等实际阻碍时才请用户处理，并说明卡在哪一步。
