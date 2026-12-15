<p align="center">
  <picture>
    <!-- Logo artwork retains Pop! Act visual styling; prose and repo naming use PopAct / popact -->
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
  <a href="https://github.com/your-org/popact/releases"><img alt="Release" src="https://img.shields.io/github/v/release/your-org/popact?style=flat-square&color=0077E6"></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-0077E6?style=flat-square"></a>
</p>

<p align="center">
  <!-- TODO: Replace with deployed PopAct Landing Page URL -->
  <a href="https://your-popact-website-url"><img alt="Visit our website" src="https://img.shields.io/badge/Visit%20our%20website-0077E6?style=for-the-badge&logoColor=white"></a>
  <a href="https://discord.gg/AqF64ahcH9"><img alt="Join our Discord" src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <!-- TODO: Replace with official X handle -->
  <a href="https://x.com/your-handle"><img alt="Follow on X" src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white"></a>
</p>

<p align="center">
  ⭐ <em>Help more creators discover PopAct — give the repo a Star!</em>
</p>

## PopAct

PopAct is an open-source **3D product video studio**. Drop in your product's 3D model and let MCP-compatible coding agents like **Claude Code**, **Codex**, or **WorkBuddy** block out the first cut. Whenever a shot feels off, drag the camera or tweak the pacing right inside the 3D viewport—or jump back to the same chat and let the agent continue from the exact framing you just set, leaving every other shot, light, and product detail untouched.

**Scope note:** PopAct focuses on getting real 3D product shots accurate and painless to revise—it is not a video generation model itself. When you want cinematic lighting or stylized look-dev, feed PopAct's 3D preview video into a video model like Seedance as reference; if a client asks for a framing change, reopen that version of the project and tweak the camera instead of rerolling the whole clip.

<!-- TODO: Replace with Hero Demo video or GIF before launch -->
<!-- ![PopAct 3D editor and live camera preview](./docs/assets/hero-demo.gif) -->
<p align="center"><em><!-- Left: 3D editor and shot timeline. Right: live camera preview. --></em></p>

## Quick Start

### Download Desktop App

Download the installer for your platform from [Releases](https://github.com/your-org/popact/releases) (**macOS Apple Silicon / Intel** and **Windows x64**).

1. **Import a model:** Load a local `.glb` 3D model (up to 500 MiB per file) or open a sample project. No 3D asset on hand? You can also connect a 3D generation API in the sidebar to generate and import models directly.
2. **Block with AI + direct by hand:** Connect local MCP and let Claude Code, Codex, or WorkBuddy draft the first cut. Adjust camera angles, focal length, and timing directly in the 3D viewport and timeline—or select objects in the scene (`@` mention) and return to the chat so your agent builds on your exact adjustments.
3. **Export video or project:**
   - **Video & stills:** Built-in FFmpeg renders silent H.264 video locally (**MP4 / MOV**, 480p / 720p / 1080p, 30 fps) as well as single-frame PNGs.
   - **Project archive & DCC handoff:** Save versioned `.o3studio` project packages (keep v1 intact, save v2 separately, and hand off to teammates with everything included), or export a full `.glb` back into Blender, C4D, Unity, or Rhino.

> **Local-first & optional services:** Core scene editing, 3D preview, local MP4/MOV/PNG/GLB export, and MCP control run **100% locally for free—no login required**, no per-render fees, and no watermarks. Optional 3D/image/video generation APIs (bring your own Tripo, Meshy, Fal.ai, or Volcengine Ark API keys) and optional LuxReal cloud services are available in the sidebar and billed directly by your chosen provider.

## Examples

### 1. PopAct Custom Gamepad: 3D Clay Previs → AI Relighting (22s)

<!-- TODO: Add reproducible .o3studio project and product reference links -->
`[TODO: sample .o3studio project]` · `[TODO: product reference image]`

<table>
  <tr>
    <th width="14%">Comparison</th>
    <th width="43%">PopAct 3D Clay Previs</th>
    <th width="43%">Downstream AI Video Relighting</th>
  </tr>
  <tr>
    <th>Preview</th>
    <td><!-- TODO: Replace with ./docs/assets/popact-gamepad-clay.gif or GitHub Assets video -->(TODO: <code>popact-gamepad-clay.gif</code> / MP4)</td>
    <td><!-- TODO: Replace with ./docs/assets/popact-gamepad-render.gif or GitHub Assets video -->(TODO: <code>popact-gamepad-render.gif</code> / MP4)</td>
  </tr>
  <tr>
    <td colspan="3">
      <p><b>Consumer hardware showcase (22s):</b> A miniature race car speeds around the thumbstick track into the A button → a signal stream dives into the shell → exploded view flying through the internal PCB → mid-air reassembly → breathing joystick ring close-up and hero lock-off.</p>
      <p>Because PopAct locks down exact geometry, internal components, and high-speed camera moves in 3D, the downstream video model preserves the <code>PopAct</code> logo, <code>A / B / X / Y / M / P</code> button markings, and every exploded part with <b>zero deformation</b>. Need to adjust a beat or angle? Edit that single shot in the <code>.o3studio</code> project and re-export—no full rerolls.</p>
      <!-- Optional: Embed ./docs/assets/popact-gamepad-keyframes.png below or above -->
    </td>
  </tr>
</table>

### 2. V8 Engine Exploded View: Low-Poly 3D Blocking → Photoreal Cleanroom Relighting (15s)

<!-- TODO: Replace with ./docs/assets/popact-v8-engine-wipe.gif or upload popact-v8-engine-wipe-1080p.mp4 to GitHub Assets -->
<p align="center"><em>(TODO: Before/after wipe preview — <code>popact-v8-engine-wipe.gif</code> / <code>popact-v8-engine-wipe-1080p.mp4</code>)</em></p>

**Precision mechanical exploded view (15s single shot):** Block out the V8 engine's exploded-view timing and piston/crankshaft close-up camera move in rough 3D, pair it with a live-action cleanroom engine-stand reference frame, and feed both into Seedance 2.5 (Omni Reference) for the final photorealistic pass. 3D handles predictable structure and motion; AI handles machined metal and real-world lighting.

## For AI Agents

PopAct ships a local MCP (stdio) server. Connect **Claude Code**, **Codex**, or **WorkBuddy** to inspect the active scene, edit cameras and timeline shots, preview specific timestamps, and trigger viewport or video exports.

- **Desktop quick setup:** When connecting Claude Code, Codex, or WorkBuddy from PopAct, the desktop app automatically registers default allow rules for `popact` tools (respecting any existing approval rules).
- **Manual setup (from source):** Run `npm run build`, then configure your MCP client's stdio server with command `node` and the absolute path to `dist/node/mcp/main.js`.
<!-- TODO (Engineering): Add client config snippet or link to ./docs/mcp.md -->

Open a sample project (`[TODO: sample project path]`) and send a prompt like:

```text
[TODO: Sample prompt 1 — e.g., inspect the active scene, adjust only shot 2's yaw/focal length while keeping all other shots, lighting, and cut timing unchanged, and report what changed.]
```

Or adjust the framing manually in the 3D viewport first, then hand control back in the same conversation:

```text
[TODO: Sample prompt 2 — e.g., keep the camera angle I just set, slowly push in on the product detail, and hold the final frame for one extra second.]
```

<!-- TODO: Link to full MCP transcript and project diff doc -->
`[TODO: Full MCP call log & project diff]`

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
git clone https://github.com/your-org/popact.git
cd popact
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
    <td><a href="https://github.com/your-org/popact/issues/new">Open an issue</a> (please include OS, app version, repro steps, and MCP client)</td>
  </tr>
  <tr>
    <td>Feature requests</td>
    <td><a href="https://github.com/your-org/popact/issues/new">Open an issue</a></td>
  </tr>
  <tr>
    <td>Showcase & discussion</td>
    <td><a href="https://discord.gg/AqF64ahcH9">Join our Discord</a></td>
  </tr>
</table>

## License

PopAct's first-party source code is licensed under the [MIT License](./LICENSE). Licenses and attributions for bundled and third-party components (such as FFmpeg, OpenCascade.js, and libvips) are listed in [NOTICE](./NOTICE).
