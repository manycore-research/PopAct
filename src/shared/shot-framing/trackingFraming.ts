import type { CameraPose, Vector } from './types';
import type { TargetSnapshot } from './types';
import { add, mul, sub } from './geometry';
import { fitLookAtFraming, fitTargetFraming } from './lookAtFraming';
import { framingProjection, framingClips } from './shotFraming';

/** A posed landmark follows the action, not the changing extent of its skin box. */
export function trackingPoint(target: TargetSnapshot): Vector {
    if (target.trackingPoint) return target.trackingPoint;
    const box = target.framingBounds ?? target.bounds;
    return { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: box.max.z };
}

/** Visibility guard only: keep a small region around the subject of the shot,
 * without refitting the opening bone extent or cancelling authored zoom/crops. */
export function trackingRegion(target: TargetSnapshot): TargetSnapshot {
    const bounds = target.referenceBounds ?? target.bounds;
    const radius = Math.max(0.001, (bounds.max.z - bounds.min.z) * 0.025);
    const point = target.trackingPoint ?? mul(add(target.bounds.min, target.bounds.max), 0.5);
    const size = { x: radius, y: radius, z: radius };
    return { ...target, framingBounds: { min: sub(point, size), max: add(point, size) } };
}

export function trackingVisible(pose: CameraPose, target: TargetSnapshot, aspect: number) {
    const p = framingProjection(pose, trackingRegion(target), aspect);
    return (
        p.minDepth > 1e-5 && p.left >= 0.01 && p.right <= 0.99 && p.top >= 0.01 && p.bottom <= 0.99
    );
}

/** Try lens, then aim, then target-line distance. Never change the authored
 * path merely to restore full-body visibility after an intentional close-up. */
export function guardTracking(pose: CameraPose, target: TargetSnapshot, aspect: number) {
    if (trackingVisible(pose, target, aspect)) return pose;
    const region = trackingRegion(target);
    const fitted = fitLookAtFraming(pose, region, aspect) ?? fitTargetFraming(pose, region, aspect);
    return framingClips(fitted ?? pose, target, aspect);
}
