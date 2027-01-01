---
name: studio-camera-motion
description: Scout shots and author camera and object animation in an existing PopAct scene or local .blend project. Use for walkthroughs, subject action, and multi-angle edits. Reuse camera templates and verify the full trajectory at the delivery aspect.
---

# Camera Motion Draft

Export PopAct stills with `export_viewport` and videos with `export_timeline`. Label a delivered .blend storyboard link “Editable storyboard project (.blend).” Name Blender when the user asks about the software or needs installation, path selection, or compatibility help.

## Saved annotations

For saved PopAct annotations, follow `studio-annotation-review` via `get_skill` unless already following it. If unavailable, stop before editing and ask the user to enable it.

## PopAct projects

Use one chronological shot track across all PopAct cameras. Reuse a camera ID when appropriate. Keep shot IDs stable and never overlap shot intervals, even on different cameras. Omit startMs for consecutive shots. For an existing layered sequence, preserve priority and covered shots. Verify both sides of each cut. Keep object and light timing unchanged unless explicitly requested.

Use the built-in camera template planner for new motion. Read the scene and identify the candidate views and subject. Submit the complete `cinematography` and `cameraPlans` in one `update_scene` call. For each planned shot set `motion: "keyframes", keys: []` with its original start and end times and camera. Bind the plan by `shotId` and merge existing shots and character tracks through `update_scene.cinematography`.

```json
{"shotId":"hero","subject":"subject-object-id","motions":["orbit_right"],"fps":24,"speed":"linear","tune":{"angle_degrees":180,"auto_fit":true}}
```

Plans use Blender's Z-up world coordinates. PopAct `[x,y,z]` maps to `[x,-z,y]`. The `forward` vector lies in Blender's XY plane. Use `parts` to define aliases with `{objectId, part}`, where `part` is a model part key or GLB node name. Reference aliases from `required`, `exclude`, or `subject`. Set the delivery aspect before fitting. `critical_frames` are zero-based shot frames. Use the planner's follow, ROI, focal length, and gaze settings. Keep one camera binding per shot.

Read the `cameraPlans` receipts and check matched rules, fit parameters, framing, and occlusion. If the receipt says direct controls are required, use the reason, storyboard, and actual geometry to add `controls` with increasing `t` and values for `position`, `target`, `lens_mm`, `shift_x`, and `shift_y`, including `t=0` and `t=1`. Record exact cross-shot continuity requirements in `fallback_reasons` and use the rules below for both sides. Correct failed shots and resubmit with a new `requestId`. Read back the timeline and inspect playback at the delivery frame rate.

For product macro shots, find a front-facing view that reads the label. Follow it with an oblique view that shows thickness, opening edges, and material reflections. Check the opening, middle, and end of both shots. Keep the label readable in the close-up and align the oblique view to the target surface. If a highlight covers text, adjust light placement or roughness and check the same camera again. [PopAct camera API](blender/workflow.md)

### Author and verify camera movement

1. **Join a macro shot to an orbit on the same subject continuously.** Keep the requested number of shots, timing, and total duration. A change in framing, side, or featured part of the same subject still calls for a continuous transition. If the two views are far apart, pull back and reposition earlier in the original segment or change the orbit entry while keeping the requested sweep. A hard cut at this boundary requires the user's explicit direction. For other shots, consider a cut for a clear time jump, a scene change, or a requested edit. Record the reason and the visual cue.
2. **Match the path to the shot.** Use `pathMode: "curve"` for orbits and arcs, following the planned direction, radius, and angle. Explicitly bind gaze when tracking the same feature. For fixed subjects use `gaze: { mode: "world", point: [...] }`. For a feature that moves with an object, use `lookAt` with `gaze: { mode: "local", point: [...] }`. Repeated `view.target` values define framing at individual views. Use linear interpolation for straight dollies and trucks. When attention shifts, adjust the composition along the move and check intermediate frames.
3. **Enter the orbit on the same trajectory.** Plan a single world-space path for pullback, repositioning, and orbit entry. Split it into editable shots at the scheduled time. Place the turn from radial pullback to the orbit tangent near the end of the macro shot so the camera already travels along that tangent before crossing the boundary. Match world position, orientation including roll, effective field of view, and projection shift. Carry similar nonzero speed in the same direction through the join and keep rotation and zoom continuous. Split one timed curve or share the world-space velocity vector and convert it to Bézier handles using each side's real keyframe interval. Ease only where the motion calls for it and retain speed through the boundary. If the reveal fails to connect, pull back or turn earlier or choose a different orbit entry, while keeping the segment structure and total sweep. An intentional hold elsewhere may ease to a stop and restart.
4. **Work backward from the final overhead frame.** Set the upright composition and margin first, then rise continuously from the end of the orbit. Keep the image up direction continuous. Near vertical, use an explicit camera `up` or continuous quaternions. Pitch and gaze alone leave overhead roll ambiguous. Turn toward the chosen final orientation while easing down to a stop, then hold the same camera state. Avoid swapping orientation or up direction on the last keyframe. Evaluate up and roll with the gaze binding active.
5. **Check the saved motion before delivery.** Read the saved revision with `get_active_scene`. Check all orbits, continuous joins, and overhead finishes. A macro-to-orbit join on the same subject must pass position and velocity checks. Replan both sides if playback shows a hard cut, a near-stop followed by a turn, or a sudden start at the join. Inspect the approach even when the last frame is correct. Fix corners, gaze drift, speed spikes, a swing past the finish, or clipping at the frame edge. Read back the edits and re-export the affected interval at the same aspect. Record any checks that lack evaluable data or viewable output. [Camera motion review](blender/workflow.md#camera-motion-review)

Before generating keys, plan backward from orbit entry position and speed. Allocate the available time after the detail is readable to pullback and turning. Pick a different orbit azimuth if the camera would first swing opposite the orbit. For an overhead finish, plan backward from the upright frame and shift both orbit azimuths together to preserve its total sweep. Keep intentional reversals and their timing from the storyboard.

## Blender projects

Use Blender to edit, check, and save .blend projects. Use PopAct for new preview, still, and video exports. Use existing images or native exports from the corresponding PopAct project for the image checks below. Mark image checks unverified if neither is available. Resolve scripts from the package's `blender/` directory.

For a video project from the scene-building handoff, the persistent worker checks bindings and merges `motion_handoff` into `scene_inventory.json`. Read `scene_inventory.get("motion_handoff")` for the reference camera, subject roots, detail targets, local axes, curves, and shooting limits. Reference the actual objects when authoring shots or animations. Compare opening, middle, and closing candidate frames to `reveal` and `closest_framing`. For an older project, choose subjects from the inventory.

## Run the Blender workflow

Open the specified project in background mode with `-b source.blend -P blender_worker.py -- new-run-directory`. The worker writes `scene_inventory.json` with objects, rotation modes, world bounding boxes, parents, and cameras. It writes `ready.json` when the inventory is complete. Bind subjects from the inventory and prepare a parameterized production script that reads `selected_shot_params`. [Persistent Blender worker](blender/scripts/blender_worker.py)

Use a single `shot_batch.scout` call for the first set of genuinely different angles and heights, using common action times, frames, and aspect. Return serializable geometry checks by camera and frame, including endpoints and critical frames for occlusions or intersecting motion. Summarize target visibility and frame risks. As soon as a candidate passes, use the same script's `dispatch` command with the candidate ID and reason to publish the prepared job. Add a batch only when every candidate has a specific flaw and retain those reasons. [Batch scouting](blender/scripts/shot_batch.py)

Use one `run_selected` job to author action and cameras, check evaluated geometry, and save. Write each script to a temporary file, then atomically rename it to a unique, increasing `*.ready.py` name. Continue from its `result.json` and create the `stop` file when finished. Jobs share the scene and variables. Keep exceptions available and avoid reloads. Fill position, target, focal length, and both shifts on direct-path controls. Record receipt, load, first scout batch, last candidate written, actual selection, dispatch, worker acceptance, checks, save, and delivery. Include script preparation, review, and waiting in total elapsed time. [Selected shot runner](blender/scripts/selected_shot.py)

## Scout a scene

Keep the project's frame rate, aspect, pixel aspect, existing performance, and world scale. Identify movable objects, occluders, shootable regions, and unbuilt backs. Check candidate camera projections for clear silhouettes, readable depth, and visible action. Compare first and last frames to identify what the move reveals. If movement adds no information, interferes with the action, or still creates collisions or exposed set edges after correction, use a tested view with the `static` template. Check the full duration for occlusions and edge clearance as objects move. Honor explicit requests for a locked-off shot.

Keep moving while the path safely reveals useful detail. An extended occlusion or empty travel between good views can justify a cut. Preserve the requested time window and allow time for the action and its result to read. Record each shot's frame range, subject action, starting and ending view, point of attention, camera action, and cut. Bind a world gaze for a fixed feature or a local gaze and `lookAt` for a moving one. Test a full-product orbit at roughly constant radius and focal length around the subject center. For any tilt or pullback, mark when it starts and what it reveals. Pause at the storyboard only if the user requested confirmation.

## Coordinate camera and object action

Plan the opening, middle, and end by viewing side, features that must remain visible together, and the intended reveal. Check all three at delivery aspect. Adjust camera height, direction, or travel to resolve occlusion. A single reference image constrains its corresponding view.

Derive the final orientation from the requested closing frame or, by default, normal use, upright lettering, and the control layout. Check that frame as a standalone product image. If it is upside down, adjust the orbit entry or ending path while preserving sweep and continuity.

For a continuous reveal, pick a physical feature and its on-screen width at the boundary. Carry the previous shot's ending camera state into the next shot. Change framing on the side specified in the storyboard. Sample a half orbit around the actual gaze center, schedule angles and distances, and check that interpolation stays on the arc. Use adjacent evaluated frames to calibrate speed across the join. For a deliberate jump cut, match a shape or action. Watch the attention point across the cut at delivery frame rate. Fix jumps in position, scale, or direction on both sides while retaining the cut time.

Specify the principal action and its keyframes. Inspect hierarchy, bones, pivots, and available actions. Distinguish rigid root movement from articulated motion and mark work that needs separation or rigging.

- **People and animals.** Use walkable surfaces and match footfalls, turns, and grabs to the corresponding support and contact times. Reuse rigs and action clips where available.
- **Vehicles and vessels.** Follow the road, track, or water. Position articulated vehicles from front and rear support points and check tracks and couplings. For rail, use `RailPath` to build the centerline from both rails, sample by arc length, and locate the rear support at the rigid wheelbase. Derive the car orientation from both supports and key its actual rotation mode. Compute wheel rotation from travel distance and measured radius. Check lateral wheel error, support, heading, and platform clearance per frame. Increase sampling on turns. Open the platform-side door after the vehicle stops. [RailPath](blender/scripts/rail_path.py)
- **Aircraft.** Check clearance along the wings and their swept path. Fixed-wing aircraft keep moving through turns. Model hovering only when the aircraft can hover.
- **Doors, machinery, and conveyors.** Follow actual axes, rails, travel limits, and operating order. Time a grab to clamp closure, release to opening, and landing to the support surface.
- **Vegetation, flags, leaves, and water.** Use plausible wind or flow and scale the motion to the scene. Animate visible actions that serve the shot.

## Apply local camera templates

Use `camera_templates.plan_local` to fit the actual subject, direction, action frames, and obstacles. The template supplies the motion type. Use the chosen view to set the actual last frame. [Camera template workflow](blender/references/blender-camera-template-v4/workflow.md) · [Template API](blender/references/blender-camera-template-v4/references/template-api.md)

| Camera movement | `motions` | Template IDs |
|---|---|---|
| Dolly in and out | `push`, `pull` | 1, 10 |
| Rise and descend | `rise`, `descend` | 5, 13 |
| Truck left and right | `truck_left`, `truck_right` | 12, 4 |
| Locked off | `static` | 3 |
| Orbit left and right | `orbit_left`, `orbit_right` | 2, 11 |

Use camera translation for a dolly. A truck moves left or right along the opening camera's horizontal right axis at constant height. Scout a truck when it adds foreground parallax or reveals a side, then check direction and lateral clearance. Adjust template travel, height, or orbit radius to retain the chosen composition. Use `direct_paths` for an in-place pan and record it as a direct path. Fall back per shot when no template matches or local adjustments fail. Record the reason, apply paths with `apply_paths`, and evaluate the actual cameras, cuts, and scene animation.

## Check each shot

1. **Collision clearance.** Evaluate the scene across the full playback interval, including moving subjects, instances, and deformed meshes. Use camera position, actual focal length, and the four near-plane corners to check the required clear volume and its sweep between frames. Sample more densely near obstacles, fast moves, sharp turns, and intersecting motion. Reset the sweep at a cut and check each side.
2. **Frame coverage.** Inspect the full exported image at delivery aspect using the active camera and actual render visibility. Check all edges and corners, new reveals, peak occlusion, and both sides of cuts. Review suspect frames at delivery resolution. Check for exposed set edges, unfinished backs, missing geometry, visible interiors, and near-plane clipping. Time intentional foreground occlusion to the reveal. Check moving objects in locked-off shots too. For a full-product shot, inspect silhouette clearance throughout. In a macro, verify the intended crop and check all edges through the end of the move. After widening a frame for clearance, verify the feature still reads at delivery size.
3. **Stable motion and readable attention.** Watch the full shot at delivery frame rate. For a continuous subject across a cut, follow the same feature from before the cut until the next shot settles. Check placement, scale, direction, and silhouette separation. Check gaze drift and speed between keys. If motion jitters, mark the interval and track two recognizable features frame by frame. Compare displacement, direction, and spacing for reversals, speed changes, and scale rebound. During an orbit or tilt, track a near-center feature for framing and an outer feature for orientation. Track the full orbit for sustained jitter or nearby frames for an isolated jump. Replay at speed and check fine teeth and lit edges for aliasing. Compare position, gaze, distance, and interpolation at problem frames. Adjust entry and exit speed and turn timing within the planned duration. If the next shot starts nearly at rest, watch from the previous main action through the next settling point and confirm the reveal timing and framing. Redistribute a concentrated turn within the requested duration and sweep.

Use the dependency graph to distinguish static obstacles from animated objects, instances, and deformations. Build a static index from evaluated bounds. When lazily constructing exact surfaces at another frame, reacquire the current evaluated object or snapshot the reusable surface at the original frame. Refresh dynamic bounds at each sample. Filter with the near-plane volume and swept bounds, then check candidate meshes. Apply the same method for moving subjects. Project a rigid object's eight bounding-box corners first and check actual vertices if any corner leaves the frame. Surfaces can fully contain one another without intersecting. Check for containment or mark it unverified. Sample fast turns and close passes densely. Review finished frames individually, using a low-resolution contact sheet to locate suspect frames for larger review. Use projections and rays as geometry checks. [Geometry screening tools](blender/scripts/fast_geometry.py)

Treat template `assess` as a sampled first pass. Record the shot, checked range, problem frames, and correction per check. Mark unchecked intervals and unavailable views. Correct path, camera, focal length, or cut locally first, then recheck the affected shot and adjacent cuts. Mark a shot approved when all required checks pass.

Deliver the storyboard or an editable animation project as requested. A .blend-only handoff does not include a video export.
