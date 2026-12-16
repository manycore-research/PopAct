# Internal camera and direct back interface



Add this skill `scripts` to `sys.path` in the same Python context of Blender to import `camera_runtime.camera_contract` and `camera_runtime.camera_blender`. Paths are analysed by the actual location of the skills; All running files are located in this directory.



```python

from camera_runtime.camera_contract import normalize_shots, direct_prompt, direct_paths

from camera_runtime.camera_blender import CameraScene, assess, apply_paths



bindings = {"lead": {"objects": ["ExistingCharacterRoot"]},

            "bowl": {"objects": ["ExistingProp"]}}

shots = normalize_shots([{

    "id": "s01", "start": 1, "end": 144, "subject": "lead",

    "required": ["bowl"], "text": "Original story and requirements for this shot",

    "roi_z": [[0, 1], [0, 1]], "composition": [0.5, 0.5],

    "occupancy": [0.45, 0.9], "motions": ["push"],

    "speed": "linear", "critical_frames": [60, 90]

}])

geo = CameraScene(bpy.context.scene, bindings, obstacle_objects=[])

context = geo.context(shots)

prompt_text = direct_prompt(shots, context)

# Generate the response from prompt_text for the current shot. The values shown are illustrative.

paths = direct_paths(shots, response)

reports = {s['id']: assess(geo, s, paths[s['id']]) for s in shots}

# Apply after reviewing keyframes and making any local corrections.

cameras = apply_paths(bpy.context.scene, shots, paths, 'confirmed-sequence-id', geo.sensor)

```



## Enter



| Fields | An agreement. |

| --- | --- |

| `bindings` | (a) a list of semantic ID-id actual object names; ROOT automatically contains its grid sub-object. Doubles/many persons may be bound as joint subjects. Only the objects that are required for sampling are not identified and errors are clearly reported. |

| `start/end` | A real frame with a tail; The second-turn frame is done once by project fps/fps_base. A path interface of at least 2 frames and without overlap; A single frame preview directly sets the camera posture and does not create a motion path. |

| `subject/required/exclude` | Subjects, other bindings, which must be complete, and which are not allowed; I can't just write the lead, but I can't just leave the play prop out. |

| `roi_z` | Starting and running two groups of main heights `[lower_bound, upper_bound]`; Full body `[0,1]`. The medium/nearview is based on the ratio of the actual part and not fixed at 1.7 m for all roles. Non-human props are bound using a complete contour or a specific component. |

| `composition` | The main ROI screen horizontal centre, 0.1. |

| `occupancy` | (b) The allowed area of the ROI screen; Clear set by target view. The initial digital sift is not a substitute for the semantics of the view. |

| `motions` | Templates match common values: Static, Push, Pull, truck_left/right, orbit_left/right, rise, descend, follow; More complex actions are generated directly. |

| `follow` | Whether the camera follows the main world, default false. Following a person's own actions is two different layers of data. |

| `forward` | The horizontal positive direction of the reference object, default world-Y; Implementation is confirmed by the implementer when the front is not clear or determined by scene. |

| `speed` | Linear velocity, smooth region slows in and out; Default smooth. Press this interpolation between control points to bake the key frame of the camera. |

| `lens_mm` | Optional focal length; No selection given to the time generator. Visible values must be retained. |

| `critical_frames` | Key frames such as release, co-support, turn around and block change are added to the regular five sampling times. |

| `constraints` | Automatically support fixed_position, fixed_target, fixed_lens, max_step_m (world unit); Other requests are left in the original language and report unverified, subject to targeted inspection. Template matches the direct generation of a retreat from an unknown constraint. |

| `fallback_reasons` | Templates identified by the implementer do not support items, such as contact, subject_switch, reuse_camera, match_cut, precise_angle_or_timing; Any non-empty value triggers direct generation. An empty list cannot be used to mask the complex requirements of the original language. |



World Location uses the Blender World Unit; Enter `scene.unit_settings.scale_length` when expressed in metres. Lens has always been mm. (b) Maintenance of original values for the fps, painting and pixel width of the project; The new camera unites the level of sensor-fit, uploads the real sensor-width (default follows the current camera or 36mm), and the context is clearly documented. Rendering parameters such as new camera cut-off are set by the current implementer to the existing scene range.



When the wall, door frames, etc. affect the path, transfer to `obstacle_objects` the relevant object name and only output the starting point of the box. The moving shield should be separately bound and provided with its critical frame state, and a summary of the threshold barrier should not be considered animate as a whole; Environment does not have a list of blanks when blocking. `allowed_camera_box` can select Visible World Min/max, which cannot be applied to a fixed boundary tested by a palace.



## Output and Local Changes



Directly generates returns of `{"shots":[{"id":"s01","controls":[{"t":0,"position":[x,y,z],"target":[x,y,z],"lens_mm":35,"shift_x":0,"shift_y":0},...]}]}`. Each mirror starts at least two points, needs to be increased by routing, and t is strictly increased to 1. (b) The camera looked up at the target, the Y, along the local-Z; Maintains a four-digit rotation continuum. Straight-up and straight-down viewing relies on the black-quaternion posture of Blender, and precise roll-over requires orientation and cannot ignore the original requirement.



`direct_paths` validates the number, fields and limited values and generates a frame path. `assess` assesses, with the same check, the ROI, necessary props, rough covers, direction, locking, range and visible focal length directly generated with the template path; Output `numeric_pass/failed/unverified_constraints/samples`. The radial centre test may have missed a nuclei mask or the report is uncertain and not complete video acceptance.



`apply_paths` updates only the camera/tips owned by the given sequence_id and shot_id, and does not set project frames, renderings, materials, human action, and preservation paths. Other camera cut points are clearly reported when they conflict with the specified range, and the current implementer determines the edit range. Recreate CameraScene after modifying binding, performing or geometry to avoid the use of outdated sample caches.



Only miss_shots will be handed over to direct_prompt / direct_paths when this skill returns; Returns the paths to the template successfully press ID for the last application. The whole scene requires a cross-scope relationship with the necessary adjacent lens parameters and cannot be rewrited through the lens.

