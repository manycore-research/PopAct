# Make your first shot in PopAct

Send this GitHub guide to your PopAct-connected agent, then reply with an example number. The agent will make the shot and deliver an MP4. The models, prompts and reference images can be updated on GitHub between desktop releases.

## 1. Connect your agent

Launch PopAct and open Claude Code, Codex or WorkBuddy from Home. For another client, select **Connect any agent** and follow the setup instructions.

The agent calls PopAct MCP's `list_projects` in the current chat. Any successful response verifies the connection, including an empty list. If the tool is missing or the call fails, tell the user which step failed and resume once the connection works. Also verify that you can read the GitHub repository hosting this guide. Use an authorized GitHub client for a private repository.

## 2. Pick an example to try

Once the connection works, show the user the three options and ask once, “Would you like to start with example 1, 2 or 3?” If they already picked one, start making it.

| Example | Model | Text input | Image input |
| --- | --- | --- | --- |
| 1 · Retro radio close-up | [Editable radio project](./retro-radio/retro-radio.o3studio) | Push in slowly toward the tuning dial in the final shot. Use the reference framing to make the dial the focus. Hold the close-up for the final second and preserve the other shots and cut times. | [Tuning dial framing reference](./retro-radio/dial-framing.png) |
| 2 · Game controller showcase | [Editable controller project](./game-controller/game-controller.o3studio) | Use a front three-quarter angle like the reference so both the sticks and buttons read clearly. Adjust the shot that shows the assembled controller and preserve the exploded animation and cut times. | [Controller product reference](../assets/popact-gamepad-ref.png) |
| 3 · Studio camera product shot | [Camera GLB model](./studio-camera/studio-camera.glb) | Place the camera on a dark gray studio surface. Shape the body with soft side light and a rim light. Use the reference lighting and composition to make an editable five-second, 16:9 move from a wide three-quarter view toward the lens glass. | [Studio lighting and framing reference](./studio-camera/studio-lighting.png) |

## 3. Ask your agent to make the shot

1. The user can reply with just a number, such as “1.” That choice starts the full workflow. The agent follows the chosen example's text and image directions, applies any directions included with the reply, and uses the default export settings to finish the video.
2. The agent downloads the selected model and reference image from the GitHub version of this guide, opens the image, and combines the example's text input with the user's directions. An authorized GitHub CLI can fetch raw files with `gh api -H 'Accept: application/vnd.github.raw+json' 'repos/manycore-research/PopAct/contents/<repository-path>?ref=<guide-ref>'`. Resolve relative links from the guide's directory.
3. For an `.o3studio` package, use `import_project_file` to open the download as a new project. For a `.glb`, use `create_project` to start a 16:9 project with generation active, import the model with `import_local_model` and place it with `update_scene.addAssetInstances`. Both import tools take the absolute path to the downloaded file. Verify the active project with `get_active_scene`, then apply the text and image directions to the editable scene and shots.
4. Check key frames in the export range. Read the saved project ID and revision and use `export_timeline` to export the full timeline as a 720p MP4 by default. Poll `get_video_export` until the file is ready, then share it with the user and name the editable project in PopAct. If you started a generation session, close it with `set_scene_generation` to return the editor to the user, including on failure. Ask the user to step in only when a real blocker, such as a connection, access or export error, requires their help. Tell them which step failed.
