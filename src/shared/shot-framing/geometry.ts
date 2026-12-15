import type { CameraPose, Vector } from './types';
import type { Box } from './types';
export type Quaternion = [number, number, number, number];
export const add = (a: Vector, b: Vector): Vector => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const mul = (a: Vector, n: number): Vector => ({ x: a.x * n, y: a.y * n, z: a.z * n });
export const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vector, b: Vector): Vector => ({
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
});
export const length = (a: Vector) => Math.hypot(a.x, a.y, a.z);
export const unit = (a: Vector): Vector => {
    const n = length(a);
    if (n < 1e-10) throw new Error('Invalid camera direction');
    return mul(a, 1 / n);
};
export const radians = Math.PI / 180;
export const vfov = (hfov: number, aspect: number) =>
    (2 * Math.atan(Math.tan((hfov * radians) / 2) / aspect)) / radians;
export const hfov = (vertical: number, aspect: number) =>
    (2 * Math.atan(Math.tan((vertical * radians) / 2) * aspect)) / radians;
export const corners = (box: Box) =>
    [box.min.x, box.max.x].flatMap((x) =>
        [box.min.y, box.max.y].flatMap((y) => [box.min.z, box.max.z].map((z) => ({ x, y, z })))
    );
export function rotate(p: Vector, q: Quaternion): Vector {
    const v = { x: q[0], y: q[1], z: q[2] };
    return add(p, add(mul(cross(v, p), 2 * q[3]), mul(cross(v, cross(v, p)), 2)));
}
export function orientation(pose: CameraPose): Quaternion {
    const z = unit(sub(pose.position, pose.lookAt));
    let x = cross(pose.up, z);
    if (length(x) < 1e-8)
        x = cross(Math.abs(z.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }, z);
    x = unit(x);
    const y = cross(z, x);
    const trace = x.x + y.y + z.z;
    let q: Quaternion;
    if (trace > 0) {
        const s = 2 * Math.sqrt(trace + 1);
        q = [(y.z - z.y) / s, (z.x - x.z) / s, (x.y - y.x) / s, s / 4];
    } else if (x.x > y.y && x.x > z.z) {
        const s = 2 * Math.sqrt(1 + x.x - y.y - z.z);
        q = [s / 4, (y.x + x.y) / s, (z.x + x.z) / s, (y.z - z.y) / s];
    } else if (y.y > z.z) {
        const s = 2 * Math.sqrt(1 + y.y - x.x - z.z);
        q = [(y.x + x.y) / s, s / 4, (z.y + y.z) / s, (z.x - x.z) / s];
    } else {
        const s = 2 * Math.sqrt(1 + z.z - x.x - y.y);
        q = [(z.x + x.z) / s, (z.y + y.z) / s, s / 4, (x.y - y.x) / s];
    }
    return q;
}
export function slerp(a: Quaternion, input: Quaternion, u: number): Quaternion {
    let b = [...input] as Quaternion;
    let d = a.reduce((sum, v, i) => sum + v * b[i], 0);
    // Resolve the 180-degree ambiguity deterministically.
    if (d < -1e-12 || (Math.abs(d) <= 1e-12 && (b.find((v) => Math.abs(v) > 1e-12) ?? 1) < 0)) {
        b = b.map((v) => -v) as Quaternion;
        d = -d;
    }
    if (d > 0.9995) {
        const q = a.map((v, i) => v + (b[i] - v) * u) as Quaternion;
        const n = Math.hypot(...q);
        return q.map((v) => v / n) as Quaternion;
    }
    const theta = Math.acos(Math.max(-1, Math.min(1, d)));
    return a.map(
        (v, i) => (v * Math.sin((1 - u) * theta) + b[i] * Math.sin(u * theta)) / Math.sin(theta)
    ) as Quaternion;
}
/** Rotating the optical axis must not reset the camera's focus distance. */
export function withOrientation(
    pose: CameraPose,
    q: Quaternion,
    distance = length(sub(pose.lookAt, pose.position))
): CameraPose {
    return {
        ...pose,
        lookAt: add(pose.position, mul(rotate({ x: 0, y: 0, z: -1 }, q), distance)),
        up: rotate({ x: 0, y: 1, z: 0 }, q),
    };
}
