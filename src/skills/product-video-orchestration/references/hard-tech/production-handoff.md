# Coordinate scene, camera, and effects

## Record events on one storyboard

For a shot that coordinates several changes, choose the event the viewer should understand. Examples include a cover revealing a part, a label turning front-on, or an accessory seating. Use actual constraints to determine the event frame. Early plans can start with a trigger condition and fill in the frame before the first scouting batch.

| Record in the storyboard | Use during production |
|---|---|
| Frame range, point of attention, and opening and closing states | Set pace and decide whether action carries through a cut. |
| Event condition, actual frame, and target feature | Coordinate camera arrival, lighting emphasis, and effect timing. |
| Main motion, supporting change, and fixed reference | Establish which change starts, which follows, and where the viewer looks. |
| Product colors, base set color, and accent placement | Keep silhouette and branding readable and time background or local light changes. |
| Actual object and property, peak and falloff | Author an editable animation and review pre-event, event, and readable result. |

Apply the storyboard's main card at the chosen view and actual object scale. When parts move, the camera can arrive first. When the camera reveals a feature, time the light for the view that can see its reflection. For a lighting-led reveal, hold product and camera steady. Time the accent to coincide, anticipate, or follow the event according to its purpose. Use evaluated geometry and user requirements for reveals, contacts, and cuts.

## Author in one project

1. **Prepare movable groups and shootable regions.** Define independent parts, closed transforms, pivots, and mating faces. Leave room for the reveal camera, accent lights, reflectors, flags, or effects. Establish legibility under base materials and light. For an existing project, start from its actual bindings.
2. **Align the action and camera.** Map storyboard features to the subject, focus point, local axis, closest framing, and shootable range. Use the actual reveal or contact frame from animation. Frame the target on that state and retain requested cuts.
3. **Apply effects to the chosen view and event.** Separate base lights from accents. Animate actual lights, material inputs, or product-bound objects. Scout effects that change framing or material readability, such as peak highlights or major occlusion, with the first camera batch. Author action, camera, lights, and effects together. Check the result and save. In the Blender workflow, add effects after `run_selected` applies the selected camera, then check and save.
4. **Review at speed and correct the affected event.** Include the continuous interval before the change until the result reads. Follow attention, pacing contrast, and completed state. If event timing moves, realign dependent keys and replay the affected clips and cuts. For light placement, intensity, or reflection alone, keep the shot and action and make a local correction.

Use IDs from `get_active_scene` in PopAct. In Blender, read subject bindings and view limits from `motion_handoff`. Record event timing, lights, and material tracks in the storyboard and actual project for the same production job.

## Examples

- **Hardware with moving parts.** Time the event to the first visibility of the internal part. Clear the shell after the camera can see into the gap and light the inner edge to show spacing. During reassembly, use contact as a second event and finish with a softer edge highlight.
- **Packaging and finish.** Time the event to the first fully readable label. Hold the container and move the camera slightly to clear the text reflection. For a curvature reveal, hold the camera and sweep a narrow highlight. Time the sweep and hold to preserve label readability.
