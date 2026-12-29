// The file uses Z-up. A Studio XYZ Euler rotation becomes XZY in this basis.
// Keep authored degrees (including full turns) for the editor's interpolation.
import { aimed, eye, orientation } from '../shared/camera-geometry';
import { Quat, tuple, Vec3 } from '../shared/spatial-math';
import type { CameraView, Vector3 } from '../shared/project';
import type { CameraBindings, Shot, ShootingCamera } from '../shared/cinematography';
import type { ModelGeometry } from '../shared/modeling';
import type { ObjectKey, ObjectPose, ObjectTrack } from '../shared/object-animation';

export type Direction = 'save' | 'load';
function checkedVector(values: Vector3): Vector3 {
  if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite))
    throw new Error('Expected three finite scene coordinates');
  return values;
}

export function vector(values: Vector3, direction: Direction): Vector3 {
  const [x, y, z] = checkedVector(values);
  return direction === 'save' ? [x, -z || 0, y] : [x, z, -y || 0];
}

export function dimensions(values: Vector3 | undefined): Vector3 {
  if (!values) throw new Error('Missing primitive scale');
  const [x, y, z] = checkedVector(values);
  return [x, z, y];
}

export function geometry(g: Exclude<ModelGeometry, { kind: 'primitive' }>, direction: Direction): Exclude<ModelGeometry, { kind: 'primitive' }> {
  switch (g.kind) {
    // Named intrinsic dimensions are independent of the file's coordinate basis.
    case 'counterbored-plate': case 'cross-bored-shell': case 'u-slot': case 'turned-body': case 'torus': case 'rounded-box': return { ...g };
    case 'cad-panel': case 'script-mesh': {
      const convert = (values: number[]) => {
        const result: number[] = [];
        for (let i = 0; i < values.length; i += 3) {
          result.push(...vector([values[i], values[i + 1], values[i + 2]], direction));
        }
        return result;
      };
      const positions = convert(g.positions);
      if (g.kind === 'cad-panel') return { ...g, positions, normals: convert(g.normals) };
      return g.normals ? { ...g, positions, normals: convert(g.normals) } : { ...g, positions };
    }
    case 'tube': return { ...g, path: g.path.map(k => ({ ...k, at: vector(k.at, direction) })) };
    case 'blade': return { ...g, path: g.path.map(p => vector(p, direction)) };
    case 'loft': return { ...g, rings: g.rings.map(r => ({ ...r, outline: r.outline.map(p => {
      if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) throw new Error('Invalid loft outline');
      return [p[0], -p[1] || 0];
    }) })) };
    default: throw new Error('Unknown mesh generator');
  }
}

// IDs are scoped independently in the editor. Escape each component so arbitrary
// object, part, action and camera names cannot collide in the shared block tables.
export function ref(kind: string, ...ids: string[]) {
  return [kind, ...ids.map(id => id.replaceAll('~', '~0').replaceAll('/', '~1'))].join('/');
}

export function localId(reference: string, kind: string, owner?: string) {
  const prefix = (owner === undefined ? kind : ref(kind, owner)) + '/';
  if (!reference.startsWith(prefix)) throw new Error('Invalid ' + kind + ' reference: ' + reference);
  const id = reference.slice(prefix.length);
  if (!id || id.includes('/') || /~(?![01])/.test(id)) throw new Error('Invalid block ID: ' + reference);
  return id.replaceAll('~1', '/').replaceAll('~0', '~');
}

function id(value: string, kind: string, direction: Direction, owner?: string) {
  if (direction === 'load') return localId(value, kind, owner);
  return owner === undefined ? ref(kind, value) : ref(kind, owner, value);
}

function view(v: CameraView, d: Direction): CameraView {
  return { ...v, target: vector(v.target, d), ...(v.up && { up: vector(v.up, d) }) };
}

function bindings(b: CameraBindings, d: Direction): CameraBindings {
  const result: CameraBindings = {};
  if (b.gaze && 'point' in b.gaze) result.gaze = { ...b.gaze, point: vector(b.gaze.point, d) };
  if (b.follow) result.follow = { id: id(b.follow.id, 'object', d), origin: vector(b.follow.origin, d) };
  if (b.lookAt) {
    result.lookAt = id(b.lookAt, 'object', d);
    if (b.lookAtPart) result.lookAtPart = id(b.lookAtPart, 'part', d, d === 'save' ? b.lookAt : result.lookAt);
  }
  return result;
}

export function camera(c: ShootingCamera, d: Direction): ShootingCamera {
  return { ...c, ...bindings(c, d), id: id(c.id, 'camera', d), view: view(c.view, d),
    ...(c.depthOfField?.focusPoint && { depthOfField: { ...c.depthOfField, focusPoint: vector(c.depthOfField.focusPoint, d) } }),
    ...(c.pending && { pending: c.pending.map(k => ({ ...k,
      ...(k.motion && { motion: view(k.motion, d) }), ...(k.framing && { framing: view(k.framing, d) }) })) }) };
}

export function cameraTransform(view: CameraView) {
  const q = orientation(view); // Already expressed in the Z-up inspector frame.
  const rotationQuaternion: [number, number, number, number] = [q.w, q.x, q.y, q.z];
  return { location: vector(eye(view), 'save'), rotationQuaternion };
}

// Preserve the exact authored orbit (including turns and pole orientation) when
// opening our own snapshot. External transform edits take effect at its focus distance.
export function cameraViewFromTransform(authored: CameraView, location: Vector3, rotation: number[]): CameraView {
  const position = vector(location, 'load');
  const length = Array.isArray(rotation) && rotation.length === 4 ? Math.hypot(...rotation) : NaN;
  if (!Number.isFinite(length) || length < 1e-10 || !rotation.every(Number.isFinite))
    throw new Error('Invalid camera quaternion');
  const previous = cameraTransform(authored);
  // Equivalent quaternions can have opposite signs. Compare normalized components
  // to retain small intentional rotations as well as the authored orbit at poles.
  const dot = rotation.reduce((sum, value, i) => sum + value * previous.rotationQuaternion[i], 0);
  const signedLength = dot < 0 ? -length : length;
  if (rotation.every((value, i) => Math.abs(value / signedLength - previous.rotationQuaternion[i]) <= 1e-12)) {
    if (location.every((value, i) => Math.abs(value - previous.location[i]) <=
      8 * Number.EPSILON * Math.max(1, Math.abs(value), Math.abs(previous.location[i])))) return authored;
    const oldPosition = eye(authored);
    const target = authored.target.map((n, i) => n + (position[i] - oldPosition[i])) as Vector3;
    return { ...authored, target };
  }
  const [w, x, y, z] = rotation;
  const q = new Quat(x, y, z, w).normalize();
  const forward = vector(tuple(q.transformVector(Vec3.FORWARD)), 'load');
  const target = position.map((n, i) => n + forward[i] * authored.distance) as Vector3;
  return { ...aimed(authored, position, target), up: vector(tuple(q.transformVector(Vec3.UP)), 'load') };
}

export function shot(s: Shot, d: Direction): Shot {
  return { ...s, ...bindings(s, d), cameraId: id(s.cameraId, 'camera', d),
    ...(s.focusPull && { focusPull: { ...s.focusPull, from: vector(s.focusPull.from, d), to: vector(s.focusPull.to, d) } }),
    ...(s.view && { view: view(s.view, d) }),
    ...(s.source && { source: { ...s.source, ...bindings(s.source, d), ...(s.source.view && { view: view(s.source.view, d) }) } }),
    keys: s.keys.map(k => ({ ...k, view: view(k.view, d),
      ...(k.incoming && { incoming: vector(k.incoming, d) }), ...(k.outgoing && { outgoing: vector(k.outgoing, d) }) })),
    ...(s.parameterKeys && { parameterKeys: s.parameterKeys.map(({ y, z, ...k }) => ({ ...k,
      ...(z !== undefined && { y: d === 'save' ? -z || 0 : z }),
      ...(y !== undefined && { z: d === 'save' ? y : -y || 0 }) })) }) };
}

function pose<T extends ObjectPose>(value: T, d: Direction): T {
  return { ...value, position: vector(value.position, d), rotation: vector(value.rotation, d),
    ...(value.scale && { scale: dimensions(value.scale) }) };
}

export function poseKeys(keys: ObjectKey[], d: Direction): ObjectKey[] {
  return keys.map(key => pose(key, d));
}

export function track(t: ObjectTrack, d: Direction): ObjectTrack {
  const root = id(t.id, 'object', d);
  const owner = d === 'save' ? t.id : root;
  return { ...t, id: root, keys: poseKeys(t.keys, d),
    ...(t.pendingPositionKeys && { pendingPositionKeys: poseKeys(t.pendingPositionKeys, d) }),
    ...(t.segments && { segments: t.segments.map(s => ({ ...s, keys: poseKeys(s.keys, d),
      ...(s.heldPose?.scale && { heldPose: { ...s.heldPose, scale: dimensions(s.heldPose.scale) } }),
      ...(s.rotationKeys && { rotationKeys: s.rotationKeys.map(k => ({ ...k, rotation: vector(k.rotation, d) })) }) })) }),
    ...(t.part && { part: id(t.part, 'part', d, owner) }),
    ...(t.clips && { clips: t.clips.map(c => ({ ...c, actionId: id(c.actionId, 'action', d, owner),
      ...(c.channels && { channels: c.channels.map(channel => ({ ...channel, part: id(channel.part, 'part', d, owner), keys: poseKeys(channel.keys, d) })) }) })) }) };
}
