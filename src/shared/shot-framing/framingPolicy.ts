import { radians } from './geometry';

/** Visibility is screened before this linear, normalized objective is scored. */
export const FRAMING_WEIGHTS = {
    composition: 1,
    headroom: 1,
    shotScale: 1,
    continuity: 0.5,
    templateLens: 0.15,
} as const;

/** Frontend defaults; all template framing and safety paths use the same limits. */
export const FRAMING_POLICY = {
    minHorizontalFov: 5,
    maxHorizontalFov: 120,
    maxVerticalFov: 120,
    edgeMargin: 0.02,
    centerTolerance: 0.03,
    topTolerance: 0.04,
    logAreaTolerance: 0.35,
    logLensTolerance: 0.35,
    maxAngularSpeed: 180, // degrees/second
    maxLogLensSpeed: Math.log(4), // tan(HFOV/2) changes by at most 4x/second
    maxDistanceInHeights: 4,
    maxDistanceSpeedInHeights: 2, // corrective motion only, never authored motion
    sampleRate: 60,
} as const;
export const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));
export function framingLensRange(aspect: number) {
    const min = Math.tan((FRAMING_POLICY.minHorizontalFov * radians) / 2);
    const max = Math.min(
        Math.tan((FRAMING_POLICY.maxHorizontalFov * radians) / 2),
        Math.tan((FRAMING_POLICY.maxVerticalFov * radians) / 2) * aspect
    );
    return { min: Math.min(min, max), max };
}
