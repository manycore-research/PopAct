import type { Vector } from './types';
import { add, length, mul, sub } from './geometry';

/** Last resort after fixed-position framing fails. Never cross the target or move sideways. */
export function fitAlongTargetLine<T>(
    position: Vector,
    target: Vector,
    solve: (position: Vector) => T | undefined,
    targetSize = 0,
    maxCorrection = Infinity
): T | undefined {
    const ray = sub(position, target);
    const distance = length(ray);
    // Coincident points do not define a line; do not invent a displacement direction.
    if (distance < 1e-8) return undefined;
    const searchScale = Math.max(distance, targetSize);
    const at = (d: number) => add(target, mul(ray, d / distance));
    const candidates: { distance: number; result: T }[] = [];
    for (const direction of [-1, 1]) {
        let failedDistance = distance;
        // Search both inward and outward, with a bounded range and deterministic order.
        for (let step = 0; step < 22; step++) {
            // Start close to the authored point so nearby feasible intervals are
            // not skipped, then expand the search for subjects enclosing the camera.
            const expansion = 0.05 * 1.6 ** step;
            let fittedDistance =
                direction < 0 ? distance / (1 + expansion) : distance + searchScale * expansion;
            if (Math.abs(fittedDistance - distance) > maxCorrection) {
                fittedDistance = distance + direction * maxCorrection;
                if (fittedDistance <= 1e-8) break;
            }
            let result = solve(at(fittedDistance));
            if (result === undefined) {
                failedDistance = fittedDistance;
                if (Math.abs(fittedDistance - distance) >= maxCorrection) break;
                continue;
            }
            // Refine the first feasible bracket to avoid unnecessary movement.
            for (let i = 0; i < 16; i++) {
                const middle = (failedDistance + fittedDistance) / 2;
                const fitted = solve(at(middle));
                if (fitted === undefined) failedDistance = middle;
                else {
                    fittedDistance = middle;
                    result = fitted;
                }
            }
            candidates.push({ distance: fittedDistance, result });
            break;
        }
    }
    candidates.sort((a, b) => Math.abs(a.distance - distance) - Math.abs(b.distance - distance));
    return candidates[0]?.result;
}
