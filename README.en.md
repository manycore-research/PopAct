# PopAct

[Latest English README](README.md) · [简体中文](README.zh-CN.md)

An open-source 3D workspace for creators making product images and videos.

[Product overview](#product-overview) · [Why PopAct?](#why-popact) · [Quick start](#quick-start) · [About the project](#about-the-project) · [Project maintenance](#project-maintenance)

## Product overview

PopAct is for creators who already have a 3D product model and need a hero image, a detail shot or a short video. In the workflow planned for the first release, you start in a local Codex or WorkBuddy chat. Ask it to “open the speaker project and make a video that moves from a wide shot to a close-up of the dial on the side.” The agent opens the desktop workspace for that project, connects to it through MCP and reads the scene. The chat stays open alongside the workspace so you can keep directing the shot as you watch it take shape.

Ask the agent to position the speaker and set up the camera move. In the workspace, you can turn the speaker so the dial faces the camera and adjust the final keyframe on the timeline. Back in the same chat, ask the agent to “hold this shot for one more second.” It reads your updated placement and keyframes before making the change. Once the shot looks right, save the project locally, choose the output camera and time range, preview the cut and export an MP4. You can reopen the project later and use the same scene for a product still.

**Viewport screenshot** (pending). A front three-quarter view showing the front and side of the product.

### Creative workflow (first-release goal)

![Start in the agent chat and refine the shot in PopAct. Return to the same chat for edits, or approve the shot and export an MP4.](docs/workflow/creative-en.svg)

## Why PopAct?

In the workflow planned for the first release, you can start with what you want the viewer to see. Ask Codex or WorkBuddy for “a hero shot of the speaker that shows both the logo and the dial on the side.” The agent opens the project and sets up a first composition. You can judge the angle by eye, turning the speaker in the workspace until the logo is clear and the dial is in view.

That framing becomes the starting point for the next shot. Back in the same chat, ask the agent to “move slowly in on the dial from this angle.” It reads the speaker and camera positions you settled on and builds the camera move from there. You only need to describe the move, which saves the back-and-forth of explaining the angle and trying to recreate it.

| Tool | Best suited to | Workflow |
| --- | --- | --- |
| PopAct | Producing a set of images or videos from an existing product model (first-release goal) | Start the shot in the agent chat, refine the framing in the workspace, then ask the agent to build a camera move from that framing. |
| Three.js Editor | Assembling a Three.js scene in a browser | Add geometry, lights and cameras in the editor and save the scene. [Editor](https://threejs.org/editor/) |
| Spline | Designing a 3D experience that responds to clicks or scrolling | Author objects, materials and interactions on the canvas, then publish an embeddable scene. [Product documentation](https://docs.spline.design/basics/what-is-spline) |

## Quick start

Verify the PopAct connection, choose one of three GitHub examples and start creating with your agent. [Quick start in English](./docs/quick-start/README.en.md) · [简体中文](./docs/quick-start/README.md)

### Make your first product video from an agent chat (first-release goal)

1. **Create a project.** In a local Codex or WorkBuddy chat, ask “Create a speaker project and model its enclosure and faceplate.” The agent creates an empty project through MCP and adds the parts. Open the project to inspect the model.
2. **Frame and refine the shot.** In the same chat, ask “Start with a wide shot of the speaker, then move slowly in on the faceplate.” Preview the move in the workspace and turn the speaker until the faceplate sits at the angle you want. Then ask the agent to “keep this angle and hold the final shot for one more second.” It reads your updated scene and adjusts the shot.
3. **Export the video.** Save the project locally, choose the output camera, and set the start and end points on the timeline. Preview the sequence through that camera, check that it holds on the faceplate for the extra second, then export an MP4.

### Run the current prototype from source

The current repository supports local project management and 3D preview. With Node.js 22.18.0 and npm installed, run these commands from the repository root. Local modeling requires no cloud service credentials.

```sh
npm ci
npm start
```

On first launch, the project list and local asset library are empty. Choose **New project** in **All projects** to create an empty scene.

The full-width timeline opens with a camera track. Drag the ruler to seek even before adding a shot. Collapsing the tracks keeps the ruler and playhead available. **Add camera** saves the editor pose. Right-click a camera track name and choose **Add shot** to create a three-second keyframed shot from the current camera pose at the playhead or the next free space. Drag a shot to move it or drag its edges to stretch it. Expand a camera to add or remove motion and framing keyframes. Framing keys control the shooting distance. Playback and export use the top active camera at overlaps and hold the preceding shot’s final pose in gaps.

Select a camera in the viewport to add a fixed shot or place stations for a moving shot. Existing projects continue to play their saved camera moves and transitions.

Open the action library on the **Characters and props** timeline row, choose a character, then click an available action such as **Idle**, **Walk**, or **Wave** to insert it at the playhead or the next available gap. Drag clips to move them, select one to edit its start and duration, or right-click to delete it. With the playhead inside a walk clip, choose **Add motion path** and select a straight line, S-curve or semicircle to match the clip’s timing. Click a point in the editor to seek to its frame. Drag a point to move that waypoint horizontally, drag the line to translate the path, or use the axis handles to adjust height. Use the timeline diamond to add or remove a waypoint and **Face direction of travel** to follow the path heading. Scrubbing, playback, and MP4 export use the same poses. An action-only sequence uses the first enabled camera for export.

Choose **Export GLB** in the project header to save the models, hierarchy, transforms, PBR materials and embedded textures in one file. Water exports as a static mesh. Animated skies, waves and the shot timeline are specific to PopAct. In Unity, install glTFast and copy the GLB into `Assets`. In Rhino 8, import it as a mesh scene. Agents can pass the `projectId` and `revision` from `get_active_scene` to `export_scene_glb` to obtain a local file path.

Click **Export video** to the right of the gallery in the workspace header. On the timeline, drag either edge to set the range, drag the selection to move it, or enter the start, end or duration in seconds. Use the timeline play button to preview the selection. Playback holds the last exported frame at the end. Select MP4 or MOV, then choose **Confirm export**. The finished video opens in the project gallery, where you can preview it or save a copy. macOS defaults to MOV and other platforms to MP4. The default is the full sequence at 1080p. Choose 480p, 720p or 1080p. Local video export uses a fixed 30 fps. The China site calculates dimensions from the target pixel count and aspect ratio. The global site uses the short edge. Each silent H.264 video samples the shooting camera, movement and keyframes at each output frame. Switching projects or editing the scene cancels an active export.

To troubleshoot a video export, filter the Console by `[VideoExport]` and use `jobId` to follow one export.

Agents can read the sequence with `get_active_scene` and edit it with `update_scene.cinematography`. To capture a still, seek to the desired millisecond in shooting layout with `preview_timeline`, then call `export_viewport`. Start a video with `export_timeline` and poll `get_video_export` for progress and the completed file path.

PopAct saves version 2 JSON projects with linked scene, collection, object, mesh, material, camera and action blocks. File coordinates are Z-up. Orbit targets and parametric geometry remain editable. Existing version 1 projects are backed up beside the original as `.v1.bak` on their first write in version 2.

### Open this checkout from an agent

Run `npm run build` in the checkout and configure the agent's `popact` stdio MCP server to run `node` with the absolute path to this checkout's `dist/node/mcp/main.js`. Reconnect the server after changing its path.

When you connect to Codex, Claude Code, or WorkBuddy from PopAct, PopAct adds automatic approval defaults for all tools on the `popact` server. Existing server-wide and per-tool approval settings take precedence in Codex. Claude Code and WorkBuddy keep existing allow, ask, and deny rules.

Existing connections receive the new defaults the next time you open the client from PopAct. Claude Code and WorkBuddy add defaults only for newly covered tools, so a rule you previously removed stays removed.

Ask the agent to open the PopAct asset library. Call `open_popact({ "page": "assets" })` to launch PopAct or navigate its running window. Sidebar destinations are `home`, `plugins` (Skills), `api`, `assets` and `projects`. The response confirms `page` after the renderer mounts it. Omitting the argument preserves the current view. Use `list_projects` to see recent projects. The user opens a project from the window; `open_project` does not change the page.

After the user opens a project in the window, click a scene object or type `@` in the top-right composer to reference it. Codex opens a draft in the linked chat. For WorkBuddy, copy the draft and paste it into your chat. If your WorkBuddy client reports a generic MCP client name, set `STUDIO_MCP_AGENT=workbuddy` in its PopAct MCP server configuration.

### Workbench tools in chat

| Task | MCP calls |
| --- | --- |
| Inspect connections and build progress | `get_popact_status`, `list_build_tasks` |
| Read the playhead and select a camera or material | `get_editor_state`, `select_camera`, `select_object` with `toggle` or `materialPart` |
| Edit a shot or undo an edit | Pass the shot ID and changed properties in `update_scene.shotChanges`. Call `restore_project` with the expected revision and direction. |
| Manage projects and camera paths | `import_project_file`, `export_project_file`, `duplicate_project`, `delete_project`, `import_camera_path` |
| Export Blender files | `export_blender_project`, `get_blender_export`, `cancel_blender_export` |
| List project outputs | `list_3d_generations`, `list_project_outputs` |
| Manage skills | `list_skills({ "includeDisabled": true })`, `set_skill_enabled`, `install_skill`, `remove_skill` |

After rebuilding the development checkout, restart PopAct and reconnect the host's MCP server to load the updated interfaces.

### Manage built-in and local skills

Open **Skills → Built-in skills** to view or toggle the bundled scene, camera and material workflows offline. To add a local skill, open **Skills → My Skills** and select the directory containing its `SKILL.md` and confirm the import. The YAML frontmatter supplies a `name` matching the directory name and a `description`. The Markdown body supplies the instructions. Use `metadata.example` for an optional sample request.

Under **API → 3D Generation**, enable multiple configurations and choose a default. Enter your Tripo, Meshy or Fal.ai API key and choose models from the catalog. Matching models in a configuration are tried in the order added. Skills can declare input modes and a preference such as `metadata.generation: { modes: [image], prefer: { provider: fal } }`.

Call `start_3d_generation` with the current skill name and source. PopAct filters enabled APIs by input and budget, honors an explicit target and ranks remaining matches by skill preference, default API and enable order. Custom APIs submit directly and bill the key owner. Official G1 returns a LuxReal credit quote for submission with `generate_3d_model`. On sites with image-to-3D enabled, pass 1–32 public URLs in `imageUrls`, main view first. For local images, set `expectedProvider` to `luxreal` and pass `imageAttachment` with optional `additionalImages`. PopAct uploads them to OUS. Reuse the request ID to recover a submission. If the error includes `requote: true`, request a fresh quote with a new request ID. Use `quote_3d_generation` for a quote-only request.

Under **API → 3D Generation → 火山方舟** (Volcengine Ark), enter an Ark API key with Seed3D 2.0 access and enable the configuration. Chat can target `ark` with a single reference image. PopAct extracts the GLB from the result ZIP and imports it into the model library.

Under **API → 3D Generation → Fal.ai**, enter your Fal.ai API key. PopAct connects directly to `https://queue.fal.run`. The default `meshy/v7.1` model selects the text or image endpoint for each input.

Under **API → Image generation** or **API → Video generation**, choose Fal.ai, Volcengine Ark or OpenRouter, enter a key for the service, enable it and save. In chat, name the provider and describe the image or video. Skills can discover enabled models with `list_media_generation_apis`, submit with `start_media_generation` and poll `get_media_generation` for the local file path. Files are stored under PopAct in the system pictures or videos directory.

An imported skill takes precedence over a bundled skill with the same name. Removing the import restores the bundled version. To keep a previously downloaded public skill, import its folder from `skills/managed/<site>/<account hash>/packages/<package hash>/<skill name>/` in the PopAct user data directory under **My Skills**, then set its enabled state.

PopAct copies the package into the local user profile. Importing the same name updates the copy and preserves its enabled state. Removing a local skill keeps the source directory. While PopAct is running, a connected agent can call `list_skills` to discover enabled skills and read the instructions with `get_skill({ name })`. The returned local directory contains the package's references.

### First launch and sign-in

Choose **Sign in** to open LuxReal inside PopAct. Once PopAct verifies your account, the sign-in window closes automatically and your avatar, display name, and available credits appear in the sidebar. Sign-in, enhanced rendering and model generation share the session for the selected site.

| Your choice | What happens on the next launch |
| --- | --- |
| Sign in | PopAct checks the saved LuxReal web session for the current environment and restores your account if the session is valid. |
| Skip for now | PopAct opens the workspace directly for **7 days** from your choice. The welcome screen returns on the first launch after that. You can sign in from the bottom of the sidebar at any time. |
| Sign out from the sidebar | PopAct clears the login session for the current environment. You can keep editing the current project. The welcome screen returns on the next launch. |

## About the project

PopAct is a desktop prototype with local project management, file validation and a 3D preview. The Node.js runtime reads the project selected at startup. Electron writes new projects to the local project library. Both use the same file format.

### Architecture

![Layered architecture of the desktop prototype. The workbench calls the Electron main process through preload and IPC. The main process reads the startup project over local HTTP or lists and creates projects through the local library.](docs/architecture/desktop-en.svg)

The Electron main process owns the workspace and starts the runtime on a dynamically assigned loopback port. MCP uses a local session credential to access the same workspace. The UI receives scene changes through the preload bridge. [Runtime](src/runtime/server.ts) · [Desktop main process](src/desktop/main.ts) · [Project format](src/shared/project.ts)

Editing camera keyframes recomputes the affected frames for continuous motion in both playback and export. [Camera keyframe continuity design](docs/architecture/camera-keyframe-continuity.md)

## Project maintenance

### Package the production app

On a Mac with Xcode Command Line Tools and the project dependencies installed, one command produces the Windows x64 installer, macOS arm64 and x64 DMGs, and an update manifest for each platform.

| Target | Command |
| --- | --- |
| All three platforms | `npm run package` |
| Windows x64 (EXE) | `npm run package:win:x64` |
| macOS Apple silicon (arm64 DMG) | `npm run package:mac:arm64` |
| macOS Intel (x64 DMG) | `npm run package:mac:x64` |

Installers are written to `dist/release/` with filenames starting with `PopAct-`.

Local development and installers connect to the LuxReal production sites. The first sign-in defaults to the site for your region, and you can change it before signing in. PopAct remembers the last site you signed in to.

To allow additional model reference-image storage hosts in a private deployment, copy `src/shared/deployment-hosts.json` outside the repository, set `modelImageStorageHosts` to the exact lowercase DNS names, and point `STUDIO_ENDPOINTS_FILE` to that copy at build time. The resulting build includes those hostnames.

Development builds write to `dist/node/` and `dist/renderer/`. Packaging compiles in a separate temporary directory under `dist/package-builds/` and removes it after packaging.

All three installers share a single build and build ID. The `updates/` subdirectory contains the platform manifests and a copy of each installer under its full release version.

### Client updates

Open **Account settings → Version updates** to check for a newer build for your platform. PopAct downloads and verifies the installer, then offers **Restart and install**. Both requests allow anonymous access.

To enable update checks in installed clients, set `STUDIO_UPDATE_BASE_URL` to a publicly readable HTTPS directory on the download site or CDN before packaging. When running the single-platform commands separately for the same release, set the same `STUDIO_BUILD_ID` (`YYYYMMDD.HHmm`) for each. To publish, upload the versioned installers first, then the manifests.

### Development guide

For source changes and reviews, see the [repository coding conventions](.agents/skills/studio-code-style/SKILL.md).

| Area | Stack and entry points |
| --- | --- |
| Workbench UI | React, PlayCanvas, TypeScript and Rspack. [UI code](src/renderer/) |
| Desktop window and project library | Electron main process and preload. [Desktop code](src/desktop/) |
| Project loading and validation | Node.js, TypeScript and the Node test runner. [Runtime](src/runtime/) · [Tests](test/runtime.test.cjs) |

The development server uses `127.0.0.1:38123`. React components and CSS support hot reload. Restart `npm start` after changing the main process, preload, runtime or build configuration. When changing the project format, update the shared types, runtime validation and example JSON together.

- **Branches.** The main branch is `main`. For everyday work, we suggest using a short-lived branch from `main` and merging it back after verification.
- **Checks.** Run `npm test` for session expiry and restoration, runtime routing, authentication and project validation. Run `npm run build` to compile the desktop and runtime code, type-check the UI and bundle it.
- **Merge checks.** GitLab runs `verify` on merge requests and the default branch. It uses Node 22.18.0 to run `npm ci`, `npm test`, `npm run typecheck:renderer` and `npm run build:renderer`. Pinned transition samples run in every checkout. Enable **Pipelines must succeed** in the project's GitLab merge checks to block merges when verification fails.
- **Changelog.** Under `Dev → Release`, record development progress under a date heading (`YYYYMMDD`). Group related changes into short entries in Chinese. Describe what was completed and what any new feature currently supports. [Changelog in Chinese](CHANGELOG.md)

## License and third-party components

PopAct's original code uses the [MIT License](LICENSE). The copyright holder is manycore. [NOTICE](NOTICE) lists the versions and licenses of third-party code, fonts, icons, models and tools. Brand marks remain subject to their owners' permissions.

The desktop application's `app/` resources contain `LICENSE`, `NOTICE` and the build-output license texts. The adjacent `third-party/` directory contains offline notices for npm packages, native libraries and Electron. Publish the libvips, Electron FFmpeg and target-specific npm source ZIPs from `updates/<full version>/` alongside the installers before publishing the update manifests. Include the ZIPs on offline media. Installed copies list the attachment names, SHA-256 hashes and configured download URLs in `third-party/SOURCE-ACCESS.txt`. When creating an installer, the packaging script uses curl to download the source archives listed in `vendor/sharp-libvips/sources.json` and verifies their SHA-256 checksums. The FFmpeg sources, licenses and rebuild script are in `app/dist/node/desktop/ffmpeg/`. After updating dependencies, run `node scripts/notice-inventory.cjs` and review the separately imported assets and native libraries.

The UPMS Windows build uses the runner's WoSign UKey. Supply the platform's `wosigncodecmd.exe` at `resource/signtool-wosign/wosigncodecmd.exe` in the build checkout, or set `STUDIO_WOSIGN_TOOL` to its absolute path. Inject `STUDIO_WOSIGN_PIN` through the runner's protected credentials. The build verifies the Authenticode signature of the application, uninstaller and final NSIS installer and logs the signer's subject and thumbprint before generating the release manifest.

The UPMS macOS packaging entry stages the two DMGs and their source ZIPs in `release/`. Use `sourceAttachments` in `release/manifest.json` to publish the ZIPs with both DMGs. For a configured update host, upload the ZIPs under `sourceVersion/` at the update base URL so the installed source notices reach the matching files.

Packaging verifies the source attachments in the final version directory before writing update manifests. To repeat this read-only check, run the following from the repository root with the actual version directory. New notices record file counts and SHA-256 digests separately for the PopAct `src/` tree and each source ZIP under the full build version. The command checks all three platforms by default. Append `--source src` to compare the local source tree as well. For a single-platform build, append `--target win-x64`, `--target mac-arm64` or `--target mac-x64`. The verifier extracts the Windows installer, uninstaller and application payload, and mounts both DMGs read-only on macOS. It enumerates shipped libvips libraries, checks architectures, component versions and notices, and hashes each source, patch and build recipe inside the source ZIP. Keep the installers and ZIPs together for offline verification, or set `--output` to the directory containing the installers.

```sh
npm run verify:release -- "dist/release/updates/<full-version>"
```

See the [contribution guidelines](CONTRIBUTING.md) when adding code, dependencies or assets. Use the [security reporting instructions](SECURITY.md) for sensitive issues.

### Local features, cloud services and data

| Operation | Data and billing |
| --- | --- |
| Edit, preview or export a local video | The desktop app processes project files, viewport previews and FFmpeg encoding on your device. Local modeling requires no cloud credentials. |
| LuxReal sign-in and official G1 model generation | PopAct retrieves your account and credits from the selected regional site. To quote a model, PopAct sends a prompt or an ordered list of reference image URLs. PopAct uploads local images to OUS and forwards existing public image links to OneAPI. Submission sends the quote and request identifiers. The service settles credits for submitted jobs and PopAct downloads the result. |
| Custom 3D generation API | PopAct stores the API key encrypted locally and sends it to the configured provider or gateway for authentication. Depending on the task, the provider receives prompts, reference images or image links, and generation parameters. The provider bills the account associated with the key. |
| Built-in and imported skills | PopAct reads skill documents and supporting files locally and stores enabled states on the device. |

Use the selected LuxReal region for account sign-in and official credits. Developers using the separate Aholo Lux3D API can find regional keys, pricing and documentation below. Each region’s API keys apply to its own endpoint.

| Service | China | International |
| --- | --- | --- |
| LuxReal account and official services | [China site](https://www.luxreal.com) | [International site](https://www.luxreal.ai) |
| Aholo Lux3D developer resources | [Website](https://lux3d.aholo3d.cn) · [API keys](https://labs.aholo3d.cn/api-keys?from=lux3d) · [Pricing](https://lux3d.aholo3d.cn/lux3d/home?view=pricing&lang=zh_CN) · [API reference](https://labs.aholo3d.cn/api-docs/api-reference) | [Website](https://lux3d.aholo.ai) · [API keys](https://labs.aholo.ai/api-keys?from=lux3d) · [Pricing](https://lux3d.aholo.ai/lux3d/home?view=pricing&lang=en_US) · [API reference](https://labs.aholo.ai/api-docs/en/api-reference) |

The open-source project includes the client integrations. Providers and rights holders set the terms for accounts, credits, hosted services and input or output assets.
