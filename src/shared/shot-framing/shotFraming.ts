import type { CameraPose, Vector, FramingOptions, FramingResult, ShotRecipe, TargetSnapshot } from './types';
import { add, cross, dot, length, mul, orientation, radians, rotate, sub, unit, vfov } from './geometry';
import { targetCenter, targetFramingCenter } from './lookAtFraming';
import { clamp, FRAMING_POLICY as policy, FRAMING_WEIGHTS as weights, framingLensRange } from './framingPolicy';
import { stableRight, subjectRight, projectionPoints, framingProjection, framingClips } from './framingProjection';
import { solveSystem, polishFraming, distinctSeeds } from './framingOptimization';

export { framingProjection, framingClips, framingVisible } from './framingProjection';

export type { FramingOptions, FramingResult } from './types';

/** Binding-independent constrained framing. Position is immutable in this solver. */
export function solveShotFraming(
    position: Vector,
    target: TargetSnapshot,
    recipe: ShotRecipe,
    fallback: CameraPose,
    horizontalFov = recipe.template.rules.focalLength.definition.startHfov,
    options: FramingOptions = {}
): FramingResult {
    const center = targetFramingCenter(target);
    const delta = sub(center, position);
    const distance = length(delta);
    const fallbackDirection = sub(fallback.lookAt, fallback.position);
    const forward = unit(
        distance > 1e-8
            ? delta
            : length(fallbackDirection) > 1e-8
            ? fallbackDirection
            : { x: 0, y: 1, z: 0 }
    );
    // An offset overhead shot already has a horizon: start aligned with it.
    // Seeding from the character's +X axis can oppose that horizon and make
    // pole stabilization unwind the screen heading during the opening frames.
    // Use the whole subject center so selected bones do not choose the heading.
    const initialDirection = sub(targetCenter(target), position);
    const initialHorizon = cross(
        length(initialDirection) > 1e-8 ? unit(initialDirection) : forward,
        { x: 0, y: 0, z: 1 }
    );
    const referenceRight = options.previous
        ? unit(
              cross(
                  unit(sub(options.previous.lookAt, options.previous.position)),
                  options.previous.up
              )
          )
        : length(initialHorizon) > 1e-6
        ? unit(initialHorizon)
        : options.initialRight
        ? options.initialRight
        : rotate({ x: 1, y: 0, z: 0 }, target.orientation);
    const right = stableRight(forward, referenceRight);
    const up = cross(right, forward);
    const range = framingLensRange(recipe.aspect);
    const validLens = Number.isFinite(horizontalFov) && horizontalFov > 0 && horizontalFov < 180;
    const nominalFov = validLens ? horizontalFov : 60;
    const nominal = Math.log(clamp(Math.tan((nominalFov * radians) / 2), range.min, range.max));
    const rules = recipe.template.rules;
    const fixedLens =
        options.aimOnly ||
        (options.preserveFocalLength && rules.focalLength.definition.mode === 'FIXED');
    let allowLensCorrection = !fixedLens;
    const finite = (value: number, fallbackValue: number) =>
        Number.isFinite(value) ? value : fallbackValue;
    const area = clamp(finite(rules.shotScale.definition.subjectAreaRatio, 0.1), 0.0001, 1);
    const cx = clamp(finite(rules.composition.definition.subjectCenterXRatio, 0.5), 0, 1);
    const top = clamp(finite(rules.shotScale.definition.subjectTopOffsetRatio, 0.1), 0, 1);
    // A partial bone selection defines the opening shot's body extent. Fitting
    // only its area can turn a head/neck shot into a waist shot. Full-body and
    // establishing shots still use the authored area to retain their scenery.
    const region = target.framingBounds;
    const bodyHeight = target.bounds.max.z - target.bounds.min.z;
    // Near a top/bottom view the bone chain is foreshortened into the body;
    // stretching its projected width/depth to screen height invents a close-up.
    const bodyUp = rotate({ x: 0, y: 0, z: 1 }, target.orientation);
    const boneScope =
        !options.aimOnly &&
        !!rules.shotScale.definition.boneNames?.length &&
        !target.framingFallback &&
        !!region &&
        Math.abs(dot(forward, bodyUp)) < Math.cos(25 * radians) &&
        bodyHeight > 1e-8 &&
        region.max.z - region.min.z > 1e-8 &&
        (!!region.lowerJoint || region.max.z - region.min.z < bodyHeight * 0.99);
    // Joint/shoulder landmarks define the crop line. Skin weights can extend
    // into the next body region and must not widen the opening shot.
    const lowerJoint = boneScope ? region?.lowerJoint : undefined;
    // Geometry below the crop line must not pull horizontal composition or
    // visibility outward either (e.g. a thigh weighted to the spine).
    const framingTarget =
        lowerJoint && region
            ? {
                  ...target,
                  framingBounds: {
                      ...region,
                      min: { ...region.min, z: Math.max(region.min.z, lowerJoint.z) },
                  },
              }
            : target;
    const relative = projectionPoints(framingTarget).map((p) =>
        sub(add(target.position, rotate(p, target.orientation)), position)
    );
    const lowerPoint = lowerJoint
        ? sub(add(target.position, rotate(lowerJoint, target.orientation)), position)
        : undefined;
    const scopeHeight = Math.max(policy.edgeMargin, 1 - (lowerPoint ? 0 : policy.edgeMargin) - top);
    const previousOrientation = options.previous ? orientation(options.previous) : undefined;
    const previousLens = options.previous
        ? Math.log(Math.tan(((options.previous.hfov ?? horizontalFov) * radians) / 2))
        : nominal;

    const angularStep = Math.max(
        0.01,
        policy.maxAngularSpeed * radians * (options.deltaSeconds ?? 1)
    );
    const lensStep = Math.max(0.01, policy.maxLogLensSpeed * (options.deltaSeconds ?? 1));
    const minimumDepth = Math.max(1e-6, distance * 0.01);
    const evaluate = (input: number[]) => {
        const values = [
            clamp(input[0], -1.4, 1.4),
            clamp(input[1], -1.4, 1.4),
            allowLensCorrection
                ? clamp(input[2], fixedLens ? nominal : Math.log(range.min), Math.log(range.max))
                : nominal,
        ];
        const [yaw, pitch, logLens] = values;
        const horizontal = add(mul(forward, Math.cos(yaw)), mul(right, Math.sin(yaw)));
        const gaze = add(mul(horizontal, Math.cos(pitch)), mul(up, Math.sin(pitch)));
        const xAxis = subjectRight(gaze, referenceRight, delta);
        const yAxis = cross(xAxis, gaze);
        const tanH = Math.exp(logLens);
        const points = relative.map((point) => {
            const depth = dot(point, gaze),
                divisor = Math.max(minimumDepth, depth);
            return {
                depth,
                x: 0.5 + dot(point, xAxis) / (2 * divisor * tanH),
                y: 0.5 - (dot(point, yAxis) * recipe.aspect) / (2 * divisor * tanH),
            };
        });
        const minX = Math.min(...points.map((p) => p.x)),
            maxX = Math.max(...points.map((p) => p.x));
        const minY = Math.min(...points.map((p) => p.y)),
            maxY = Math.max(...points.map((p) => p.y));
        const actualArea = Math.max(1e-10, (maxX - minX) * (maxY - minY));
        const scopeBottom = lowerPoint
            ? 0.5 -
              (dot(lowerPoint, yAxis) * recipe.aspect) /
                  (2 * Math.max(minimumDepth, dot(lowerPoint, gaze)) * tanH)
            : maxY;
        const hfov = (2 * Math.atan(tanH)) / radians;
        const pose: CameraPose = {
            ...fallback,
            position,
            // Keep the subject distance even for close-ups; only guard a degenerate ray.
            lookAt: add(position, mul(gaze, Math.max(distance, 1e-6))),
            up: yAxis,
            hfov,
            fov: vfov(hfov, recipe.aspect),
        };
        const currentOrientation = orientation(pose);
        const angularError = previousOrientation
            ? (2 *
                  Math.acos(
                      clamp(Math.abs(dotQuaternion(previousOrientation, currentOrientation)), 0, 1)
                  )) /
              angularStep
            : 0;
        // Squared residuals must equal the agreed *linear* weighted objective.
        // Visibility is screened independently, never traded for a lower soft score.
        const errors = [
            (weights.composition * Math.abs((minX + maxX) / 2 - cx)) / policy.centerTolerance,
            (weights.headroom * Math.abs(minY - top)) / policy.topTolerance,
            weights.shotScale *
                (boneScope
                    ? Math.abs(scopeBottom - minY - scopeHeight) / policy.topTolerance
                    : fixedLens
                    ? 0
                    : Math.abs(Math.log(actualArea / area)) / policy.logAreaTolerance),
            (weights.templateLens * Math.abs(logLens - nominal)) / policy.logLensTolerance,
            weights.continuity * angularError,
            options.previous
                ? (weights.continuity * Math.abs(logLens - previousLens)) / lensStep
                : 0,
        ];
        const depthErrors = points.map(
            (p) => (100 * Math.max(0, minimumDepth - p.depth)) / minimumDepth
        );
        const visibilityErrors = [
            50 * Math.max(0, policy.edgeMargin / 2 - minX),
            50 * Math.max(0, maxX - 1 + policy.edgeMargin / 2),
            50 * Math.max(0, policy.edgeMargin / 2 - minY),
            lowerPoint ? 0 : 50 * Math.max(0, maxY - 1 + policy.edgeMargin / 2),
            // Keep all eight depth residuals and their original weight in the solver.
            ...(relative.length === 1 ? new Array<number>(8).fill(depthErrors[0]) : depthErrors),
        ];
        const residual = [...errors.map((error) => Math.sqrt(error)), ...visibilityErrors];
        const visible = points.every(
            (p) =>
                p.depth > minimumDepth &&
                p.x >= policy.edgeMargin / 2 &&
                p.x <= 1 - policy.edgeMargin / 2 &&
                p.y >= policy.edgeMargin / 2 &&
                (!!lowerPoint || p.y <= 1 - policy.edgeMargin / 2)
        );
        return {
            values,
            errors,
            residual,
            cost: residual.reduce((sum, r) => sum + r * r, 0),
            pose,
            visible,
            area: actualArea,
            height: scopeBottom - minY,
        };
    };
    const seed = (pose: CameraPose) => {
        const d = sub(pose.lookAt, pose.position);
        const v = length(d) > 1e-8 ? unit(d) : forward;
        return [
            Math.atan2(dot(v, right), dot(v, forward)),
            Math.asin(clamp(dot(v, up), -1, 1)),
            Math.log(
                clamp(Math.tan(((pose.hfov ?? horizontalFov) * radians) / 2), range.min, range.max)
            ),
        ];
    };
    const seeds = [
        [0, 0, nominal],
        [0, 0, Math.log(range.max)],
        // Start near the requested scale as well, so distant overhead subjects
        // do not trap the orientation/lens solve at an excessively wide lens.
        ...(!fixedLens
            ? [
                  [
                      0,
                      0,
                      clamp(
                          nominal +
                              (boneScope
                                  ? Math.log(evaluate([0, 0, nominal]).height / scopeHeight)
                                  : 0.5 * Math.log(evaluate([0, 0, nominal]).area / area)),
                          Math.log(range.min),
                          Math.log(range.max)
                      ),
                  ],
              ]
            : []),
        ...(options.previous ? [seed(options.previous)] : []),
    ];
    let best = evaluate(seeds[0]);
    let feasible: typeof best | undefined;
    const retain = (candidate: typeof best) => {
        if (candidate.cost < best.cost) best = candidate;
        if (candidate.visible && (!feasible || candidate.cost < feasible.cost))
            feasible = candidate;
    };
    // For region fitting, retain the previous solution while it is within all
    // tolerances. Re-evaluate its upright basis and lens at the current position;
    // returning the old pose would hide drift and introduce roll during motion.
    // Point-only tracking and authored zoom need their continuous solve.
    if (options.previous && !options.aimOnly && rules.focalLength.definition.mode === 'FIXED') {
        const held = evaluate(seed(options.previous));
        if (
            held.visible &&
            held.errors.every(
                (error, i) =>
                    error <=
                    [
                        weights.composition,
                        weights.headroom,
                        weights.shotScale,
                        weights.templateLens,
                        weights.continuity,
                        weights.continuity,
                    ][i]
            )
        )
            return {
                pose: framingClips(held.pose, target, recipe.aspect),
                satisfied: true,
                issues: [],
            };
    }
    // Only relax a fixed lens if no visible composition exists at its authored FOV.
    for (const relaxLens of options.aimOnly ? [false] : fixedLens ? [false, true] : [true]) {
        allowLensCorrection = relaxLens;
        if (relaxLens && fixedLens) best = evaluate(seeds[0]);
        // A fixed lens normalizes the nominal/wide seeds to the same input.
        // Its solve is deterministic, so repeating that search adds no candidates.
        for (const initial of distinctSeeds(seeds, evaluate)) {
            let current = initial;
            retain(current);
            for (let iteration = 0; iteration < 24; iteration++) {
                const epsilon = 1e-4;
                const derivatives = [0, 1, 2].map((axis) => {
                    // Perturbing a locked lens cannot change any residual.
                    if (axis === 2 && !allowLensCorrection) return current.residual.map(() => 0);
                    const input = [...current.values];
                    input[axis] += epsilon;
                    if (axis === 2 && input[axis] > Math.log(range.max))
                        input[axis] = current.values[axis] - epsilon;
                    const step = input[axis] - current.values[axis];
                    return evaluate(input).residual.map((r, i) => (r - current.residual[i]) / step);
                });
                const matrix = derivatives.map((a, i) =>
                    derivatives.map((b, j) =>
                        a.reduce((sum, v, k) => sum + v * b[k], i === j ? 0.1 : 0)
                    )
                );
                const gradient = derivatives.map((d) =>
                    d.reduce((sum, v, k) => sum + v * current.residual[k], 0)
                );
                const step = solveSystem(matrix, gradient).map((v) => clamp(v, -0.3, 0.3));
                let accepted = false;
                for (let damping = 1; damping >= 1 / 64; damping /= 2) {
                    const candidate = evaluate(current.values.map((v, i) => v - step[i] * damping));
                    retain(candidate);
                    // Approach the visible boundary instead of jumping past it and
                    // falling back to a centered seed when a fixed lens is tight.
                    if (fixedLens && current.visible && !candidate.visible) continue;
                    if (candidate.cost < current.cost - 1e-9) {
                        current = candidate;
                        accepted = true;
                        break;
                    }
                }
                if (!accepted || Math.hypot(...step) < 1e-6) break;
            }
        }
        if (feasible) break;
    }
    // Absolute errors have corners and coupled lens/pitch optima. A simplex
    // search polishes each opening seed without differentiating those corners.
    if (!options.aimOnly) {
        polishFraming(
            [best.values, ...(feasible ? [feasible.values] : []), ...seeds],
            allowLensCorrection ? 3 : 2,
            evaluate,
            retain
        );
    }
    const selected = feasible ?? best;
    const projected = framingProjection(selected.pose, framingTarget, recipe.aspect);
    const issues = feasible ? [] : ['visibility'];
    if (
        !validLens ||
        area !== rules.shotScale.definition.subjectAreaRatio ||
        cx !== rules.composition.definition.subjectCenterXRatio ||
        top !== rules.shotScale.definition.subjectTopOffsetRatio
    )
        issues.push('invalid-preferences');
    if (
        Math.abs((projected.left + projected.right) / 2 - cx) > policy.centerTolerance ||
        Math.abs(projected.top - top) > policy.topTolerance
    )
        issues.push('composition');
    const projectedBottom = lowerJoint
        ? framingProjection(
              selected.pose,
              { ...target, framingBounds: { min: lowerJoint, max: lowerJoint } },
              recipe.aspect
          ).bottom
        : projected.bottom;
    if (boneScope && Math.abs(projectedBottom - projected.top - scopeHeight) > policy.topTolerance)
        issues.push('bone-scope');
    if (
        !options.aimOnly &&
        !boneScope &&
        Math.abs(
            Math.log(
                Math.max(
                    1e-10,
                    (projected.right - projected.left) * (projected.bottom - projected.top)
                ) / area
            )
        ) > policy.logAreaTolerance
    )
        issues.push('shot-scale');
    if (
        Math.abs(selected.values[2] - nominal) > policy.logLensTolerance ||
        Math.tan((horizontalFov * radians) / 2) > range.max
    )
        issues.push('focal-range');
    return {
        pose: framingClips(selected.pose, target, recipe.aspect),
        satisfied: !!feasible,
        issues,
    };
}

/** Distance is a last resort for visibility, never for small composition errors. */
export function fitShotFramingResult(
    position: Vector,
    target: TargetSnapshot,
    recipe: ShotRecipe,
    fallback: CameraPose,
    horizontalFov?: number,
    options: FramingOptions = {}
): FramingResult {
    const fixed = solveShotFraming(
        position,
        target,
        recipe,
        fallback,
        horizontalFov,
        options
    );
    if (fixed.satisfied) return fixed;
    const center = targetCenter(target),
        ray = sub(position, center),
        distance = length(ray);
    if (distance < 1e-8) return { ...fixed, issues: ['coincident-target', 'visibility'] };
    const bounds = target.referenceBounds ?? target.bounds;
    const height = Math.max(0.01, bounds.max.z - bounds.min.z);
    const maxCorrection = policy.maxDistanceInHeights * height;
    const candidates: { correction: number; result: FramingResult }[] = [];
    for (const direction of [-1, 1]) {
        let failed = 0;
        const limit = direction < 0 ? Math.min(maxCorrection, distance * 0.95) : maxCorrection;
        for (let i = 1; i <= 12; i++) {
            let correction = limit * (i / 12) ** 2;
            const at = (amount: number) => add(position, mul(ray, (direction * amount) / distance));
            let candidate = solveShotFraming(
                at(correction),
                target,
                recipe,
                fallback,
                horizontalFov,
                options
            );
            if (!candidate.satisfied) {
                failed = correction;
                continue;
            }
            for (let j = 0; j < 10; j++) {
                const middle = (failed + correction) / 2;
                const fitted = solveShotFraming(
                    at(middle),
                    target,
                    recipe,
                    fallback,
                    horizontalFov,
                    options
                );
                if (fitted.satisfied) {
                    correction = middle;
                    candidate = fitted;
                } else failed = middle;
            }
            candidates.push({ correction, result: candidate });
            break;
        }
    }
    candidates.sort((a, b) => a.correction - b.correction);
    if (candidates.length) return candidates[0].result;
    return { ...fixed, issues: ['visibility', 'distance-limit'] };
}
function dotQuaternion(a: readonly number[], b: readonly number[]) {
    return a.reduce((sum, value, index) => sum + value * b[index], 0);
}
