# PopAct onboarding guide for agents

Verify the PopAct MCP connection in the current chat, make an editable shot from the example the user selects, and deliver an MP4.

## 1. Verify the connection

Call PopAct MCP's `list_projects` in the current chat. Any successful response verifies the connection, including an empty list. If the tool is missing or the call fails, tell the user which step failed and resume once the connection works. Also verify that you can read the GitHub repository hosting this guide. Use an authorized GitHub client for a private repository.

## 2. Confirm the user's choice of example

Once the connection works, show the user the three options and ask once, “Would you like to start with example 1, 2 or 3?” If they already picked one, start making it.

| Example | Model | Text input | Image input |
| --- | --- | --- | --- |
| 1 · Retro radio camping ad | [Editable radio project](./retro-radio/retro-radio.o3studio) | Make an ad for this radio. Start with a clay preview, then render the final video. Give it the relaxed feel of camping on a grassy field. | [Radio product reference](./retro-radio/product-reference.png) |
| 2 · Game controller racing ad | [Editable controller project](./game-controller/game-controller.o3studio) | Follow the five shots below to turn the controller into a giant game map. In the opening shot, the audience should have no idea they are looking at a controller. | [Controller product reference](../assets/popact-gamepad-ref.png) |
| 3 · Studio camera product shot | [Camera GLB model](./studio-camera/studio-camera.glb) | Place the camera on a dark gray studio surface. Shape the body with soft side light and a rim light. Use the reference lighting and composition to make an editable five-second, 16:9 move from a wide three-quarter view toward the lens glass. | [Studio lighting and framing reference](./studio-camera/studio-lighting.png) |

See the [asset and component notices](../../NOTICE) for the example models, editable source files and reference images.

### Racing storyboard for example 2

1. **Future racetrack** — Follow close behind a silver-white race car as it speeds down a white track. Blue guardrails glow on either side. A huge circular structure stands in the distance.
2. **Mysterious structure** — As the car drifts around the circular track, raise the camera to reveal the blue trim ring at the base of a thumbstick. The stick tilts and launches the car off the ring.
3. **Button jump** — The car races onto a giant white platform marked A. The button sinks, springs back and throws the car into the air. The camera rises with it.
4. **Exploded view** — Just before the car lands, the ABXY buttons lift off, the D-pad detaches, the shell halves separate and the internal parts spread out in order. The car leaps between the suspended parts.
5. **Scale reveal** — Pull back as the parts reassemble to reveal the whole controller. The car drifts once around the shell, turns into a streak of blue light and disappears into the thumbstick ring.

### Example videos

| Example | Clay preview | AI-rendered video |
| --- | --- | --- |
| 1 · Retro radio camping ad | [Watch preview](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/16/OY62LANSGTT5GLUFX73WM7Q8.mp4) | [Watch final video](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/16/OY62NB5SGTT5GLUFX73WM6I8.mp4) |
| 2 · Game controller racing ad | [Watch preview](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/15/OY7P4MVSGTT5GLUFX73WMWA8.mp4) | [Watch final video](https://qhvideopkg-cos.kujiale.com/templateVideoMaterial/2026/12/15/OY7P43FSGTT5GLUFX73WMWI8.mp4) |

The controller example also includes the [original Blender file, PopAct-Ice.blend](./game-controller/PopAct-Ice.blend).

## 3. Make the shot and deliver the video

1. Once the user selects an example, follow its text and image directions, apply any directions included with the reply, and use the default export settings to finish the video.
2. Download the selected model and reference image from the GitHub version of this guide, open the image, and combine the example's text input with the user's directions. An authorized GitHub CLI can fetch raw files with `gh api -H 'Accept: application/vnd.github.raw+json' 'repos/manycore-research/PopAct/contents/<repository-path>?ref=<guide-ref>'`. Resolve relative links from the guide's directory.
3. For an `.o3studio` package, use `import_project_file` to open the download as a new project. For a `.glb`, use `create_project` to start a 16:9 project with generation active, import the model with `import_local_model` and place it with `update_scene.addAssetInstances`. Both import tools take the absolute path to the downloaded file. Verify the active project with `get_active_scene`, then apply the text and image directions to the editable scene and shots.
4. Check key frames in the export range. Read the saved project ID and revision and use `export_timeline` to export the full timeline as a 720p MP4 by default. Poll `get_video_export` until the file is ready, then share it with the user and name the editable project in PopAct. If you started a generation session, close it with `set_scene_generation` to return the editor to the user, including on failure. Ask the user to step in only when a real blocker, such as a connection, access or export error, requires their help. Tell them which step failed.
