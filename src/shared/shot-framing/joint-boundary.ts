import type { Vector as MotionVector } from './types';

const bonePart = (name: string) =>
    name
        .replace(/^.*:/, '')
        .replace(/^mixamorig/i, '')
        .toLowerCase();

/** Central upper-body selections end at their lowest selected joint, not at
 * vertices that happen to be weighted to it. Explicit limbs retain skin bounds. */
export function usesJointFramingBoundary(names: readonly string[]): boolean {
    const parts = names.map(bonePart);
    return (
        parts.some((name) => /^(neck|spine\d*|chest|upperchest|hips|pelvis)$/.test(name)) &&
        parts.every((name) => /^(head|neck|spine\d*|chest|upperchest|hips|pelvis)$/.test(name))
    );
}

export function jointFramingBoundary(
    names: readonly string[],
    joints: ReadonlyMap<string, MotionVector>
): MotionVector | undefined {
    if (!usesJointFramingBoundary(names)) return undefined;
    const levels = [/^(hips|pelvis)$/, /^(spine\d*|chest|upperchest)$/, /^neck$/];
    const level = levels.find((pattern) => names.some((name) => pattern.test(bonePart(name))))!;
    const points = names
        .filter((name) => level.test(bonePart(name)))
        .map((name) => joints.get(name));
    if (points.some((point) => !point || !Object.values(point).every(Number.isFinite)))
        return undefined;
    const lowest = points.reduce<MotionVector | undefined>(
        (lowest, point) => (!lowest || point!.z < lowest.z ? point : lowest),
        undefined
    );
    if (!lowest || !level.test('neck')) return lowest;
    // Keep the shoulder line for head/neck shots. Arm roots, when available,
    // describe the shoulder contour more closely than the medial clavicles.
    const shoulder = (side: string) =>
        [...joints].find(([name]) => bonePart(name) === `${side}arm`)?.[1] ??
        [...joints].find(([name]) => bonePart(name) === `${side}shoulder`)?.[1];
    const left = shoulder('left');
    const right = shoulder('right');
    if (
        !left ||
        !right ||
        ![...Object.values(left), ...Object.values(right)].every(Number.isFinite)
    )
        return lowest;
    return { ...lowest, z: Math.min(lowest.z, left.z, right.z) };
}
