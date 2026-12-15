import type { CameraPose, Vector } from './types';
import type { ShotRecipe, TargetSampler, TargetSnapshot } from './types';
import {
    add,
    cross,
    dot,
    hfov as horizontalFov,
    length,
    mul,
    orientation,
    radians,
    slerp,
    sub,
    unit,
    vfov,
    withOrientation,
} from './geometry';
import { targetCenter } from './lookAtFraming';
import { guardTracking, trackingPoint } from './trackingFraming';
import { clamp, FRAMING_POLICY as policy, framingLensRange } from './framingPolicy';
import {
    fitShotFramingResult,
    framingClips,
    framingVisible,
    framingProjection,
} from './shotFraming';

/** Compile chronologically once; arbitrary-time reads never mutate the solver history. */
export function framingSequence(
    startMs: number,
    durationMs: number,
    positionAt: (timeMs: number) => Vector,
    targetAt: (timeMs: number) => TargetSnapshot,
    recipe: ShotRecipe,
    fallback: CameraPose,
    settings: {
        initialPose?: CameraPose;
        endPose?: CameraPose;
        lensAt?: (time: number) => number;
        preserveFocalLength?: boolean;
        aimOnly?: boolean;
        visibilityTargetAt?: (time: number) => TargetSnapshot;
    } = {}
): (time: number) => CameraPose {
    if (
        !Number.isSafeInteger(startMs) ||
        startMs < 0 ||
        !Number.isSafeInteger(durationMs) ||
        durationMs <= 0
    )
        throw new Error('Invalid framing interval');
    const nodes: { time: number; pose: CameraPose; correction: number; settled: boolean }[] = [];
    const issues = new Set<string>();
    const focal = recipe.template.rules.focalLength.definition;
    const lensAt =
        settings.lensAt ??
        ((time: number) =>
            focal.startHfov + ((focal.endHfov - focal.startHfov) * (time - startMs)) / durationMs);
    const count = Math.min(
        durationMs,
        Math.max(1, Math.ceil((durationMs * policy.sampleRate) / 1000))
    );
    let previousKey = '';
    const range = framingLensRange(recipe.aspect);
    const endpoint = (pose: CameraPose | undefined) => {
        if (!pose) return undefined;
        const original = pose.hfov ?? horizontalFov(pose.fov, recipe.aspect);
        const hfov =
            (2 * Math.atan(clamp(Math.tan((original * radians) / 2), range.min, range.max))) /
            radians;
        if (Math.abs(hfov - original) > 1e-8) issues.add('endpoint-focal-range');
        return {
            ...pose,
            hfov: Math.abs(hfov - original) < 1e-8 ? original : hfov,
            fov: vfov(hfov, recipe.aspect),
        };
    };
    settings = {
        ...settings,
        initialPose: endpoint(settings.initialPose),
        endPose: endpoint(settings.endPose),
    };
    const firstTarget = targetAt(startMs);
    const body = firstTarget.referenceBounds ?? firstTarget.bounds;
    const height = Math.max(0.01, body.max.z - body.min.z);
    // At a vertical opening, use the next viewing ray to resolve the heading
    // before playback starts, including when the subject walks out from below.
    const nextTime = startMs + Math.round(durationMs / count);
    const nextDirection = sub(targetCenter(targetAt(nextTime)), positionAt(nextTime));
    const nextHorizon = cross(nextDirection, { x: 0, y: 0, z: 1 });
    const initialRight =
        length(nextHorizon) > Math.max(1e-8, length(nextDirection) * 1e-6)
            ? unit(nextHorizon)
            : undefined;
    for (let index = 0; index <= count; index++) {
        const time = startMs + Math.round((durationMs * index) / count);
        const subject = targetAt(time),
            position = positionAt(time),
            center = targetCenter(subject);
        if (subject.framingFallback) issues.add(subject.framingFallback);
        const ray = sub(position, center),
            distance = length(ray);
        const previous = nodes[nodes.length - 1];
        const deltaSeconds = previous ? (time - previous.time) / 1000 : 0;
        const key = JSON.stringify([
            Object.values(sub(position, subject.position)).map(
                (value) => Math.round(value * 1e9) / 1e9
            ),
            subject.bounds,
            subject.framingBounds,
            subject.orientation,
            lensAt(time),
        ]);
        let pose: CameraPose;
        let correction = 0;
        if ((index === 0 && settings.initialPose) || (index === count && settings.endPose)) {
            pose = (index === 0 ? settings.initialPose : settings.endPose)!;
            correction = distance > 1e-8 ? dot(sub(pose.position, position), unit(ray)) : 0;
        } else if (previous?.settled && key === previousKey) {
            correction = previous.correction;
            const nextPosition =
                distance > 1e-8 ? add(position, mul(ray, correction / distance)) : position;
            const shift = sub(nextPosition, previous.pose.position);
            pose = {
                ...previous.pose,
                position: nextPosition,
                lookAt: add(previous.pose.lookAt, shift),
            };
        } else {
            const result = fitShotFramingResult(
                position,
                subject,
                recipe,
                previous?.pose ?? fallback,
                lensAt(time),
                {
                    initialWeight: Math.exp(-(time - startMs) / 300),
                    previous: previous?.pose,
                    initialRight,
                    deltaSeconds,
                    preserveFocalLength: settings.preserveFocalLength,
                    aimOnly: settings.aimOnly,
                }
            );
            result.issues.forEach((issue) => issues.add(issue));
            correction = distance > 1e-8 ? dot(sub(result.pose.position, position), unit(ray)) : 0;
            const lower = -Math.min(distance * 0.95, policy.maxDistanceInHeights * height);
            const upper = policy.maxDistanceInHeights * height;
            if (previous && distance > 1e-8) {
                const lastOffset = sub(previous.pose.position, positionAt(previous.time));
                const projection = dot(lastOffset, unit(ray));
                const perpendicularSquared = Math.max(
                    0,
                    dot(lastOffset, lastOffset) - projection * projection
                );
                const maximumStep = policy.maxDistanceSpeedInHeights * height * deltaSeconds;
                const halfInterval = Math.sqrt(
                    Math.max(0, maximumStep * maximumStep - perpendicularSquared)
                );
                const lo = Math.max(lower, projection - halfInterval),
                    hi = Math.min(upper, projection + halfInterval);
                if (perpendicularSquared <= maximumStep * maximumStep && lo <= hi)
                    correction = clamp(correction, lo, hi);
                else {
                    correction = clamp(projection, lower, upper);
                    issues.add('distance-speed-limit');
                }
            }
            correction = clamp(correction, lower, upper);
            const nextPosition =
                distance > 1e-8 ? add(position, mul(ray, correction / distance)) : position;
            const shift = sub(nextPosition, result.pose.position);
            pose = {
                ...result.pose,
                position: nextPosition,
                lookAt: add(result.pose.lookAt, shift),
            };
            if (previous) {
                const from = orientation(previous.pose),
                    to = orientation(pose);
                const angle =
                    2 *
                    Math.acos(
                        clamp(Math.abs(from.reduce((sum, v, i) => sum + v * to[i], 0)), 0, 1)
                    );
                const allowed = policy.maxAngularSpeed * radians * deltaSeconds;
                if (angle > allowed) pose = withOrientation(pose, slerp(from, to, allowed / angle));
                const previousLens = Math.log(Math.tan((previous.pose.hfov! * radians) / 2));
                const logLens = clamp(
                    Math.log(Math.tan((pose.hfov! * radians) / 2)),
                    previousLens - policy.maxLogLensSpeed * deltaSeconds,
                    previousLens + policy.maxLogLensSpeed * deltaSeconds
                );
                const hfov =
                    (2 * Math.atan(clamp(Math.exp(logLens), range.min, range.max))) / radians;
                pose = { ...pose, hfov, fov: vfov(hfov, recipe.aspect) };
            }
        }
        // Reserve enough angular/lens travel to meet a continuous transition's
        // endpoint. This avoids a last-sample snap when compositions differ.
        if (settings.endPose && index > 0 && index < count) {
            const remaining = (startMs + durationMs - time) / 1000;
            const endCorrectionLimit = policy.maxDistanceSpeedInHeights * height * remaining;
            const reachableCorrection = clamp(correction, -endCorrectionLimit, endCorrectionLimit);
            if (reachableCorrection !== correction && distance > 1e-8) {
                const nextPosition = add(position, mul(ray, reachableCorrection / distance));
                pose = {
                    ...pose,
                    position: nextPosition,
                    lookAt: add(pose.lookAt, sub(nextPosition, pose.position)),
                };
                correction = reachableCorrection;
            }
            const q = orientation(pose),
                end = orientation(settings.endPose);
            const angle =
                2 * Math.acos(clamp(Math.abs(q.reduce((sum, v, i) => sum + v * end[i], 0)), 0, 1));
            const available = policy.maxAngularSpeed * radians * remaining;
            if (angle > available)
                pose = withOrientation(pose, slerp(q, end, (angle - available) / angle));
            // Projection toward the endpoint can leave the previous frame's
            // angular-speed ball. A step on their geodesic satisfies both when
            // the endpoint is reachable in the remaining time.
            if (previous) {
                const from = orientation(previous.pose);
                const current = orientation(pose);
                const stepAngle =
                    2 * Math.acos(clamp(Math.abs(dotQuaternion(from, current)), 0, 1));
                const endAngle = 2 * Math.acos(clamp(Math.abs(dotQuaternion(from, end)), 0, 1));
                const allowed = policy.maxAngularSpeed * radians * deltaSeconds;
                if (stepAngle > allowed + 1e-8 && endAngle <= allowed + available + 1e-8)
                    pose = withOrientation(
                        pose,
                        slerp(from, end, Math.min(1, allowed / Math.max(endAngle, 1e-8)))
                    );
            }
            const endLens = Math.log(Math.tan((settings.endPose.hfov! * radians) / 2));
            const lens = clamp(
                Math.log(Math.tan((pose.hfov! * radians) / 2)),
                endLens - policy.maxLogLensSpeed * remaining,
                endLens + policy.maxLogLensSpeed * remaining
            );
            const hfov = (2 * Math.atan(clamp(Math.exp(lens), range.min, range.max))) / radians;
            pose = { ...pose, hfov, fov: vfov(hfov, recipe.aspect) };
        }
        if (settings.visibilityTargetAt && index > 0 && !(index === count && settings.endPose)) {
            pose = guardTracking(pose, settings.visibilityTargetAt(time), recipe.aspect);
            correction = distance > 1e-8 ? dot(sub(pose.position, position), unit(ray)) : 0;
        }
        pose = framingClips(pose, subject, recipe.aspect);
        if (!framingVisible(pose, subject, recipe.aspect)) issues.add('visibility-or-rate-limit');
        const previousAngle = previous
            ? (2 *
                  Math.acos(
                      clamp(
                          Math.abs(
                              orientation(previous.pose).reduce(
                                  (sum, value, i) => sum + value * orientation(pose)[i],
                                  0
                              )
                          ),
                          0,
                          1
                      )
                  )) /
              radians
            : 0;
        if (previous) {
            if (previousAngle > policy.maxAngularSpeed * deltaSeconds + 1e-5)
                issues.add('angular-speed-limit');
            const lensChange = Math.abs(
                Math.log(
                    Math.tan((pose.hfov! * radians) / 2) /
                        Math.tan((previous.pose.hfov! * radians) / 2)
                )
            );
            if (lensChange > policy.maxLogLensSpeed * deltaSeconds + 1e-8)
                issues.add('lens-speed-limit');
            const offset = sub(pose.position, position);
            const lastOffset = sub(previous.pose.position, positionAt(previous.time));
            if (
                length(sub(offset, lastOffset)) >
                policy.maxDistanceSpeedInHeights * height * deltaSeconds + 1e-8
            )
                issues.add('distance-speed-limit');
        }
        const settled =
            !previous ||
            (previousAngle < 0.05 &&
                Math.abs(pose.hfov! - previous.pose.hfov!) < 0.005 &&
                Math.abs(correction - previous.correction) < 1e-5);
        nodes.push({ time, pose, correction, settled });
        previousKey = key;
    }
    if (issues.size)
        console.warn('[运镜] 当前约束无法同时满足，保留有界取景并记录未满足项', {
            templateId: recipe.template.id,
            targetObjectId: recipe.targetObjectId,
            issues: [...issues],
        });
    return (time: number): CameraPose => {
        let lo = 0,
            hi = nodes.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (nodes[mid].time <= time) lo = mid + 1;
            else hi = mid;
        }
        const left = nodes[Math.max(0, lo - 1)],
            right = nodes[Math.min(count, lo)];
        if (left === right || Math.abs(time - left.time) < 1e-8) return left.pose;
        const u = (time - left.time) / (right.time - left.time);
        const subject = targetAt(time),
            position = positionAt(time),
            ray = sub(position, targetCenter(subject)),
            distance = length(ray);
        const correction = clamp(
            left.correction + (right.correction - left.correction) * u,
            -Math.min(distance * 0.95, policy.maxDistanceInHeights * height),
            policy.maxDistanceInHeights * height
        );
        const nextPosition =
            distance > 1e-8 ? add(position, mul(ray, correction / distance)) : position;
        const leftLens = Math.log(Math.tan((left.pose.hfov! * radians) / 2));
        const rightLens = Math.log(Math.tan((right.pose.hfov! * radians) / 2));
        const hfov = (2 * Math.atan(Math.exp(leftLens + (rightLens - leftLens) * u))) / radians;
        const shift = sub(nextPosition, left.pose.position);
        const pose = withOrientation(
            {
                ...left.pose,
                position: nextPosition,
                lookAt: add(left.pose.lookAt, shift),
                hfov,
                fov: vfov(hfov, recipe.aspect),
                near: left.pose.near + (right.pose.near - left.pose.near) * u,
                far: left.pose.far + (right.pose.far - left.pose.far) * u,
            },
            slerp(orientation(left.pose), orientation(right.pose), u),
            length(sub(left.pose.lookAt, left.pose.position)) * (1 - u) +
                length(sub(right.pose.lookAt, right.pose.position)) * u
        );
        return framingClips(
            settings.visibilityTargetAt
                ? guardTracking(pose, settings.visibilityTargetAt(time), recipe.aspect)
                : pose,
            subject,
            recipe.aspect
        );
    };
}

function dotQuaternion(a: readonly number[], b: readonly number[]) {
    return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

/** Bones fit the opening only. Later motion keeps that framing anchor and lens
 * relationship, allowing the authored path/zoom to change the visible region. */
export function openingFramingSequence(
    {
        startMs,
        durationMs,
        positionAt,
        targetAt,
        recipe,
        fallback,
    }: {
        startMs: number;
        durationMs: number;
        positionAt: (time: number) => Vector;
        targetAt: TargetSampler;
        recipe: ShotRecipe;
        fallback: CameraPose;
    }
): (time: number) => CameraPose {
    const firstTarget = targetAt(startMs);
    const nextTime =
        startMs + Math.min(durationMs, Math.max(1, Math.round(1000 / policy.sampleRate)));
    const nextDirection = sub(targetCenter(targetAt(nextTime)), positionAt(nextTime));
    const nextHorizon = cross(nextDirection, { x: 0, y: 0, z: 1 });
    const first = fitShotFramingResult(
        positionAt(startMs),
        firstTarget,
        recipe,
        fallback,
        undefined,
        {
            initialRight:
                length(nextHorizon) > Math.max(1e-8, length(nextDirection) * 1e-6)
                    ? unit(nextHorizon)
                    : undefined,
        }
    );
    if (first.issues.length)
        console.warn('[运镜] 首帧取景存在未满足项', {
            templateId: recipe.template.id,
            issues: first.issues,
        });
    const anchor = trackingPoint(firstTarget);
    const tracked = (time: number): TargetSnapshot => {
        const target = targetAt(time, false);
        // A missing landmark retains the opening reference; skin changes alone
        // must not cause repeated fitting of the selected body extent.
        const point = target.trackingPoint ?? anchor;
        return { ...target, framingBounds: { min: point, max: point } };
    };
    const projection = framingProjection(first.pose, tracked(startMs), recipe.aspect);
    const rules = recipe.template.rules;
    const config: ShotRecipe = {
        ...recipe,
        template: {
            ...recipe.template,
            rules: {
                ...rules,
                composition: {
                    ...rules.composition,
                    definition: {
                        ...rules.composition.definition,
                        subjectCenterXRatio: (projection.left + projection.right) / 2,
                    },
                },
                shotScale: {
                    ...rules.shotScale,
                    definition: {
                        ...rules.shotScale.definition,
                        subjectTopOffsetRatio: projection.top,
                    },
                },
            },
        },
    };
    const focal = rules.focalLength.definition;
    const initialTan = Math.tan((first.pose.hfov! * radians) / 2);
    const authoredTan = Math.tan((focal.startHfov * radians) / 2);
    const offset = sub(first.pose.position, positionAt(startMs));
    const evaluate = framingSequence(
        startMs,
        durationMs,
        (time) => add(positionAt(time), offset),
        tracked,
        config,
        first.pose,
        {
            initialPose: first.pose,
            aimOnly: true,
            visibilityTargetAt: (time) => ({
                ...targetAt(time, false),
                trackingPoint: tracked(time).framingBounds!.min,
            }),
            lensAt: (time) => {
                const u = (time - startMs) / durationMs;
                const authored = focal.startHfov + (focal.endHfov - focal.startHfov) * u;
                return (
                    (2 *
                        Math.atan(
                            (initialTan * Math.tan((authored * radians) / 2)) / authoredTan
                        )) /
                    radians
                );
            },
        }
    );
    return (time: number) =>
        framingClips(
            evaluate(time),
            { ...targetAt(time, false), framingBounds: undefined },
            recipe.aspect
        );
}
