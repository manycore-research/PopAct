import { compositions, lenses, scales } from './shot-framing/presets';
import { Vec3 } from './spatial-math';
import { cameraBasis } from './editor-framing';
import { eye } from './camera-geometry';
import { parameterKeys } from './camera-parameters';
import { evaluateRange } from './camera-sequence';
import type { TargetBounds, TargetLookup } from './camera-targets';
import type { KeyLane, ShootingCamera, Shot, ShotRange } from './cinematography';
import type { CameraView } from './project';
import { aspectView } from './shot-aspect';

const motionNames = {
  hold: 'camera.fixedStation', push: 'camera.pushIn', pull: 'camera.pullOut', 'orbit-left': 'camera.orbitLeft', 'orbit-right': 'camera.orbitRight'
} as const;
const pathNames = { straight: 'camera.straight', 's-curve': 'camera.sCurve', semicircle: 'camera.semicircle' } as const;

function nearest<T extends string>(value: number, rules: readonly (readonly [number, T])[]) {
  return rules.reduce((best, rule) => Math.abs(rule[0] - value) < Math.abs(best[0] - value) ? rule : best)[1];
}

export function framingSummary(view: CameraView, aspect: number, subject?: TargetBounds) {
  const lens = nearest(aspectView(view, aspect, 1).fov, lenses);
  if (!subject) return [lens];
  const { forward, right: horizontal, up } = cameraBasis(view);
  const position = new Vec3(...eye(view));
  const tanY = Math.tan((view.fov ?? 45) * Math.PI / 360);
  function project(point: Vec3) {
    const offset = point.clone().sub(position);
    const depth = offset.dot(forward);
    return { x: offset.dot(horizontal) / (depth * tanY * aspect), y: offset.dot(up) / (depth * tanY), depth };
  }
  const corners = subject.corners.map(project);
  if (!corners.length || corners.some(p => p.depth <= 0)) return [lens];
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.max(...ys), bottom = Math.min(...ys);
  const center = project(subject.center);
  if (Math.abs(center.x) > 1 || Math.abs(center.y) > 1) return [lens];
  return [nearest((center.x + 1) / 2, compositions), nearest((right - left) * (top - bottom) / 4, scales), lens];
}

export function isShotEndpoint(at: number) {
  return at === 0 || at === 1;
}

export function trackMarkers(shot: Shot, lane: KeyLane) {
  const base = lane === 'motion'
    ? shot.motion === 'keyframes' ? shot.keys.filter(k => !k.generated) : []
    : shot.framingKeys ?? [];
  const authored = new Set([...base, ...parameterKeys(shot, lane)].map(k => k.at));
  if (shot.transition && lane === 'motion') return [0, 1].map(at => ({ at, editable: true }));
  const times = new Set(authored);
  if (shot.motion !== 'keyframes' && !shot.gapFill && !shot.transition) {
    times.add(0);
    times.add(1);
  }
  return [...times].sort((a, b) => a - b).map(at => ({ at, editable: authored.has(at) }));
}

export function cameraTrackSummary(range: ShotRange, camera: ShootingCamera, targets: TargetLookup) {
  const { shot, start } = range;
  if (shot.motion === 'keyframes' || shot.transition || shot.gapFill) return;
  const aspect = shot.aspect ?? camera.aspect ?? 16 / 9;
  const view = evaluateRange(range, [range], camera.view, start, targets, aspect);
  const subject = shot.lookAt ?? shot.follow?.id;
  return {
    motion: [shot.path ? pathNames[shot.path] : motionNames[shot.motion]],
    framing: framingSummary(view, aspect, subject ? targets.bounds?.(subject, start, shot.lookAtPart) : undefined)
  };
}
