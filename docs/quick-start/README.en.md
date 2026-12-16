# PopAct quick start

Use the retro radio project included with PopAct Desktop to edit a shot and export your first MP4. The exercise runs locally with no sign-in or 3D assets of your own.

## 1. Open the sample and connect an agent

Launch PopAct. On Home, find Claude Code, Codex, or WorkBuddy and click its open button. For another client, select **Connect any agent** and copy the connection prompt.

Open **Retro Radio – Into the Woods** from the project list. In the workspace, choose **Duplicate project** from the project menu. PopAct opens the copy for editing.

## 2. Edit the final shot

Send this prompt to the agent you just connected. You can also copy it from **Quick start** on PopAct Home.

```text
Call list_projects in PopAct MCP to verify the connection in this chat, then use get_active_scene to confirm that I opened a copy of Retro Radio – Into the Woods. Reframe the end of the final shot as a tighter close-up of the radio dial and preserve the other shots. Check the transition in the final shot and tell me where to start previewing on the timeline. If you cannot connect or I have yet to open the copy, tell me where I am stuck.
```

## 3. Preview and export

Play from the timestamp the agent gives you and check that the camera moves smoothly in toward the dial. To refine the shot, expand the camera track and adjust its framing keys or ask the agent to keep editing in the same chat. When ready, select **Export video**, choose the range and **MP4**, then save the exported file from the project gallery.

## Check the connection in the agent chat

- Call `list_projects` from the current chat. A successful empty list confirms the MCP connection. If the tool is missing, open the client from PopAct Home to complete setup, follow the client's instructions to reload the session, and call the tool again.
- If the call fails, check that PopAct is running and use the returned error to guide recovery. If you need a new chat, provide a copyable prompt with the original request, asset references, project name, and steps already completed.
- Once connected, use `get_active_scene` to identify the current project. If no project is open, ask the user to open the intended one. Continue from any creative brief the user already supplied.

## More things to try

- **15-second cosmetics commercial** · Help me plan a 15-second cosmetics commercial. Start with a storyboard and a plan for the 3D scenes.
- **Wireless headphone showcase** · Create a 3D product showcase for wireless headphones with an orbiting camera, materials, and lighting.
- **Futuristic city street** · Build a futuristic city street and set up a sequence of editable shots.
- **Editable 3D character showcase** · Plan an editable 3D showcase based on my character design. If I have yet to share it, ask for a description or reference image.
