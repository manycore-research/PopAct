// Run the production React playhead, character animator, shot preview and editor in a hidden Electron window.
import { AppBase } from 'playcanvas';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { CameraWorkspace } from 'bench-renderer/camera-workspace';
import { openSceneEditor } from 'bench-renderer/island/editor';
import { getLanguageSnapshot } from 'bench-renderer/i18n/locale';
import { actorProbe, measureActorSampling, measureActorUpdates } from './actor-playback';
import { verifyKeyEdits } from './timeline-key-edits';
import { objectPose } from 'bench-renderer/../shared/object-animation';
import css from 'bench-renderer/camera-workspace.css';
import { characterAnimation } from '../../test/fixtures/character-animation.cjs';

const example = characterAnimation();

const duration = 240000;
const times = [0, 2400, 119900, 237400].flatMap(start =>
  Array.from({ length: 12 }, (_, i) => start + (i + 1) * 50));

function projectFixture() {
  const models = Array.from({ length: 12 }, (_, i) => ({ ...example.modeling.objects[0],
    objectId: 'actor-' + i, name: 'Actor ' + i, position: [(i % 4 - 1.5) * 1.5, 0, Math.floor(i / 4) * 2 - 2] }));
  const objects = models.map(({ objectId, position: [x, y, z] }, i) => ({
    id: objectId, pathMode: i % 2 ? 'curve' : 'linear',
    keys: Array.from({ length: 121 }, (_, k) => ({ time: k * 2000,
      position: [x + Math.sin(k * .3 + i), y, z + Math.cos(k * .5 + i)], rotation: [0, 180 + k % 60, 0] })),
    clips: Array.from({ length: 120 }, (_, k) => ({ id: 'clip-' + k,
      actionId: (i + k) % 3 ? 'walk' : 'wave', startMs: k * 2000, durationMs: 2000 }))
  }));
  const cameras = Array.from({ length: 4 }, (_, i) => ({ id: 'cam-' + i, name: 'Camera ' + i,
    aspect: 16 / 9, view: { target: [0, 1, 0], distance: 12, yaw: -140 + i * 80, pitch: 18 } }));
  const shots = Array.from({ length: 96 }, (_, i) => ({ id: 'shot-' + i, cameraId: cameras[i % 4].id,
    motion: i % 2 ? 'push' : 'orbit-right', aspect: i % 2 ? 4 / 3 : 16 / 9,
    startMs: i * 2500, durationMs: 2500, keys: [] }));
  return { ...example, modeling: { ...example.modeling, objects: models }, cinematography: { cameras, shots, objects } };
}

window.timelineFixture = projectFixture;

async function digest(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}

window.benchmark = async () => {
  const style = document.createElement('style');
  style.textContent = css + '\ncanvas[data-camera] { width:256px !important; }';
  document.head.append(style);
  const canvas = document.querySelector('canvas');
  canvas.style.cssText = 'width:384px;height:216px';
  const editor = openSceneEditor(canvas, true, () => {}, () => {});
  const app = AppBase.getApplication();
  AppBase.cancelTick(app);
  const cameraAsset = app.assets.find('Shooting camera');
  if (!cameraAsset.resource) await new Promise((ok, fail) => { cameraAsset.once('load', ok); cameraAsset.once('error', fail); });
  let project = projectFixture();
  const expanded = new URLSearchParams(location.search).get('expandedTracks') === 'true';
  editor.sync(project);
  const actors = new URLSearchParams(location.search).get('verifyActors') === 'true' ? actorProbe(app, project.modeling.objects) : undefined;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const base = editor.cameraPort;
  let installs = 0, views = 0, guides, frames, tiles;
  const port = { ...base,
    guides(nodes, clear) { installs++; guides = nodes; base.guides(nodes, clear); },
    updateGuideViews(cameras) { views++; base.updateGuideViews(cameras); },
    animate(next) { frames = next; base.animate(next); },
    preview(next) { tiles = next; base.preview(next); }
  };
  const wall = performance.now.bind(performance);
  let now = 1000000, ticket = 0, sequence = 0;
  const queue = new Map();
  window.requestAnimationFrame = cb => { queue.set(++ticket, cb); return ticket; };
  window.cancelAnimationFrame = id => queue.delete(id);
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  function request(timeMs, playing, layout = 'dual') {
    flushSync(() => root.render(<CameraWorkspace project={{ ...project,
      requestedTimeline: { timeMs, playing, layout, sequence: ++sequence } }} port={port} metrics={null} children={null}/>));
  }
  if (expanded) {
    request(0, false);
    flushSync(() => guides.find(g => g.id === 'cam-0').selectCamera());
    flushSync(() => guides.find(g => g.id === 'trajectory/actor-0').points[0].select());
    await new Promise(done => setTimeout(done, 0));
    const { t } = getLanguageSnapshot();
    const actorRow = [...host.querySelectorAll('.timeline-camera')].find(row =>
      row.querySelector('.timeline-name')?.textContent === 'Actor 0');
    const motionRow = actorRow?.nextElementSibling;
    const animationRow = motionRow?.nextElementSibling;
    if (motionRow?.querySelector('.timeline-lane-name')?.textContent !== t('timeline.motionPath') ||
        animationRow?.querySelector('.timeline-lane-name')?.textContent !== t('timeline.animation') ||
        animationRow.nextElementSibling?.classList.contains('timeline-child') ||
        !animationRow.querySelector('.character-animation-content') ||
        host.querySelector('.timeline-track-rows .character-action-select') ||
        !host.querySelector('.object-motion-inspector .character-action-select')) {
      throw Error('Character track must expose motion and animation rows, with edit controls in the inspector');
    }
    const actionCount = project.cinematography.objects.reduce((count, track) => count + track.clips.length, 0);
    const strips = host.querySelectorAll('.timeline-key-strip').length;
    const clips = host.querySelectorAll('.timeline-camera .character-action-clip:not(.character-movement-clip)').length;
    const keys = motionRow.querySelectorAll('.timeline-key').length;
    if (strips !== 48 || clips !== actionCount || keys !== 121) {
      throw Error('Missing expanded timeline lanes: ' + [strips, clips, keys].join(', '));
    }
  }
  const gl = app.graphicsDevice.gl;
  const pixel = new Uint8Array(4);
  function frame(clock) {
    now = clock;
    const pending = Array.from(queue.values());
    queue.clear();
    if (!pending.length) throw Error('Playback did not schedule a frame');
    flushSync(() => pending.forEach(cb => cb(now)));
    const committed = wall();
    app.update(.05);
    app.fire('framerender');
    app.render();
    app.fire('frameend');
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return committed;
  }
  const frameMs = [], updateMs = [];
  let fullUpdates = 0, poseUpdates = 0;
  for (let pass = 0; pass < 4; pass++) {
    request(0, true);
    const origin = now, before = installs, beforeViews = views;
    for (const time of times) {
      const start = wall();
      const committed = frame(origin + time);
      if (pass) { frameMs.push(wall() - start); updateMs.push(committed - start); }
    }
    if (pass) { fullUpdates += installs - before; poseUpdates += views - beforeViews; }
  }

  // These label calls occur when building clip and key buttons. Count them in a separate pass.
  const laneLabels = { shots: 0, keys: 0 };
  request(0, true);
  const labelOrigin = now;
  const language = getLanguageSnapshot();
  const translate = language.t;
  language.t = (message, params) => {
    if (message === 'timeline.shotLabel') laneLabels.shots++;
    if (message === 'timeline.labelAtTime' && typeof params?.time === 'string') laneLabels.keys++;
    return translate(message, params);
  };
  try {
    for (const time of times) frame(labelOrigin + time);
  } finally {
    language.t = translate;
  }

  // Read complete surfaces and actor channels outside the timed passes.
  const overlay = canvas.parentElement.querySelector('canvas[aria-hidden]');
  const markerContext = overlay.getContext('2d');
  const clearOverlay = markerContext.clearRect.bind(markerContext);
  let overlayRedraws = 0;
  markerContext.clearRect = (...rect) => { overlayRedraws++; clearOverlay(...rect); };
  const verify = [];
  async function pixels(surface) {
    const probe = document.createElement('canvas');
    probe.width = surface.width; probe.height = surface.height;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(surface, 0, 0);
    const data = ctx.getImageData(0, 0, probe.width, probe.height).data;
    return [probe.width, probe.height, await digest(data)];
  }
  request(0, true);
  const origin = now;
  const initialView = port.read();
  const stopCounting = actors?.countWrites();
  const actorSamples = [];
  for (const time of times) {
    if (time === times[30]) port.apply({ ...initialView, yaw: initialView.yaw + 24 });
    if (time === times[35]) port.apply(initialView);
    if (time === times[38] || time === times[42]) {
      canvas.style.width = time === times[38] ? '320px' : '384px';
      app.graphicsDevice.resizeCanvas(canvas.clientWidth, canvas.clientHeight);
    }
    frame(origin + time);
    if (tiles.length !== 1 || frames.filter(f => !f.part).length !== 12 || !frames.some(f => f.part))
      throw Error('Missing shot or character animation at ' + time);
    if (Number(host.querySelector('.timeline-axis').getAttribute('aria-valuenow')) !== time)
      throw Error('Incorrect playhead at ' + time);
    if (expanded) {
      const input = host.querySelector('.object-key-values input');
      const expected = objectPose(project.cinematography.objects[0], time).position[0];
      if (!input.disabled || Math.abs(input.valueAsNumber - expected) > .000051)
        throw Error('Expanded character pose differs at ' + time);
    }
    const images = await Promise.all([pixels(canvas), pixels(overlay), pixels(tiles[0].canvas)]);
    if (actors) actorSamples.push(frames);
    verify.push({ time, images, ...(actors && { entities: await digest(JSON.stringify(actors.snapshot(frames))) }), actors: await digest(JSON.stringify(frames)),
      cameras: await digest(JSON.stringify(guides.filter(g => !g.trajectory).map(g => [g.id, g.view, g.aspect]))) });
  }
  if (new Set(verify.map(frame => frame.images[2][2])).size < 12 ||
      new Set(verify.map(frame => frame.images[1][2])).size < 2) throw Error('Static shooting frame or trajectory overlay');
  stopCounting?.();
  const actorSamplingMs = actors && measureActorSampling(project, times, actorSamples, wall);
  const actorUpdateMs = actors && measureActorUpdates(base, actorSamples, wall);
  markerContext.clearRect = clearOverlay;
  if (views && overlayRedraws >= verify.length) throw Error('Static trajectory markers redrawn on every frame');
  const paths = guides.map(g => [g.id, g.paths, g.points.map(p => [p.id, p.point])]);
  if (guides.filter(g => g.trajectory).length !== 12) throw Error('Missing trajectories');
  request(duration - 1000, true, 'shooting');
  frame(now + 50);
  if (guides.length !== 0 || !tiles.length) throw Error('Shooting-only layout retained editor guides');
  request(duration - 500, true);
  frame(now + 50);
  if (!guides.some(g => g.trajectory)) throw Error('Dual layout did not restore trajectories');
  request(duration, false);
  if (!guides.every(g => g.interactive) || !guides.some(g => g.points.some(p => p.station)))
    throw Error('Pause did not restore editing handles');
  const pausedStations = guides.flatMap(g => g.points.filter(p => p.station).map(p => [g.id, p.id, p.point]));
  const verification = { frames: verify, paths: await digest(JSON.stringify(paths)), pausedStations: await digest(JSON.stringify(pausedStations)) };
  if (expanded) {
    verification.edits = await verifyKeyEdits(host, {
      pause: time => request(time, false),
      playFrame: () => { request(100, true); frame(now + 100); },
      changeActorKey(x) {
        const handle = guides.find(g => g.id === 'trajectory/actor-0').points.find(p => p.id.endsWith('/1250'));
        handle.change([x, handle.point[1], handle.point[2]], false);
      },
      scene: () => project,
      reload(saved) { project = saved; editor.sync(project); request(1250, false); }
    });
  }
  flushSync(() => root.unmount());
  editor.destroy();
  frameMs.sort((a, b) => a - b);
  return { actorWrites: actors?.writes, actorUpdateMs, actorSamplingMs, laneLabels, updateMs, measuredFrames: frameMs.length, frameMs, fullUpdates, poseUpdates, overlayRedraws,
    p50: frameMs[Math.ceil(frameMs.length * .50) - 1], p95: frameMs[Math.ceil(frameMs.length * .95) - 1], verification };
};
