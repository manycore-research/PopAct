---
name: studio-web-scene
description: Create or edit time-controlled HTML, Canvas, WebGL, Three.js, shader and procedural scenes with editable PopAct bindings.
---

# Web scenes

## Selectable object hierarchy

For a new scene with an identifiable setting, plan the areas a person would use to find objects before adding geometry. Use a room, courtyard or identifiable outdoor zone. Give each area a stable ID and a short display name. Reuse these IDs across batches and give every located root its areaId. Children inherit their root's area through parentId. Keep moving objects in their authored home area during playback. An area adds one navigation level above the object hierarchy and has no geometry or transform. Use object names that read naturally within the area. Materials, object types, camera-relative depth and generation batches do not define places. A single furnished room can be one area. An isolated asset can use the object hierarchy alone. Preserve an existing ungrouped scene unless the user asks to organize it.

Declare `areas: [{id,name}]` in the popact-web manifest, and put areaId on the root bindings (including canvas bindings). For addWebObjects, reference the same area IDs. Read back webScene.areas and the registered bindings; check every located root is assigned and each selectable instance still has its own ID.

Give each independently selectable, movable or hideable instance its own stable objectId, meaningful name and pivot. Keep fixed details such as a lantern frame and shade in one model. Use parts for internal articulation. Set parentId only for genuine whole–part ownership. A palace owns its entrance and two separately named lanterns. A fish swimming past the entrance is a separate root. Proximity, material, generation batch and asset reuse do not establish ownership.

Prefer one or two levels, with a maximum of three for newly authored objects (roots count as level one). Eliminate classification-only containers and merge fixed detail before adding a level. Preserve distinct instances. Store frontDirection as a nonzero local Y-up vector pointing out of the main entrance, face or display surface, calibrated against the actual geometry. Omit it for a subject without a meaningful front.

Apply the same rules to Web bindings. Declare parents before children in the manifest. Give spatial bindings a local frontDirection when appropriate. Preserve existing binding IDs and existing declarations across source edits. Read back the scene to check the parent links and depth.

## Continue an existing project

Read `get_active_scene` first for the current Web bindings, timeline and revision. Use `inspect_web_object` to find the properties, actions and track of a referenced object. For a scoped edit, start from the saved values and send only the requested changes through `update_scene`.

- For an existing XYZ object transform, use `changes` with its `objectId`. Preserve the other coordinates in each XYZ vector. For example, given `[1, 0, -3]`, setting Y to 2 sends `[1, 2, -3]`.
- For visible state or a registered property, use `webChanges`. Changing paint sends the paint property ID and value on that object. Its position and timeline continue to use their saved values.
- For a saved shot, use `shotChanges` with its ID and the affected fields. For an object track, action clip or camera list edit, merge the requested change into the latest timeline and submit `update_scene.cinematography` with the existing cameras, shots and object tracks. When submitting a full timeline and a transform together, author the affected motion keys at the intended position. Verify camera changes at the edited key, on both sides of the edit and at the retained keys.

Use `get_web_source` at the saved revision for changes to page geometry, shaders, procedural behavior or SDK bindings. Edit the returned HTML or dependencies and submit the HTML path with `update_web_source` for the same project. Keep existing IDs, parent relationships and referenced actions and properties. The source update preserves saved overrides and timeline. If a request also edits saved values or tracks, reread the scene after the source update and submit those changes through `update_scene`.

Use the revision from the scene read as `expectedRevision` and a unique `requestId` for each write. On `revision_conflict`, compare each intended field with its original and latest values. Reapply independent edits to the latest state and skip fields already at the intended value. If both writers changed the same field to different values, resolve the conflict with the user before submitting that field. Fetch a fresh source copy as well when editing HTML. Read back the intended fields and sample affected playback times with `preview_timeline` or `export_viewport`.

## Add independent SVG, HTML and Canvas objects

On an existing Web project, pass `addWebObjects` to `update_scene` with the current revision and a request ID. For example:

```json
{"addWebObjects":[{"objectId":"label","name":"Label","position":[0,0,0],"content":{"type":"svg","width":200,"height":80,"source":"<svg viewBox='0 0 200 80'><circle cx='100' cy='40' r='36' fill='gold'/></svg>"}}]}
```

Use SVG or HTML markup for `svg` and `html`. For `canvas`, supply a JavaScript drawing function body such as `ctx.fillRect(timeMs / 100, 0, 10, 10)`. The SDK clears the 2D context and calls it with `ctx`, absolute `timeMs` and `frame` on each visible frame.

Dimensions are authored pixels, at 100 pixels per scene metre. Position the centre using the usual Y-up object pose. These surfaces are composited over the page in addition order. Studio cameras control their projection. With a page or offset camera they use a fixed front view. The original page keeps its existing camera and picking callbacks.

Move an added object with `changes`, animate it with ordinary object keys, replace its entire `content` via `webChanges`, or delete it with `removeObjects`. Added objects and edits persist independently of the page source. Preview-only HTML projects display a static sample in the exported player.

## Author the page and its bindings

Use the user's visual and editing requirements to make five independent choices. Prefer a built-in option when it achieves the intended effect.

- Reuse library assets or request AI generation through the existing quote and generation workflow. Use procedural geometry for custom shapes. Export a downloaded GLB with export_local_model, copy it beside the HTML, declare its relative path in resources and use that path as assetId. After binding the source, record a generated placement with a separate update_scene.addAssetInstances edit. Supply generationTaskId, localAssetId, instances with their names and poses, and the matching webObjectIds in instance order. The runtime verifies the embedded bytes against the downloaded model before recording the receipt.
- Bind one object per selectable instance. Bind movable parts separately with parentId. Use stable IDs, including across source edits. Three nodes use the supplied adapter. Logical objects implement pick and bounds.
- Animate spatial objects with cinematography.objects keys and canvas objects with cinematography.canvas.objects keys. Use actions for local motion and shader deformation. Bind independent channels for simultaneous actions.
- Set camera to studio for editable framing. Spatial cameras can use follow and lookAt. Use offset to expose only corrections over a page-computed path, or page when no controls are available.
- Use standard materials where possible. Expose shader parameters through properties. List custom effects in effects for export checks.

For a scene build, create a blank project with generating true or begin generation on the existing Web project. Author a self-contained local HTML document. Bundle JS modules and CSS, avoid network dependencies and do not import PopAct libraries. The host injects window.PopAct.

Include a script with id="popact-web" type="application/json" containing version 1, width, height, durationMs, mode (seekable or sequential), camera, objects, effects, resources and optional cinematography. Use Y-up metres, XYZ degrees and milliseconds. For example, a minimal object has objectId and name. Optional fields include position, rotation, scale, size, visible, transform, parentId, assetId, properties and actions. Properties contain id, name, type (number, integer, boolean, color or text), value and optional numeric min and max. Actions contain id, name, durationMs and optional channel. Set the same webChannel on its clips.

Declare `cameraSpace: "2d"` for planar framing. Declare `"3d"` for a spatial camera. Older declarations keep their original behavior. Decide from the authored projection, independently of the rendering technology and each object's animation. A planar WebGL composition can retain XYZ tracks that the page uses for depth sorting and apparent size. Never extract spatial cameras or shots for a planar scene.

For Studio-controlled planar framing use a single `cinematography.canvas.camera` array of `{timeMs,center:[x,y],zoom}` keys, leaving `cameras` and `shots` empty. Center is in authored viewport pixels from the top left, zoom 1 shows the authored scale. In offset mode the centered 1× view is the neutral correction. By default the SDK pans and scales the whole page, including its pick and bounds mapping. To draw the projection yourself, register `PopAct.bindCanvasCamera((view,frame)=>...)` and return pick and bounds in final normalized viewport coordinates. Page-controlled framing takes no Studio camera keys.

To bind a screen-space element, supply `canvas:{position:[x,y],size:[width,height],rotation:0,scale:[1,1],layer:0}` on its object instead of XYZ fields. Position is the object's center in authored viewport pixels (+X right, +Y down), rotation is clockwise degrees, higher layers draw in front. Apply this pose in bindObject or renderAt. Record `cinematography.canvas.objects:[{id,keys:[{timeMs,position,rotation,scale}]}]`. Keys interpolate linearly and hold at the ends. Use `webChanges:[{objectId,canvas:{position:[x,y]}}]` for base-pose edits. Merge canvas tracks into the existing timeline when editing keys. Preserve legacy XYZ objects as declared. In default planar framing the editor can pick a declared canvas rectangle and place transform handles from its size and pose. Supply pick and bounds for custom camera projections or a different hit shape.

Use the optional `renderers` list to declare the rendering technologies used in the scene, with the main one first. For example, `["Three.js", "SVG"]` describes a Three.js scene with an SVG overlay. Supported values are Three.js, Babylon.js, PixiJS, PlayCanvas, WebGPU, WebGL, Canvas 2D, SVG and HTML. Include WebGL or WebGPU if the page uses it directly for rendering alongside an engine. An existing `renderer` value takes first position. When the list is omitted, PopAct infers additional technologies from the source.

Call PopAct.resource(relativePath) for declared offline dependencies. Use PopAct.three(THREE,camera) to get bind(id,node), or PopAct.bindObject(id,(object,frame)=>{}) for custom updates. Bind actions with PopAct.bindAction(objectId,actionId,callback). The callback receives localMs and progress or null to reset. Use PopAct.bindCamera((view,frame)=>{}) for custom paths or offset corrections. In offset mode interpret target, yaw and pitch as deltas. A studio view uses target, distance, yaw, pitch and vertical fov. Ensure the bindings actually affect the scene.

Call PopAct.register once with renderAt(timeMs,frame) and optional ready, target, pick, bounds and dispose. Return promises for loading and drawing. Read frame.objects, frame.actions and frame.view. Use a fixed seed and absolute time. PopAct.gsap(timeline) and PopAct.mixer(mixer) return millisecond seek functions. Sequential mode requires reset() and step(timeMs,deltaMs) at 60 Hz. Do not advance a second clock. Return object IDs from pick(x,y), normalized edges [left,top,right,bottom] from bounds(id), and dynamic world coordinates from target(id,frame).

Spatial Studio editors can use an adapter’s optional `guideDepth()` after a frame is drawn. Return `{width,height,samples}` for the full uncropped view, up to 2048 pixels on each axis. Store `1 / cameraAxisDepthInMetres` in a row-major Float32Array starting at the top left, with zero for empty pixels. Existing adapters with `pick` and `bounds` provide visible silhouettes and approximate depth from the registered object dimensions.

For trails or actions that depend on another object's motion, register `poseHistory: true`. Inside `renderAt` or sequential `step`, call `PopAct.samplePose(objectId, timeMs)` for an independent copy of the saved pose at a non-negative time. Spatial objects return position, rotation and scale in the same coordinates as the frame. Canvas objects return `{canvas}` in authored pixels. Unknown IDs return undefined. Sample trail points along the edited track. For a brush, gate or lever, derive contact from the sampled positions and the scene's contact distance, including when seeking directly to the middle of an action. Check two successive retimings and a backward seek. Independently keyed actions require an explicit edit to synchronize them.

To let PopAct reduce GPU work in small previews, optionally implement `resizePreview(width, height)` on the adapter. Resize the drawing buffer and any size-dependent render targets to these pixel dimensions. Keep the authored CSS dimensions, camera framing and normalized picking coordinates. PopAct uses the authored resolution for the editor and capture.

Check import_html_scene with dryRun true before binding newly authored HTML. Use update_web_source on the project and read back get_active_scene, inspect_web_object and validate_web_scene. Verify key times with preview_timeline and export_viewport. Use validate_web_scene with format to check delivery. Use export_project_file for an editable project, export_web_player for HTML or ZIP, and export_scene_glb or export_blender_project for compatible geometry. On needs_confirmation explain the lost visual effects and controls, then retry the identical request with acceptReport only after acceptance. An unsupported format requires another choice. Structure checks do not certify visual fidelity. End the generation session on completion or failure. Use import_html_scene without dryRun only for an explicit import into a new project.
