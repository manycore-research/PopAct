---
name: product-video-orchestration
description: Plan editable product-only videos for native 3D rendering or for grayscale clay previsualization and AI video restyling. Use the customer's images, renders from their model, or a text description to guide restyling. Design the storyboard, camera movement, and animation around the product's selling points.
---

# Product Video Orchestration

For Web-based delivery or custom effects, read `studio-web-scene` and use its bindings for the product, actions and camera. Preserve the shot plan and delivery aspect.

Export PopAct stills with `export_viewport` and videos with `export_timeline`. Label a delivered .blend storyboard link “Editable storyboard project (.blend).” Name Blender when the user asks about the software or needs installation, path selection, or compatibility help.

In PopAct, use `list_skills` and `get_skill` to read `studio-scene-build`. Read `studio-camera-motion` when moving from layout to camera authoring. Set the project's delivery aspect before framing. Read the actual object IDs and timeline with `get_active_scene`, then merge and save cameras, shots, and animation through `update_scene.cinematography`. Check the output with `preview_timeline`, `export_viewport`, and `export_timeline`. Use `export_project_file` to deliver the editable PopAct project.

## Saved annotations

For saved PopAct annotations, follow `studio-annotation-review` via `get_skill` unless already following it. If unavailable, stop before editing and ask the user to enable it.

## Choose a production route before building

Start with the requested deliverables and available assets. For a simple brief, choose an idea around the selling point and proceed with scene and camera planning. Default to 15 seconds. Ask only when a missing asset or conflicting requirement affects delivery. Choose the production environment independently from the production route.

- **Route A · Native 3D rendering.** Follow the full workflow below when the user requests native output, a reproducible project, or a standard product ad with no specified restyling. Produce the materials, lighting, and final video in 3D.
- **Route B · 3D previs and AI restyling.** Use the next section for a clay previs, restyling input video, or restyling prompt. Deliver the requested combination of previs, reference material, and prompts.
- Both routes share the same approach to selling points, pacing, camera placement, and storyboarding. In Route B, product and set colors, real materials, and art-directed lighting inform the appearance references and restyling target. The control video follows the grayscale previs requirements. Apply final material and lighting checks to Route A and to a finished restyled video.

## Route B previs and restyling

**Use neutral grays at distinct lightness levels throughout the scene.** The control video provides structure and motion. Images or text establish final appearance. Apply the grayscale treatment to models that already have complete materials as well.

### Choose an appearance reference for each object

Use the inputs the user actually supplied. A shot may combine originals, model renders, and text descriptions.

| User input | Appearance reference and preparation |
|---|---|
| Product images or drawings | Use the original image and preserve its colors, markings, and details. Drawings constrain the visible shape and annotations. A supplied image alone does not authorize paid modeling. |
| 3D model or existing project | Check materials, textures, and markings. **Render and save product reference images with the original materials before applying the clay override.** Capture the full shape and recognizable surfaces, then any details, disassembly, or internals needed for a shot. Open the renders to verify them. For a model without materials, use the renders for structure and describe colors and finishes in text. |
| Text or object name only | Storyboard from the text and build clay geometry as needed. The restyling prompt can describe the entire appearance, including silhouette, proportions, parts, colors, and finishes. ImageGen and supplementary images are optional. For a prompt-only request, write the prompt directly. |
| Existing previs video | Keep its duration, cuts, and motion. Reuse a suitable grayscale video. If a color previs needs the clay treatment, prefer a new render from a copy of the source project. If only the video is available, export a grayscale copy, check that adjacent parts remain distinct, and identify any residual shading or texture. For a prompt-only request, analyze the existing video. |

When both an image and model exist, use the image for visible appearance and render the model for additional angles and structure. The user's stated appearance preference takes precedence. Clay previs modeled from an image or text needs no separate appearance render. Report unreadable files or failed renders and continue with available material.

### Produce and check the grayscale control video

1. **Protect the source.** Create a separate project or copy. Reuse geometry, rigging, pivots, cameras, and cuts. Apply the material override only in the previs copy. Include the full-scene grayscale requirement in the layout and camera handoffs.
2. **Build to the shot.** Retain geometry needed for the presentation, support, contact, occlusion, movement paths, or spatial cues. Keep the supporting surface for a tabletop product. A floating product can leave unrelated props to the restyling stage. Preserve the requested layout and physical relationships.
3. **Separate objects with gray values.** Use matte neutral gray and neutral lighting for the product, internal parts, accessories, props, set, background, and effects guides. Apply the same treatment to new, imported, generated, and reused assets. Remove colored textures, lights, color casts, and decorative reflections. Separate neighboring parts by lightness and keep each object's gray consistent across shots. Retain the position and necessary letterforms of labels and screens. Show functional changes through lightness, shape, or motion at their actual trigger time.
4. **Check the export.** Export at the delivery aspect and frame rate. Check that it decodes and that the duration and cuts match. Inspect each shot's start, middle, end, both sides of cuts, and key actions. Verify neutral grayscale throughout, legible silhouettes and part boundaries, contact, occlusion, and action order. If objects merge, adjust gray values, lighting, or framing. Supply excerpts as requested and report missing actions or failed checks.

### Write and deliver the restyling prompt

1. In delivery order, specify what the video and each reference image control. Use the video for geometry, camera movement, action, timing, and occlusion. Use each image for the matching object's appearance. Describe objects with no image in text. State that grayscale distinguishes structure and **every visible surface, the environment, and the lighting should be fully restyled from the first frame**.
2. Write each shot against the actual timing, including opening and closing frames, action, lighting, and holds. Specify structures and markings that need to persist, and guard against added parts, drifting text, and blends across cuts. For free-form effects such as light trails, use gray guides for endpoints, path, timing, and occlusion. Leave their final shape, detail, and lighting to restyling. For segmented inputs, convert timing to each segment's local time and follow the requested reference format and duration.
3. Deliver the requested playable grayscale previs, appearance references with their intended uses, and ready-to-use prompts. Skip image references for text-only appearance descriptions. State which prompts have been tested.

## Route A visual inputs and reference preparation

Before storyboarding or building, verify at least one relevant, readable or importable visual asset. Examples include product previs, a reference image, a drawing with usable views, a GLB, or a Blender project identified by the user. Prioritize usable user-supplied material. Keep the creative constraints and delivery specifications from the written brief.

- **Text-only reference preparation.** If the user provides only text and identifies no existing asset, use ImageGen to create a product reference image from the specified subject, silhouette, materials, markings, and setting. Save it in the project directory, confirm it opens, and use it alongside the user's original brief. Track reference preparation time separately in formal evaluations.
- **Missing inputs.** If all specified assets are unreadable or image preparation produces no usable reference, stop at reference preparation and identify what is needed. Once available, record each asset path and purpose in the storyboard. The original constraints for dimensions, function, and markings still apply.

## Draft a storyboard from the product

Follow the user's concept, duration, and delivery requirements. A simple brief with assets defaults to a 15-second product-only video. Use the available material and the [card index](references/hard-tech/index.md) to prepare one storyboard for layout and camera authoring. Route B can start with text only. Historical spots are sources for the knowledge base.

1. **Pick a creative direction.** Pair a visible product feature with a style that makes it stand out. In one sentence, describe the style, the shot the viewer should remember, and the feature it conveys. Make sure the source material supports the shot and the feature belongs to this product. If the user specifies a style, find the strongest feature within it. If they specify a selling point, choose a style that shows it clearly. Default to one direction and make the memorable image distinct if alternatives are needed.
2. **Make the storyboard shootable.** Begin with the memorable image and use the chosen style and the main card's shooting guidance to decide when and how to reveal it. Plan how the previous shot leads in and the next shot picks up. Change the framing or reveal order, or combine shots, when an action cannot read with the available geometry or angle. Check lighting changes, camera continuity, model animation, pacing, color hierarchy, and shot-to-shot relationships. State product color, base color, accent, and basic lighting once. Give each shot one row covering opening and closing states, camera motion and the viewer's attention, lighting and color, and where to accelerate or hold. At a cut, record why it happens there, the visual cue the next shot carries over, and what the viewer learns. A long take can transition by changing framing or attention. State which change each hold supports. Read adjacent shots together for emphasis and pace. Add actual frame numbers once animation is in place. Read each card once and open detailed notes for specific issues. Alternative directions can share the project.

## Pacing and motion in a finished product video

Apply these defaults alongside the user's pacing and camera requirements.

1. **Show the selling point through change.** Identify the position, difference, or state the viewer must understand, then decide how a part, the full product, or the camera moves. Use actual travel or functional feedback for known moving parts. A rigid product can turn, tilt, or move relative to an accessory to reveal a specific face. An action may carry across cuts. Hold on the result for text, material, or a closing product image and specify what must read. When light or camera movement reveals a finish, the product can stay still. Where a real part moves, let its movement carry the reveal.
2. **Create a clear change in pace.** Mark where visual information changes fastest and give it a slower or stable counterpart. Vary part speed, camera travel, framing, or lighting timing. Move quickly through unimportant travel and allow time to recognize the trigger and final position.
3. **Give the result time to read.** Following contact, reveal, or a lighting effect, hold a view that shows the key feature and completed state. Set the hold to suit the complexity of the selling point.

Mark the main event, changes of speed or framing, and the hold in the existing storyboard. See the [rhythm card](references/hard-tech/cards/rhythm.md) if the beats feel too similar.

## Turn the storyboard into an editable project

Tell the scene builder which shape or surface feature must read at the closest framing and what source assets can be reused. Follow the Scene Build Draft's geometry and surface guidance. Assign motion to a root, pivot, or local axis. Place camera, bright reflection, and dark reflection for the reveal frame. Consult [product and set color palettes](references/hard-tech/cards/product-palette.md) for similar colors, palette choices, or tinted reflections. For a confirmed evaluation, use the status and specifications supplied by the host.

Use the main action to time the camera arrival, lighting emphasis, and color changes. In Route B, place the timing of colored lights and material effects in the restyling prompt. Keep the necessary grayscale state changes in the previs. Keep lighting fixed if the moving product already reveals its material through reflections. Hold product and camera steady if light drives the reveal. See [detailed guidance](references/hard-tech/details.md) for moving highlights, colored light, pulses, and transitions.

In the same storyboard, record the trigger, actual frame, camera arrival, and when the highlight or supporting effect peaks and settles. Verify the selling point is visible at the actual event frame, then author animation, camera movement, and lighting on the same project timeline. If the event moves, recompute dependent keyframes and check fixed cuts and adjacent shots. Read [production handoff](references/hard-tech/production-handoff.md) to coordinate skills and production order.

Use `studio-scene-build` when a scene is needed. Route A variants share a project. Reuse available geometry, materials, and object bindings, then light for the selected shot and material. Use a separate grayscale previs project for Route B. Give moving parts real pivots, local axes, travel limits, and supported feedback. Reuse lights, cameras, and animation where appropriate, restoring the starting state for each version.

In PopAct, map storyboard beats to ordered shots on one timeline shared by all cameras. Check that new shot intervals do not overlap and that product actions still land at the intended cuts.

After layout, hand off the actual subject, focus point, local axis, key reveal, closest framing, and available shooting angles to `studio-camera-motion`. Bind storyboard entries to PopAct scene object IDs or record the Blender handoff with `motion_handoff.store`. Save closed transforms, mating objects, and key contacts for parts that separate. Author cameras against the same storyboard, project, and animation ranges, then read back the timeline.

## Review the deliverables together

Collect review material in one pass. Use stills to judge important materials, text, and final positions. For action, light timing, and shot continuity, use short clips at playback speed from just before the change until the result is readable. Include both sides of cuts. Split separate events into clips and reuse overlapping frames. Record the areas and intervals actually checked on the timeline. Recheck affected parts after changes.

- **Key materials.** In Route A, verify mesh bindings and the actual channels, then check that the intended finish reads from the delivery camera. Use the same camera and lighting for comparison swatches. In Route B, check the grayscale control video for readability and the appearance references or descriptions for color and finish.
- **Assembly contact.** Verify clearance, alignment, and intersections at first touch, closure, and risky poses. Limit the engineering judgment to the parts and frame ranges checked.
- **Shot continuity.** Watch both sides of cuts at playback speed in the same set of previews. Confirm that the outgoing and incoming framing express the intended relationship, such as whole to detail, trigger to feedback, or a comparison of variants. Verify opening angles, part positions, and light states that carry across the cut. Identify what the next shot adds. Give intentional jump cuts a clear visual cue for the change in time.
- **Key effects and pacing.** Play through the main event and check the three pacing and motion defaults above. Structures and markings should still read at the brightest or fastest point. Compare the opening, reveal, and closing frames at delivery aspect, then watch the sequence at speed. If the only apparent change is scale while the background and highlights remain similar, adjust the weakest element first, such as occlusion, reflection shape, base lightness, or the finish of the featured part. If pacing is too even, changes hard to see, or the end state unclear, adjust timing, framing, or the hold and replay the section.

Choose the main version based on the clarity of the selling point and the review results. Keep the review record for delivery and provide the requested preview and final video.
