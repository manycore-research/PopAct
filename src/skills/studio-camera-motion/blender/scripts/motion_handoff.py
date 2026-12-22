"""Store validated shot bindings inside the Blender scene that owns the assets."""
import json
import math

KEY = "open3dstudio_motion_handoff"


def validate(scene, data):
    camera = scene.objects.get(data["reference_camera"])
    if camera is None or camera.type != "CAMERA":
        raise ValueError("Missing reference camera: " + str(data["reference_camera"]))
    if not isinstance(data["subjects"], list) or not data["subjects"]:
        raise ValueError("Expected at least one shot subject")
    for subject in data["subjects"]:
        for key in ("root", "path", "focus"):
            if key == "root" or key in subject:
                obj = scene.objects.get(subject[key])
                if obj is None or (key == "path" and obj.type != "CURVE"):
                    raise ValueError(f"Invalid {key} binding: {subject[key]}")
        if not subject.get("reveal") or not subject.get("closest_framing"):
            raise ValueError("Describe the intended reveal and closest framing")
        if "axis_local" in subject:
            axis = subject["axis_local"]
            if (not isinstance(axis,(list,tuple)) or len(axis)!=3 or
                not all(type(v) in (float,int) and math.isfinite(v) for v in axis) or not any(axis)):
                raise ValueError("Expected a finite, nonzero local XYZ axis")
    return data


def store(scene, reference_camera, subjects, view_limits=""):
    data = dict(reference_camera=reference_camera, subjects=subjects, view_limits=view_limits)
    scene[KEY] = json.dumps(validate(scene,data),ensure_ascii=False,allow_nan=False)


def read(scene):
    if KEY in scene:
        return validate(scene,json.loads(scene[KEY]))
    return None
