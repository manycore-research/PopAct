---
name: studio-production-routing
description: Choose a production workflow for a new PopAct scene or a delivery that changes how an existing project is made. Select the project type, combine scene and delivery capabilities, and load specialist skills when needed.
---

# PopAct Production Routing

## Choose the workflow

Start with the requested deliverables, source project, required effects, and what the user needs to edit after delivery. Honor explicit format and technology requirements. For a PopAct project edit, use `get_active_scene` to identify the project type and current content. Use the existing project for scoped edits such as adjusting a light, editing an object, or revising a shot.

| Requirement | Workflow |
| --- | --- |
| Editable 3D scene, still, or video that PopAct's built-in tools can produce | Use PopAct's native workflow for modeling, lighting, animation, and rendering. Its built-in renderer is PlayCanvas. |
| HTML delivery, browser interaction, or a required effect that needs page-authored drawing, procedural visuals, or custom shading | Use the Web scene workflow. Choose the renderer based on the effect and editing requirements. Bind the objects, actions, and camera controls the user needs in PopAct. |
| A specified Blender source project or an editable `.blend` deliverable | Use the Blender workflow for modeling and saving the project. Follow the specialist instructions for previews and exports. |
| Gray previsualization, a control video for AI restyling, or a restyled final video | Plan the motion, timing, and composition first. Produce an editable previs and export the control video when required. Use the requested references for appearance and deliver the previs, prompt, or restyled video the user asked for. |

The project workflow determines how the scene is authored and rendered. Use camera and lighting skills for the chosen workflow. A Web scene can use PlayCanvas when the page implementation calls for it.

## Combine capabilities

- Build the editable scene from any suitable mix of native geometry, library assets, and generated models. For example, place an imported GLB into a native scene for lighting and camera work.
- In a Web scene, combine imported 3D assets with page-authored effects and PopAct controls. Use `studio` camera mode when the user needs to edit the full camera path in PopAct. Use `offset` for corrections over a page camera, or `page` when the page owns the camera without PopAct controls.
- A native scene can produce a gray control video for AI restyling. Deliver the editable scene alongside the restyled video when both are requested.
- Reuse the same scene for project, still, and video delivery when supported. Before adding a portable Web or geometry export, check whether the target format preserves the required controls and effects.

## Read specialist skills at the relevant stage

Use `list_skills` to discover enabled skills and `get_skill` to read each relevant skill.

- Read `product-video-orchestration` before planning shots for a product presentation video. Use it to choose direct 3D output or a previs and restyling workflow, and to plan the storyboard and pacing.
- Read `studio-scene-build` before modeling, scene assembly, materials, or lighting in a native PopAct or Blender project. Apply its native geometry instructions to native components.
- Read `studio-web-scene` when HTML delivery, a page effect, or Web scene authoring is required. Read it before choosing the page implementation and defining object, action, and camera bindings.
- Read `studio-camera-motion` after layout and before writing the camera sequence, or before revising existing camera motion. Set the delivery aspect before framing. For Web projects, check which camera controls the scene exposes before authoring motion.
