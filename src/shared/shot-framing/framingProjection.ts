import type { CameraPose, Vector, TargetSnapshot } from './types';
import { add, corners, cross, dot, length, mul, radians, rotate, sub, unit } from './geometry';
import { clamp, FRAMING_POLICY as policy } from './framingPolicy';

/** Transport the screen axis through a vertical view, where world-up has no heading. */
export function stableRight(gaze: Vector, reference: Vector): Vector {
    let transported = sub(reference, mul(gaze, dot(reference, gaze)));
    if (length(transported) < 1e-8)
        transported = cross(
            gaze,
            Math.abs(gaze.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 }
        );
    transported = unit(transported);
    const horizon = cross(gaze, { x: 0, y: 0, z: 1 });
    const horizontal = length(horizon);
    // Preserve heading within 10 degrees of a pole; restore the horizon smoothly by 25 degrees.
    const blend = clamp(
        (horizontal - Math.sin(10 * radians)) / (Math.sin(25 * radians) - Math.sin(10 * radians)),
        0,
        1
    );
    if (blend === 0) return transported;
    const level = unit(horizon);
    if (blend === 1) return level;
    const angle = Math.atan2(dot(gaze, cross(transported, level)), dot(transported, level));
    const turn = angle * blend * blend * (3 - 2 * blend);
    return add(mul(transported, Math.cos(turn)), mul(cross(gaze, transported), Math.sin(turn)));
}

/** Keep the subject's projected vertical upright in off-centre compositions.
 * A level horizon alone still tilts an off-axis subject under perspective. */
export function subjectRight(gaze: Vector, reference: Vector, toSubject: Vector): Vector {
    if (length(toSubject) < 1e-8) return stableRight(gaze, reference);
    const direction = unit(toSubject);
    const horizontal = Math.hypot(direction.x, direction.y);
    const pole = stableRight(gaze, reference);
    const blend = clamp(
        (horizontal - Math.sin(10 * radians)) / (Math.sin(25 * radians) - Math.sin(10 * radians)),
        0,
        1
    );
    // At a pole the vertical line has no stable image direction; retain pole heading.
    if (blend === 0) return pole;
    const vertical = sub(mul({ x: 0, y: 0, z: 1 }, dot(toSubject, gaze)), mul(toSubject, gaze.z));
    if (length(vertical) < 1e-8) return pole;
    const upright = unit(cross(gaze, vertical));
    if (blend === 1) return upright;
    const angle = Math.atan2(dot(gaze, cross(pole, upright)), dot(pole, upright));
    const turn = angle * blend * blend * (3 - 2 * blend);
    return add(mul(pole, Math.cos(turn)), mul(cross(gaze, pole), Math.sin(turn)));
}

/** Project the selected region, never substitute it for the real character center. */
export function framingProjection(pose: CameraPose, target: TargetSnapshot, aspect: number) {
    const forward = unit(sub(pose.lookAt, pose.position));
    let right = cross(forward, pose.up);
    if (length(right) < 1e-8) right = cross(forward, { x: 0, y: 1, z: 0 });
    right = unit(right);
    const up = cross(right, forward);
    const tanV = Math.tan((pose.fov * radians) / 2);
    const points = projectionPoints(target).map((point) => {
        const relative = sub(
            add(target.position, rotate(point, target.orientation)),
            pose.position
        );
        const depth = dot(relative, forward);
        const divisor = Math.max(depth, 1e-8);
        return {
            depth,
            x: 0.5 + dot(relative, right) / (2 * divisor * tanV * aspect),
            y: 0.5 - dot(relative, up) / (2 * divisor * tanV),
        };
    });
    return {
        left: Math.min(...points.map((p) => p.x)),
        right: Math.max(...points.map((p) => p.x)),
        top: Math.min(...points.map((p) => p.y)),
        bottom: Math.max(...points.map((p) => p.y)),
        minDepth: Math.min(...points.map((p) => p.depth)),
        maxDepth: Math.max(...points.map((p) => p.depth)),
    };
}

/** Later frames track one frozen anchor. Its eight box corners are identical. */
export function projectionPoints(target: TargetSnapshot) {
    const box = target.framingBounds ?? target.bounds;
    return box.min.x === box.max.x && box.min.y === box.max.y && box.min.z === box.max.z
        ? [box.min]
        : corners(box);
}
export function framingVisible(pose: CameraPose, target: TargetSnapshot, aspect: number) {
    const p = framingProjection(pose, target, aspect);
    const margin = policy.edgeMargin / 2;
    return (
        p.minDepth > 1e-6 &&
        p.left >= margin &&
        p.right <= 1 - margin &&
        p.top >= margin &&
        p.bottom <= 1 - margin
    );
}
export function framingClips(pose: CameraPose, target: TargetSnapshot, aspect: number): CameraPose {
    const p = framingProjection(pose, target, aspect);
    return {
        ...pose,
        near:
            p.minDepth > 1e-6 ? Math.min(pose.near, p.minDepth * 0.5) : Math.min(pose.near, 0.001),
        far: Math.max(pose.far, p.maxDepth * 1.02, pose.near * 2),
    };
}
