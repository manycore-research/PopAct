import { eye } from '../shared/camera-geometry';
import { shotAt, shotRanges, visibleShotRanges } from '../shared/cinematography';
import { activeObjectTracks } from '../shared/object-animation';
import { isSpatialObject, sceneObjects, type StudioProject, type Vector3 } from '../shared/project';
import { project, projection, rounded, round } from './shot-note-projection';
import { webFrame } from '../shared/web-frame';
import type { VideoFrameRequest } from '../shared/video-export';
import { planStill } from './video-frame-plan';
import { StudioError } from './workspace-edit';

export interface MotionQuery {
  timeMs: number;
  objectIds?: string[];
  sampleTimesMs?: number[];
}

export function motionWindow(scene: StudioProject, timeMs: number) {
  const sequence = scene.cinematography;
  if (!sequence) return;
  const ranges = visibleShotRanges(shotRanges(sequence.shots), sequence.cameras);
  const range = shotAt(ranges, timeMs, sequence.cameras);
  if (!range || timeMs < range.start || timeMs >= range.end) return;
  return { shotId: range.shot.id, startMs: range.start, endMs: range.end, localMs: timeMs - range.start };
}

export function motionFrame(scene: StudioProject, timeMs: number, frame: Pick<VideoFrameRequest, 'objects' | 'view' | 'webCameraId'>) {
  if (scene.webScene) {
    const web = webFrame(scene, timeMs, frame.webCameraId);
    const roots = new Map(web.objects.filter(o => !o.canvas).map(o => [o.objectId, o.position]));
    return { view: web.camera === 'studio' ? web.view : undefined, roots };
  }
  const roots = new Map(frame.objects?.filter(f => !f.part).map(f => [f.id, f.position]));
  return { view: frame.view, roots };
}

function sample(scene: StudioProject, timeMs: number, positions: Map<string, Vector3>) {
  const { frame, cameraId } = planStill(scene, timeMs);
  const { view, roots } = motionFrame(scene, timeMs, frame);
  const p = projection(view, frame.shotAspect ?? frame.aspect ?? 16 / 9);
  const origin = view && eye(view);
  const pivots = Array.from(positions, ([id, fallback]) => {
    const xyz = roots.get(id) ?? fallback;
    const uv = p && project(p, xyz);
    return [rounded(xyz), origin ? round(Math.hypot(...xyz.map((value, i) => value - origin[i]))) : null,
      p ? round(p.camera(xyz)[2]) : null, uv ? rounded(uv) : null] as const;
  });
  const shot = scene.webScene && motionWindow(scene, timeMs);
  const activeId = shot && scene.cinematography?.shots.find(s => s.id === shot.shotId)?.cameraId;
  return { timeMs, cameraId: activeId || cameraId, eye: origin ? rounded(origin) : null, pivots };
}

// Segment the root pivot by velocity direction and holds. A shot boundary always
// splits the result, even for adjacent shots using the same camera.
function phases(times: number[], values: number[][]) {
  const spans: { kind: 'hold' | 'move'; fromMs: number; toMs: number; from: number[]; to: number[] }[] = [];
  let previous: number[] | undefined;
  for (let i = 1; i < values.length; i++) {
    const delta = values[i].map((v, j) => v - values[i - 1][j]);
    const moving = Math.hypot(...delta) > 1e-6;
    const kind = moving ? 'move' : 'hold';
    const last = spans.at(-1);
    const prior = previous;
    const reversed = prior && moving && delta.reduce((sum, v, j) => sum + v * prior[j], 0) < 0;
    if (last && last.kind === kind && !reversed) {
      last.toMs = times[i];
      last.to = values[i];
    } else {
      spans.push({ kind, fromMs: times[i - 1], toMs: times[i], from: values[i - 1], to: values[i] });
    }
    previous = delta;
  }
  return { spans: spans.slice(0, 8), omitted: Math.max(0, spans.length - 8) };
}

export function inspectMotion(scene: StudioProject, query: MotionQuery) {
  const { timeMs, objectIds = [], sampleTimesMs = [] } = query;
  const objects = new Map(sceneObjects(scene).filter(isSpatialObject).map(o => [o.objectId, o]));
  const positions = new Map<string, Vector3>();
  for (const id of objectIds) {
    const object = objects.get(id);
    if (!object) throw new StudioError('invalid_input', 'Unknown object ID in motion query.');
    positions.set(id, object.position);
  }
  const shot = motionWindow(scene, timeMs);
  const tracks = activeObjectTracks(scene.cinematography?.objects);
  const start = Math.max(shot?.startMs ?? 0, timeMs - 5000);
  const end = Math.min((shot?.endMs ?? timeMs + 5001) - 1, timeMs + 5000, scene.webScene?.durationMs ?? Infinity);
  const boundaries = new Set([start, timeMs, Math.max(timeMs, end)]);
  const add = (t: number) => {
    if (t > start && t < end) boundaries.add(t);
  };
  for (const track of tracks) {
    if (track.part || !positions.has(track.id)) continue;
    for (const k of track.keys) add(k.time);
    for (const segment of track.segments ?? []) {
      add(segment.startMs);
      add(segment.startMs + segment.durationMs);
      for (const k of segment.keys) add(k.time);
    }
  }
  const cameraShot = scene.cinematography?.shots.find(s => s.id === shot?.shotId);
  if (shot && cameraShot?.motion === 'keyframes') {
    for (const k of cameraShot.keys ?? []) add(Math.round(shot.startMs + k.at * cameraShot.durationMs));
  }
  // Include mid-interval motion even when both ends match. Bound automatic work
  // independently of explicit, exact user sample times.
  const keys = [...boundaries].sort((a, b) => a - b);
  const dense = keys.length > 48;
  if (dense) {
    boundaries.clear();
    boundaries.add(timeMs);
    for (let i = 0; i <= 48; i++) boundaries.add(Math.round(start + (end - start) * i / 48));
  } else {
    for (let i = 1; i < keys.length; i++) add(Math.round((keys[i - 1] + keys[i]) / 2));
  }
  const times = [...boundaries].sort((a, b) => a - b);
  if (shot && times.some(t => motionWindow(scene, t)?.shotId !== shot.shotId)) {
    throw new StudioError('invalid_input', 'Overlapping shots. Inspect one uninterrupted camera interval.');
  }
  const rows = times.map(t => sample(scene, t, positions));
  const eyes = rows.flatMap(row => row.eye ? [row.eye] : []);
  return {
    projectId: scene.projectId, revision: scene.revision, shot,
    basis: 'Sampled active film camera. Shot end exclusive. Phases describe world pivots. Camera measurements are null when the page controls the view.',
    dense, objectIds: [...positions.keys()], pivotColumns: 'worldXYZ,eyeDistance,forwardDepth,UV or null',
    at: rows[times.indexOf(timeMs)],
    cameraEye: eyes.length === rows.length ? phases(times, eyes) : null,
    world: [...positions.keys()].map((id, i) => ({
      id, ...phases(times, rows.map(row => row.pivots[i][0]))
    })),
    samples: sampleTimesMs.map(t => sample(scene, t, positions))
  };
}
