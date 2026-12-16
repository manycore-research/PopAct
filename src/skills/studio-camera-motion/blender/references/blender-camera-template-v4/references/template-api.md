# Template local matching and fine-tuning



Imports `camera_templates` after adding `scripts` to sys.path. It loads only camera_runtime and rule assets in this directory and does not connect to a database or model service.



```python

from camera_templates import plan_local

local = plan_local(shots, geo)

miss_ids = {item['id'] for item in local['fallback']}

miss_shots = [s for s in shots if s['id'] in miss_ids]

# Use the direct-path tools in this package when miss_shots is nonempty.

from camera_runtime.camera_contract import direct_prompt, direct_paths

from camera_runtime.camera_blender import assess, apply_paths

if miss_shots:

    prompt_text = direct_prompt(miss_shots, geo.context(miss_shots), feedback=local['fallback'])

    # Continue with the response generated from prompt_text for the current shot.

    direct = direct_paths(miss_shots, response)

    reports = {s['id']: assess(geo, s, direct[s['id']]) for s in miss_shots}

    # Correct failed shots locally. Report failure if the budget is exhausted and omit the failed path.

    local['paths'].update({s['id']: direct[s['id']] for s in miss_shots if reports[s['id']]['numeric_pass']})

# Apply passing shots together and keep the check results and failure records.

passed = [s for s in shots if s['id'] in local['paths']]

cameras = apply_paths(geo.scene, passed, local['paths'], 'current-sequence-id', geo.sensor)

```



returns `paths` (includes only local paths that have been digitally checked), `matches` (rule ID/name/introduced value), `reports`, `fallback` (reflected ID and cause). Read all rule names in `list_rules()` and read `list_rules('MOTION_TRAJECTORY')` by type; Regular hit processes do not send 34 definitions to the model.



Current local common pathways: fixed, pushed, pulled, left- and right-way movement, right- and right-rounding, up, down, and following; Up to two simultaneouss per mirror. More stages with a stand-alone storyboard; Enter the built-in direct generation when complex sequences or semantics of the same mirror do not support it, and do not automatically add a scissor. The original 34 rule is retained in the directory, and not all special rules, such as low / bird's eye view, are open as automatic hits.



## tune shortcuts



| Fields | Meaning |

| --- | --- |

| `scale_mode` | Default per_axis: XYZ is scaled by the size of the actual/referenced encirclement box, respectively; uniform_height: Three-axis unified to use the height ratio. |

| `scale_x/y/z` | Adds an axle ratio to the cavity of the encirclement box, positive number, default 1. Refer to 1.7, Z at 3.4, Z is automatically x 2, and do not repeat manual x 2. |

| `offset` | World XYZ offset, default [0,0]. |

| `radius` | (a) Rounding horizontal radius, positive; It can be set with an angle. |

| `angle_degrees` | around an angle, positive; Left or right is specified by motion. |

| `travel` | (a) The length of the path that moves along a single line, which is not negative; A composite path/array does not accept this field. |

| `height` | The starting point is the height at which the bottom of the box is surrounded by the main body, and the subsequent upward/minus margin is maintained. |

| `auto_fit` | Specifies that any tune will not add an automatic scaling radius by default; Only Visible True allows local coding to change the radius. |



The distance parameters are the Blender World Unit; The rice needs to be converted by engineering unit. Coordinates in the order in which they fit: The centre of the reference is unified by the axle zooming of the object in the direction of the actual base point of the rotation. Composite motion is based on the first curve, superseding the position of the relative starting point of the other curves and avoiding the repetition of the entry of the base point.



If you have no visible fine adjustments, try a limited radius and a candidate focal length only, and keep the user ' s focal length. Failure to hit, inability to capture, conflict or out-of-reach penetration direct generation; No maximum search may continue. The key frame/video is still checked after the template has been finalized and the values cannot be equated with the scenario.



The asset `rules.json` is extracted from the historical SQL and contains only the rules and source Hashi. The skill interface is a production set-up and the results of the historical assessment cannot be used to claim that the version has reached the same time-consuming or quality.

