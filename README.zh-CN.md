<p align="center">
  <img alt="PopAct" src="./docs/logo/popact-logo-light.png" width="380">
</p>

<p align="center">
  <sub>by</sub>&nbsp;
  <a href="https://luxreal.ai/?utm_source=github&utm_campaign=popact">
    <img alt="LuxReal" src="./docs/logo/luxreal-logo.png" height="22" align="absmiddle">
  </a>
</p>

<h3 align="center">开源 3D 产品视频片场：AI 出初稿，怎么改你说了算。</h3>
<p align="center">AI made the first cut. Now direct the rest.</p>

<p align="center">
  <a href="#快速开始"><strong>快速开始</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="#示例"><strong>示例</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="#让-ai-助手改镜头"><strong>连接 AI 助手</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="#从源码运行"><strong>从源码运行</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="./README.md"><strong>English</strong></a>
</p>

<p align="center">
  <a href="https://github.com/manycore-research/PopAct/releases"><img alt="Release" src="https://img.shields.io/github/v/release/manycore-research/PopAct?style=flat-square&color=0077E6"></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-0077E6?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://www.luxreal.com/popact"><img alt="下载 PopAct" src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD%20PopAct-0077E6?style=for-the-badge"></a>
  <a href="https://discord.gg/AqF64ahcH9"><img alt="Join our Discord" src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
</p>

<p align="center">
  ⭐ <em>让更多人发现 PopAct，一起壮大社区。给仓库点个 Star！</em>
</p>

## PopAct

PopAct 是一个开源的 **3D 产品视频片场**。丢进产品的 3D 模型，让 Claude Code、Codex、WorkBuddy 等支持 MCP 的编程助手排出第一版镜头；之后哪一镜不满意，直接在 3D 编辑器里拖机位、改节奏，甚至回到同一段对话让 AI 基于你刚调好的画面接着拍——其他镜头、灯光和产品外形原封不动。

**定位边界：** PopAct 专注把「真实 3D 产品镜头」定准、改省心，核心本身不是视频生成模型。需要电影级光影或特定画风时，把 PopAct 导出的 3D 预览视频交给 Seedance 等视频模型作参考即可；客户要改构图，回到对应版本的工程重新调机位，不用整条重抽。

<p align="center">
  <a href="./docs/assets/popact-v8-engine-wipe-1080p.mp4"><img alt="V8 发动机爆炸视图，左侧为 3D 预演，右侧为 AI 写实转绘" src="./docs/assets/popact-v8-engine-wipe.gif" width="800"></a>
</p>
<p align="center"><em>V8 发动机爆炸视图，从 PopAct 3D 预演到 AI 写实转绘。</em></p>

## 快速开始

[观看 PopAct 中文操作演示（MP4）](https://qhstaticva-cos.kujiale.com/media/yun/help/video/UID_935c2ce8_346f_4cb6_1797426018633.mp4)

### 下载桌面端

前往 [PopAct 官网](https://www.luxreal.com/popact) 下载对应系统的安装包（支持 **macOS Apple Silicon / Intel** 与 **Windows x64**）。

<details>
<summary>安装或首次打开时出现安全提示？</summary>

请先确认安装包来自 PopAct 官网，再按以下步骤操作。

- **macOS** — PopAct 1.0.0 已由 ExaCloud Co., Ltd. 使用 Developer ID 签名，尚未经过 Apple 公证。首次打开时，如果系统提示 Apple 无法验证 PopAct 是否包含恶意软件，请点「完成」。打开「系统设置」→「隐私与安全性」，找到关于 PopAct 的提示，点「仍要打开」并按提示确认。
- **Windows** — PopAct 1.0.0 的 Windows x64 安装包未签名。如果 Microsoft Defender SmartScreen 提示「Windows 已保护你的电脑」，点「更多信息」，再点「仍要运行」。

</details>

验证 PopAct 连接，从 GitHub 上三组带模型、提示词和参考图的范例中选一个，让 Agent 开始创作。 [中文快速开始](./docs/quick-start/README.md) · [English](./docs/quick-start/README.en.md)

1. **导入模型：** 导入本地 `.glb` 3D 模型（支持单个最大 500 MiB），或打开示例工程包；没有现成模型也可在侧栏接入 3D 生成服务直接入库。
2. **AI 排镜 + 动手微调：** 连接本地 MCP 后，让 Claude Code、Codex 或 WorkBuddy 排出第一版镜头；在 3D 视口和时间轴里直接拖机位、调焦距与时长，也可以点选场景对象（`@` 引用）后回到原对话让助手接着改。
3. **导出视频或工程：**
   - **导出视频 / 静帧：** 内置 FFmpeg 本地直接渲染无声 H.264 视频（**MP4 / MOV**，支持 480p / 720p / 1080p，30 fps），也可导出单帧 PNG。
   - **另存工程 / 回流 DCC：** 保存为 `.o3studio` 工程包（初稿留档、改稿另存，发给同事打开就能接着改），或导出完整 `.glb` 回流 Blender / C4D / Unity / Rhino 继续精修。

> **本地免费与可选服务说明：** 核心场景编辑、3D 预览、本地视频/静帧/GLB 导出及 MCP 控制全程在本地免费运行，**支持免登录直接使用**，不按渲染次数收费、不加水印。侧栏同时提供可选的 3D/图文视频生成 API（支持自带 Tripo、Meshy、Fal.ai、火山方舟等 API Key）与 LuxReal 账号云服务，相关费用由所选服务方收取。

## 示例

### 1. PopAct 定制手柄：3D 白模预演 → AI 转绘成片（23 秒）

[可编辑工程](./src/desktop/example-projects/game-controller.o3studio) · [整机外观参考图](./docs/assets/popact-gamepad-ref.png)

<p align="center">
  <img alt="手柄案例对比，左侧为 PopAct 3D 白模预演，右侧为 AI 转绘成片" src="./docs/assets/popact-gamepad-compare.gif" width="800">
</p>

[3D 白模预演（MP4）](./docs/assets/popact-gamepad-clay-720p.mp4) · [AI 转绘成片（MP4）](./docs/assets/popact-gamepad-render-720p.mp4)

微型赛车绕过摇杆，镜头穿过拆解后的电路板，随后手柄在空中合体。可以在 3D 工程中调整单个镜头，再导出该镜头作为转绘参考。

### 2. V8 发动机爆炸视图：低模 3D 预演 → 写实无尘车间转绘（15 秒）

**精密机械爆炸拆解（15 秒单镜）：** 先用低模 3D 预演定好 V8 发动机的爆炸拆解节奏与活塞曲轴特写运镜，搭配一张无尘车间引擎支架的实景参考帧，一并交给 Seedance 2.5（Omni Reference）生成最终写实光影成片。3D 负责绝对可控的结构与运镜，AI 负责金属质感与实景融合。

[V8 转绘前后对比（1080p MP4）](./docs/assets/popact-v8-engine-wipe-1080p.mp4)

## 让 AI 助手改镜头

PopAct 提供本地 MCP（stdio）服务，连接 **Claude Code、Codex、WorkBuddy** 等支持 MCP 的编程助手后，可直接读取当前场景、修改机位与时间轴、预览指定时间点并导出画面或视频。

- **桌面端快捷配置：** 点击「连接任意 Agent」即可复制内置配置提示词并发送给 Claude Code、Codex 或 WorkBuddy 自动完成 MCP 配置与验证；从 PopAct 连接 Claude Code、Codex 或 WorkBuddy 时，客户端会自动为 `popact` 工具补充默认放行规则（已有审批规则保持优先）。
- **手动配置（源码构建）：** 运行 `npm run build` 后，将 MCP 客户端的 stdio 服务配置为 `node`，参数填写本工作区 `dist/node/mcp/main.js` 的绝对路径。
  使用 Codex 时，可以把下面的配置加入 `config.toml`，再重新连接 MCP 服务。

  ```toml
  [mcp_servers.popact]
  command = "node"
  args = ["/absolute/path/to/PopAct/dist/node/mcp/main.js"]
  ```

将下面的指令发给已连接的 Agent，选择范例并开始创作。 [快速开始教程](./docs/quick-start/README.md)

```text
请读取 https://github.com/manycore-research/PopAct/blob/master/docs/quick-start/README.md，验证 PopAct MCP 连接，并询问我想选哪个范例。选定后从 GitHub 下载对应素材，在 PopAct 开始创作。
```

如果选择了收音机范例，可以在时间轴上手动调整最后一镜的起始取景关键帧，再回到同一段对话继续修改。

```text
读取最后一镜的最新状态，从我刚调整的起始取景关键帧缓慢推近收音机旋钮，最后一秒停在特写。保留原来的切镜时间，并告诉我从哪里开始预览。
```

## 为什么选择 PopAct

图像有 ComfyUI，视频有 Seedance，2D 代码动效有 Remotion / HyperFrames，**PopAct 补上的是「带真实 3D 模型、人机可双向精修的产品镜头」这一环**——拿到的永远是可继续改的工程，不是一次性的成片。

- **真的只改那一镜：** 客户点名改第 3 秒的构图，只动那一镜相机，其余镜头、灯光和节奏原封不动。
- **产品绝不变形：** 外形、按键和 Logo 来自真实 `.glb` 模型，不会像纯视频模型一样换个角度就长歪。
- **AI 与手动双向接力：** AI 出初稿，不顺眼直接动手拖机位；调好角度还能让 AI 读回现场继续拍下一镜，省掉反复嘴炮和盲猜坐标。
- **拿去转绘或回流都顺手：** 可直接本地出 MP4/MOV 作为 Seedance 等视频模型的稳定构图参考；也能随时导出 `.glb` 进 Blender / C4D，或用 `.o3studio` 工程包交给同事接着改。

> **当前范围：** 目前聚焦消费电子、AI 硬件等小体量产品展示，暂不面向大场景、复杂粒子和实时特效。后续计划持续优化复杂场景性能，并完善与 Blender 等开源渲染器的衔接。

## 从源码运行

PopAct 基于 **Electron + React + PlayCanvas + TypeScript + Rspack** 构建，本地运行需要 **Node.js `>= 22.12.0`**，无需任何云服务密钥：

```bash
git clone https://github.com/manycore-research/PopAct.git
cd PopAct
npm ci
npm start
```

常用开发命令：

| 命令 | 说明 |
| --- | --- |
| `npm start` | 构建 Node/Runtime 并在开发模式启动桌面端（支持渲染层热更新） |
| `npm run build` | 完整构建桌面端、Runtime、MCP 服务与渲染层 |
| `npm test` | 运行核心单元测试（Runtime 路由、鉴权与项目校验） |

更多架构说明与打包指南见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 关注我们

给我们点个 Star，第一时间收到 GitHub 的版本发布通知。

- **Discord（海外社区）**：[加入 Discord](https://discord.gg/AqF64ahcH9)
- **微信 / 企微交流群（中文社区）**：扫码加入

<img src="./docs/assets/wechat-group-qr.png" alt="PopAct 中文交流群活码" width="200">

## 贡献指南

欢迎提交 Pull Request，好用的示例工程、教程和翻译与代码同样重要。

<table>
  <tr>
    <td>缺陷报告</td>
    <td><a href="https://github.com/manycore-research/PopAct/issues/new">提交 issue</a>（请附系统版本、应用版本、复现步骤及 MCP 客户端）</td>
  </tr>
  <tr>
    <td>功能请求</td>
    <td><a href="https://github.com/manycore-research/PopAct/issues/new">提交 issue</a></td>
  </tr>
  <tr>
    <td>示例与讨论</td>
    <td><a href="https://discord.gg/AqF64ahcH9">加入 Discord</a></td>
  </tr>
</table>

## 许可证

PopAct 自研代码基于 [MIT License](./LICENSE) 开源。内置及引用的第三方组件（如 FFmpeg、OpenCascade.js、libvips 等）许可与署名见 [NOTICE](./NOTICE)。
