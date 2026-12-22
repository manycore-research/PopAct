---

name: blender-camera-template-v4

description: Independent is the existing Blender scene matching camera template: a storyboard local matching camera template, matching it by main size with orientation, and using the built-in direct generation process back when failed or failed to check. No other Blender skill; Not for personal action templates.

metadata:
  version: "4.0.1-local.20261029"
  release_status: "local-candidate"
---

# Match camera templates and fall back per shot

Return the shot's camera parameters and sampled checks at the start, main change or reveal, and end. Inspect keyframes from the actual camera. Use `assess` as a first pass and preserve choreographic gaps for the production coordinator. The camera workflow handles existing performances and camera-only delivery. [Package capabilities](assets/capabilities.json)

This local package is version `4.0.1-local.20261029`. Use `make_shot`, `make_control`, and `preflight` to validate the parameters before sampling in Blender. Supply `forward` as a nonzero two-dimensional world direction. Preflight checks the contract. Inspect actual framing and occlusion separately. [Preflight v2](references/preflight-v2.md)

Open an existing .blend project or use the current scene. Keep the original brief and performance. The package contains templates, a camera runtime, and a direct-path fallback. For a two-part character or rigid prop, read the subject-binding requirements. [Rigid subjects](references/rigid-subjects.md)

## Apply the workflow

1. Build a `CameraScene` from the actual object bindings. Preserve project frame rate, aspect, and units. Clarify subject relationships, storyboard, critical frames, and cross-shot continuity. Keep unusual requirements such as contact, target changes, exact camera reuse, and special framing or clipping in the original text and `fallback_reasons`. [Camera API](references/camera-api.md)
2. Call `camera_templates.plan_local(shots, geo)`. It tries common single-shot motions and up to two simultaneous basic movements against the implemented subset of the 34 rules.
3. Adapt matched shots within local limits using actual bounds, forward direction, pivots, and tracked objects. Apply the user's adjustments via the template interface. [Template API](references/template-api.md)
4. For unresolved shots, call `camera_runtime.direct_prompt()` with the original request, the same scene summary, and fallback reasons. Generate control points for the shot, compile with `direct_paths()`, and check with `assess()`. Keep external service and model selection with the caller. A template shot that fails a key visual check can fall back individually.
5. Save the `template` or `direct_fallback` source, matched rules, and fallback reasons. A fallback path must pass its checks. Apply the normal local correction pass within the user or evaluation budget and report unresolved shots. Merge and apply passing paths with `apply_paths()`.
6. Save the .blend to the requested output path. When no path is given, save a separately named result next to the source, or in the working directory for an unsaved scene. For a caller-managed job, return camera references for the caller to save.

## Review and deliver

Return the project path, camera references, per-shot sources, and check results. Inspect key actions, subject ownership, occlusion, framing, and continuity across cuts. Record unavailable or failed checks. Preserve camera-only scope. If a character, prop, or performance is missing, report the gap to the coordinator.
