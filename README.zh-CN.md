<p align="center">
  <picture>
    <!-- 图像 Logo 保留 Pop! Act 视觉设计；正文与仓库名统一 PopAct / popact -->
    <source media="(prefers-color-scheme: dark)" srcset="./docs/logo/popact-logo-dark.png">
    <img alt="PopAct" src="./docs/logo/popact-logo-light.png" width="380">
  </picture>
</p>

<p align="center">
  <sub>by</sub>&nbsp;
  <a href="https://luxreal.ai/?utm_source=github">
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
  <a href="https://github.com/your-org/popact/releases"><img alt="Release" src="https://img.shields.io/github/v/release/your-org/popact?style=flat-square&color=0077E6"></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-0077E6?style=flat-square"></a>
</p>

<p align="center">
  <!-- 研发/上线前补充：PopAct 专属 Landing Page 地址 -->
  <a href="https://your-popact-website-url"><img alt="Visit our website" src="https://img.shields.io/badge/Visit%20our%20website-0077E6?style=for-the-badge&logoColor=white"></a>
  <a href="https://discord.gg/AqF64ahcH9"><img alt="Join our Discord" src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/your-handle"><img alt="Follow on X" src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white"></a>
</p>

<p align="center">
  ⭐ <em>让更多人发现 PopAct，一起壮大社区。给仓库点个 Star！</em>
</p>

## PopAct

PopAct 是一个开源的 **3D 产品视频片场**。丢进产品的 3D 模型，让 Claude Code、Codex、WorkBuddy 等支持 MCP 的编程助手排出第一版镜头；之后哪一镜不满意，直接在 3D 编辑器里拖机位、改节奏，甚至回到同一段对话让 AI 基于你刚调好的画面接着拍——其他镜头、灯光和产品外形原封不动。

**定位边界：** PopAct 专注把「真实 3D 产品镜头」定准、改省心，核心本身不是视频生成模型。需要电影级光影或特定画风时，把 PopAct 导出的 3D 预览视频交给 Seedance 等视频模型作参考即可；客户要改构图，回到对应版本的工程重新调机位，不用整条重抽。

<!-- 正式 Hero Demo 到位后替换为视频或 GIF -->
<!-- ![PopAct 3D 编辑器与实时镜头预览](./docs/assets/hero-demo.gif) -->
<p align="center"><em><!-- 左侧是 3D 编辑器与镜头时间轴，右侧实时呈现产品取景画面。 --></em></p>

## 快速开始

### 下载桌面端

前往 [Releases](https://github.com/your-org/popact/releases) 下载对应系统的安装包（支持 **macOS Apple Silicon / Intel** 与 **Windows x64**）。

1. **导入模型：** 导入本地 `.glb` 3D 模型（支持单个最大 500 MiB），或打开示例工程包；没有现成模型也可在侧栏接入 3D 生成服务直接入库。
2. **AI 排镜 + 动手微调：** 连接本地 MCP 后，让 Claude Code、Codex 或 WorkBuddy 排出第一版镜头；在 3D 视口和时间轴里直接拖机位、调焦距与时长，也可以点选场景对象（`@` 引用）后回到原对话让助手接着改。
3. **导出视频或工程：**
   - **导出视频 / 静帧：** 内置 FFmpeg 本地直接渲染无声 H.264 视频（**MP4 / MOV**，支持 480p / 720p / 1080p，30 fps），也可导出单帧 PNG。
   - **另存工程 / 回流 DCC：** 保存为 `.o3studio` 工程包（初稿留档、改稿另存，发给同事打开就能接着改），或导出完整 `.glb` 回流 Blender / C4D / Unity / Rhino 继续精修。

> **本地免费与可选服务说明：** 核心场景编辑、3D 预览、本地视频/静帧/GLB 导出及 MCP 控制全程在本地免费运行，**支持免登录直接使用**，不按渲染次数收费、不加水印。侧栏同时提供可选的 3D/图文视频生成 API（支持自带 Tripo、Meshy、Fal.ai、火山方舟等 API Key）与 LuxReal 账号云服务，相关费用由所选服务方收取。

## 示例

### 1. PopAct 定制手柄：3D 白模预演 → AI 转绘成片（22 秒）

<!-- 待补可复现工程包与原图链接 -->
`[待补示例工程 .o3studio]` · `[待补整机外观参考图]`

<table>
  <tr>
    <th width="14%">对比</th>
    <th width="43%">PopAct 3D 白模预演</th>
    <th width="43%">下游 AI 视频转绘成片</th>
  </tr>
  <tr>
    <th>画面预览</th>
    <td><!-- 上线时替换为 ./docs/assets/popact-gamepad-clay.gif 或 GitHub Assets 视频 -->（待补 <code>popact-gamepad-clay.gif</code> / MP4）</td>
    <td><!-- 上线时替换为 ./docs/assets/popact-gamepad-render.gif 或 GitHub Assets 视频 -->（待补 <code>popact-gamepad-render.gif</code> / MP4）</td>
  </tr>
  <tr>
    <td colspan="3">
      <p><b>消费电子宣传片（22 秒）：</b>微型赛车沿摇杆赛道冲入 A 键 → 信号流穿入机身 → 手柄爆炸拆解并穿行 PCB 内部结构 → 零部件空中合体 → 摇杆呼吸灯特写与整机定格。</p>
      <p>依靠 PopAct 在 3D 侧锁死产品外形、内部结构与高速运镜，下游视频模型转绘后 <code>PopAct</code> Logo、<code>A / B / X / Y / M / P</code> 按键字样以及所有拆解零件位置<b>全程零变形</b>。需要调整某一段构图或节奏时，回到 <code>.o3studio</code> 工程修改对应镜头重新导出预览即可，无需整条重抽。</p>
      <!-- 可选：首屏或表格下方直接嵌入 4x2 关键帧对比图 ./docs/assets/popact-gamepad-keyframes.png -->
    </td>
  </tr>
</table>

### 2. V8 发动机爆炸视图：低模 3D 预演 → 写实无尘车间转绘（15 秒）

<!-- 上线时替换为 ./docs/assets/popact-v8-engine-wipe.gif 或直接拖入 popact-v8-engine-wipe-1080p.mp4 到 GitHub Assets -->
<p align="center"><em>（待补划屏对比预览：<code>popact-v8-engine-wipe.gif</code> / <code>popact-v8-engine-wipe-1080p.mp4</code>）</em></p>

**精密机械爆炸拆解（15 秒单镜）：** 先用低模 3D 预演定好 V8 发动机的爆炸拆解节奏与活塞曲轴特写运镜，搭配一张无尘车间引擎支架的实景参考帧，一并交给 Seedance 2.5（Omni Reference）生成最终写实光影成片。3D 负责绝对可控的结构与运镜，AI 负责金属质感与实景融合。

## 让 AI 助手改镜头

PopAct 提供本地 MCP（stdio）服务，连接 **Claude Code、Codex、WorkBuddy** 等支持 MCP 的编程助手后，可直接读取当前场景、修改机位与时间轴、预览指定时间点并导出画面或视频。

- **桌面端快捷配置：** 从 PopAct 连接 Claude Code、Codex 或 WorkBuddy 时，客户端会自动为 `popact` 工具补充默认放行规则（已有审批规则保持优先）。
- **手动配置（源码构建）：** 运行 `npm run build` 后，将 MCP 客户端的 stdio 服务配置为 `node`，参数填写本工作区 `dist/node/mcp/main.js` 的绝对路径。
<!-- 研发补充：完整客户端配置示例或链接到 ./docs/mcp.zh-CN.md -->

打开示例工程（`[待补示例工程路径]`）后，可以直接把指令发给助手：

```text
[待补示例指令 1：例如读取当前场景，只调整某一镜的水平角/焦距，保留其余镜头、灯光和切镜时间，并回报改动参数。]
```

也可以先在 3D 视口里手动转好满意的构图，再回到同一段对话继续接力：

```text
[待补示例指令 2：例如保留我刚才手动调整好的机位角度，从这个构图缓慢推近产品细节，最后多停留一秒。]
```

<!-- 待补完整 MCP 调用记录与工程差异文档链接 -->
`[待补 MCP 调用记录与差异文档链接]`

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
git clone https://github.com/your-org/popact.git
cd popact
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
    <td><a href="https://github.com/your-org/popact/issues/new">提交 issue</a>（请附系统版本、应用版本、复现步骤及 MCP 客户端）</td>
  </tr>
  <tr>
    <td>功能请求</td>
    <td><a href="https://github.com/your-org/popact/issues/new">提交 issue</a></td>
  </tr>
  <tr>
    <td>示例与讨论</td>
    <td><a href="https://discord.gg/AqF64ahcH9">加入 Discord</a></td>
  </tr>
</table>

## 许可证

PopAct 自研代码基于 [MIT License](./LICENSE) 开源。内置及引用的第三方组件（如 FFmpeg、OpenCascade.js、libvips 等）许可与署名见 [NOTICE](./NOTICE)。
