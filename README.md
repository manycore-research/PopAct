<p align="center">
  <img alt="PopAct" src="./docs/logo/popact-logo-light.png" width="380">
</p>

<p align="center">
  <sub>by</sub>&nbsp;
  <a href="https://luxreal.ai/?utm_source=github&utm_campaign=popact">
    <img alt="LuxReal" src="./docs/logo/luxreal-logo.png" height="22" align="absmiddle">
  </a>
</p>

<h3 align="center">Open-source 3D product video studio: AI made the first cut. Now direct the rest.</h3>

<p align="center">
  <a href="#quick-start"><strong>Quick Start</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="#examples"><strong>Examples</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="#for-ai-agents"><strong>For AI Agents</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="#build-from-source"><strong>Build from Source</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="./README.zh-CN.md"><strong>简体中文</strong></a>
</p>

<p align="center">
  <a href="https://github.com/manycore-research/PopAct/releases"><img alt="Release" src="https://img.shields.io/github/v/release/manycore-research/PopAct?style=flat-square&color=0077E6"></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-0077E6?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://www.luxreal.ai/popact"><img alt="Download PopAct" src="https://img.shields.io/badge/Download%20PopAct-0077E6?style=for-the-badge"></a>
  <a href="https://discord.gg/AqF64ahcH9"><img alt="Join our Discord" src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
</p>

<p align="center">
  ⭐ <em>Help more creators discover PopAct — give the repo a Star!</em>
</p>

## PopAct

PopAct is an open-source **3D product video studio**. Drop in your product's 3D model and let MCP-compatible coding agents like **Claude Code**, **Codex**, or **WorkBuddy** block out the first cut. Whenever a shot feels off, drag the camera or tweak the pacing right inside the 3D viewport—or jump back to the same chat and let the agent continue from the exact framing you just set, leaving every other shot, light, and product detail untouched.

**Scope note:** PopAct focuses on getting real 3D product shots accurate and painless to revise—it is not a video generation model itself. When you want cinematic lighting or stylized look-dev, feed PopAct's 3D preview video into a video model like Seedance as reference; if a client asks for a framing change, reopen that version of the project and tweak the camera instead of rerolling the whole clip.

<p align="center">
  <a href="./docs/assets/popact-v8-engine-wipe-1080p.mp4"><img alt="V8 engine exploded view with 3D blocking and photoreal AI relighting" src="./docs/assets/popact-v8-engine-wipe.gif" width="800"></a>
</p>
<p align="center"><em>V8 engine exploded view, from PopAct 3D blocking to AI relighting.</em></p>

## Quick Start

[Watch the PopAct walkthrough (MP4)](https://qhstaticva-cos.kujiale.com/media/yun/help/video/UID_0687282b_ecb1_4ead_1797425769594.mp4)

### Download Desktop App

Download the installer for your platform from the [PopAct website](https://www.luxreal.ai/popact) (**macOS Apple Silicon / Intel** and **Windows x64**).

<details>
<summary>Seeing a security warning during installation or on first launch?</summary>

Confirm you downloaded the installer from the PopAct website before continuing.

- **macOS** — ExaCloud Co., Ltd. signed PopAct 1.0.0 with its Developer ID. This version has not been notarized by Apple. If macOS says Apple could not verify that PopAct is free of malware on first launch, click **Done**. Go to **System Settings → Privacy & Security**, find the message about PopAct, click **Open Anyway**, and confirm when prompted.
- **Windows** — The PopAct 1.0.0 Windows x64 installer is unsigned. If Microsoft Defender SmartScreen displays “Windows protected your PC,” select **More info**, then **Run anyway**.

</details>

Verify the PopAct connection, choose from three GitHub examples with models, prompts and reference images, and have your agent create the first shot. [Quick start in English](./docs/quick-start/README.en.md) · [简体中文](./docs/quick-start/README.md)

1. **Import a model:** Load a local `.glb` 3D model (up to 500 MiB per file) or open a sample project. No 3D asset on hand? You can also connect a 3D generation API in the sidebar to generate and import models directly.
2. **Block with AI + direct by hand:** Connect local MCP and let Claude Code, Codex, or WorkBuddy draft the first cut. Adjust camera angles, focal length, and timing directly in the 3D viewport and timeline—or select objects in the scene (`@` mention) and return to the chat so your agent builds on your exact adjustments.
3. **Export video or project:**
   - **Video & stills:** Built-in FFmpeg renders silent H.264 video locally (**MP4 / MOV**, 480p / 720p / 1080p, 30 fps) as well as single-frame PNGs.
   - **Project archive & DCC handoff:** Save versioned `.o3studio` project packages (keep v1 intact, save v2 separately, and hand off to teammates with everything included), or export a full `.glb` back into Blender, C4D, Unity, or Rhino.

> **Local-first & optional services:** Core scene editing, 3D preview, local MP4/MOV/PNG/GLB export, and MCP control run **100% locally for free—no login required**, no per-render fees, and no watermarks. Optional 3D/image/video generation APIs (bring your own Tripo, Meshy, Fal.ai, or Volcengine Ark API keys) and optional LuxReal cloud services are available in the sidebar and billed directly by your chosen provider.

## Examples

### 1. PopAct Custom Gamepad: 3D Clay Previs → AI Relighting (23s)

[Editable project](./src/desktop/example-projects/game-controller.o3studio) · [Product reference image](./docs/assets/popact-gamepad-ref.png)

<p align="center">
  <img alt="Gamepad comparison with PopAct 3D clay previs on the left and AI relighting on the right" src="./docs/assets/popact-gamepad-compare.gif" width="800">
</p>

[3D clay previs (MP4)](./docs/assets/popact-gamepad-clay-720p.mp4) · [AI relighting (MP4)](./docs/assets/popact-gamepad-render-720p.mp4)

A miniature race car rounds the thumbstick, then the camera flies through the exposed circuit board before the controller reassembles. The 3D project lets you edit each camera move and re-export the shot as a reference for relighting.

### 2. V8 Engine Exploded View: Low-Poly 3D Blocking → Photoreal Cleanroom Relighting (15s)

**Precision mechanical exploded view (15s single shot):** Block out the V8 engine's exploded-view timing and piston/crankshaft close-up camera move in rough 3D, pair it with a live-action cleanroom engine-stand reference frame, and feed both into Seedance 2.5 (Omni Reference) for the final photorealistic pass. 3D handles predictable structure and motion; AI handles machined metal and real-world lighting.

[V8 before-and-after comparison (1080p MP4)](./docs/assets/popact-v8-engine-wipe-1080p.mp4)

## For AI Agents

PopAct ships a local MCP (stdio) server. Connect **Claude Code**, **Codex**, or **WorkBuddy** to inspect the active scene, edit cameras and timeline shots, preview specific timestamps, and trigger viewport or video exports.

- **Desktop quick setup:** Click **Connect any Agent** to copy the built-in setup prompt and paste it into Claude Code, Codex, or WorkBuddy for automatic MCP setup and verification. When connecting Claude Code, Codex, or WorkBuddy from PopAct, the desktop app also automatically registers default allow rules for `popact` tools (respecting any existing approval rules).
- **Manual setup (from source):** Run `npm run build`, then configure your MCP client's stdio server with command `node` and the absolute path to `dist/node/mcp/main.js`.
  For example, add this to your Codex `config.toml` and reconnect the MCP server:

  ```toml
  [mcp_servers.popact]
  command = "node"
  args = ["/absolute/path/to/PopAct/dist/node/mcp/main.js"]
  ```

Send this prompt to your connected agent to choose an example and start creating. [Quick-start walkthrough](./docs/quick-start/README.en.md)

```text
Read https://github.com/manycore-research/PopAct/blob/master/docs/quick-start/README.en.md, verify the PopAct MCP connection, and ask me which example to use. Then download its assets from GitHub and start creating in PopAct.
```

If you chose the radio example, adjust the final shot's opening framing key in the timeline and continue in the same conversation.

```text
Read the updated final shot and use the opening framing key I just adjusted. Ease the camera toward the radio dial, then hold the close-up for the last second of the shot. Keep the existing cut times and tell me where to preview the move.
```

## Why PopAct

Images have ComfyUI, video has Seedance, and 2D code motion has Remotion / HyperFrames. **PopAct fills the missing piece: real 3D product shots that both AI and humans can refine together**—so you always walk away with an editable project, never a one-shot throwaway render.

- **Change just that one shot:** Client wants a tighter crop at second 3? Touch only that camera—every other shot, light, and cut stays intact.
- **Zero product hallucination:** Geometry, buttons, and logos come from real `.glb` assets, so hardware never warps across angles.
- **True two-way AI ↔ human workflow:** Let AI block the first cut, drag the camera by hand when something feels off, then let AI read back your new framing and direct the next beat.
- **Built for downstream pipelines:** Export local MP4/MOV clips as rock-solid guidance for Seedance and other video models, hand off `.o3studio` packages to teammates, or export `.glb` into Blender / C4D.

> **Current focus:** PopAct is currently tuned for consumer electronics, AI hardware, and compact product showcases rather than large environments, complex particle sims, or real-time VFX. Upcoming work focuses on complex-scene performance and deeper integration with open-source renderers such as Blender.

## Build from Source

PopAct is built with **Electron + React + PlayCanvas + TypeScript + Rspack** and requires **Node.js `>= 22.12.0`**. No cloud API keys are needed to run locally:

```bash
git clone https://github.com/manycore-research/PopAct.git
cd PopAct
npm ci
npm start
```

Common scripts:

| Command | Description |
| --- | --- |
| `npm start` | Build Node/Runtime and launch the desktop app in dev mode (renderer HMR enabled) |
| `npm run build` | Build desktop main process, Runtime, MCP server, and renderer bundle |
| `npm test` | Run core unit tests (Runtime routes, auth, and project validation) |

See [CONTRIBUTING.md](./CONTRIBUTING.md) for architecture notes and packaging instructions.

## Community

Star the repo to get notified about new releases.

- **Discord:** [Join our Discord](https://discord.gg/AqF64ahcH9)
- **WeChat / WeCom Group (Chinese Community):** Scan to join

<img src="./docs/assets/wechat-group-qr.png" alt="PopAct WeChat Group QR Code" width="200">

## Contributing

Pull requests are welcome—great sample projects, tutorials, and translations are just as valuable as code.

<table>
  <tr>
    <td>Bug reports</td>
    <td><a href="https://github.com/manycore-research/PopAct/issues/new">Open an issue</a> (please include OS, app version, repro steps, and MCP client)</td>
  </tr>
  <tr>
    <td>Feature requests</td>
    <td><a href="https://github.com/manycore-research/PopAct/issues/new">Open an issue</a></td>
  </tr>
  <tr>
    <td>Showcase & discussion</td>
    <td><a href="https://discord.gg/AqF64ahcH9">Join our Discord</a></td>
  </tr>
</table>

## License

PopAct's first-party source code is licensed under the [MIT License](./LICENSE). Licenses and attributions for bundled and third-party components (such as FFmpeg, OpenCascade.js, and libvips) are listed in [NOTICE](./NOTICE).
