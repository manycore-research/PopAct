import type { CameraPose } from './types';
import type { TargetSnapshot } from './types';
import {
    add,
    corners,
    dot,
    length,
    mul,
    orientation,
    radians,
    rotate,
    sub,
    vfov,
} from './geometry';
import { fitAlongTargetLine } from './framingDistance';
import { clamp, framingLensRange, FRAMING_POLICY } from './framingPolicy';

/** Real subject point: always the whole character, independent of framing bones. */
export function targetCenter(target: TargetSnapshot) {
    return add(
        target.position,
        rotate(mul(add(target.bounds.min, target.bounds.max), 0.5), target.orientation)
    );
}

/** Internal framing reference only; never use this as the subject marker or motion anchor. */
export function targetFramingCenter(target: TargetSnapshot) {
    const bounds = target.framingBounds ?? target.bounds;
    return add(target.position, rotate(mul(add(bounds.min, bounds.max), 0.5), target.orientation));
}

/** Keep the selected subject region in frame without changing the camera's path or gaze. */
export function fitLookAtFraming(
    pose: CameraPose,
    target: TargetSnapshot,
    aspect: number,
    edgeMargin = 0.02
) {
    const rotation = orientation(pose);
    const right = rotate({ x: 1, y: 0, z: 0 }, rotation);
    const up = rotate({ x: 0, y: 1, z: 0 }, rotation);
    const forward = rotate({ x: 0, y: 0, z: -1 }, rotation);
    const projected = corners(target.framingBounds ?? target.bounds).map((point) => {
        const relative = sub(
            add(target.position, rotate(point, target.orientation)),
            pose.position
        );
        return { x: dot(relative, right), y: dot(relative, up), depth: dot(relative, forward) };
    });
    const minDepth = Math.min(...projected.map((point) => point.depth));
    // A perspective camera inside the subject cannot frame all of it by changing
    // its lens. Leave that decision to the caller instead of moving the path.
    if (minDepth <= 0.000001) return undefined;
    // Baked playback uses HFOV. Transition interpolation may also supply a VFOV
    // interpolated separately, so use the same authoritative lens as playback.
    const range = framingLensRange(aspect);
    const nominalTanH =
        pose.hfov === undefined
            ? Math.tan((pose.fov * radians) / 2) * aspect
            : Math.tan((pose.hfov * radians) / 2);
    // Reserve 2% on each edge, also covering the small error of baked interpolation.
    const usableFrame = 1 - 2 * edgeMargin;
    const requiredTanH = Math.max(
        ...projected.map(
            (point) =>
                Math.max(Math.abs(point.x), Math.abs(point.y) * aspect) /
                (point.depth * usableFrame)
        )
    );
    if (requiredTanH > range.max) return undefined;
    const horizontal =
        requiredTanH <= nominalTanH &&
        nominalTanH >= range.min &&
        nominalTanH <= range.max &&
        pose.hfov !== undefined
            ? pose.hfov
            : (2 * Math.atan(clamp(Math.max(requiredTanH, nominalTanH), range.min, range.max))) /
              radians;
    return {
        ...pose,
        hfov: horizontal,
        fov: vfov(horizontal, aspect),
        near: Math.min(pose.near, minDepth * 0.5),
        far: Math.max(pose.far, Math.max(...projected.map((point) => point.depth)) * 1.02),
    };
}

/** Runtime safety: lens/clipping, then gaze, and only then distance along the target line. */
export function fitTargetFraming(pose: CameraPose, target: TargetSnapshot, aspect: number) {
    const fixed = fitLookAtFraming(pose, target, aspect);
    if (fixed) return fixed;
    const center = targetCenter(target);
    if (length(sub(center, pose.position)) < 1e-8) return undefined;
    const aimed = { ...pose, lookAt: targetFramingCenter(target) };
    const turned = fitLookAtFraming(aimed, target, aspect);
    if (turned) return turned;
    const bounds = target.framingBounds ?? target.bounds;
    return fitAlongTargetLine(
        pose.position,
        center,
        (position) => fitLookAtFraming({ ...aimed, position }, target, aspect),
        length(sub(bounds.max, bounds.min)),
        FRAMING_POLICY.maxDistanceInHeights *
            Math.max(
                0.01,
                (target.referenceBounds ?? target.bounds).max.z -
                    (target.referenceBounds ?? target.bounds).min.z
            )
    );
}
