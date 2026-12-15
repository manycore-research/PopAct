// Count distinct timeline poses actually drawn in each view of a local scene.
import { AppBase } from 'playcanvas';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { CameraWorkspace } from 'bench-renderer/camera-workspace';
import { openSceneEditor } from 'bench-renderer/island/editor';
import { shotRanges, visibleShotRanges, timelineDuration } from 'bench-renderer/../shared/cinematography';
import { objectTimelineEnd } from 'bench-renderer/../shared/object-animation';
import styles from 'bench-renderer/camera-workspace.css';

type Sample = { time: number; rendered: number };
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

function summarize(samples: Sample[], duration: number) {
  if (samples.length < 2) throw Error('Expected multiple rendered poses in each view');
  const gaps = samples.slice(1).map((frame, i) => frame.rendered - samples[i].rendered).sort((a, b) => a - b);
  const seconds = Array.from({ length: Math.floor(duration / 1000) }, () => 0);
  for (const frame of samples) {
    const second = Math.floor(frame.time / 1000);
    if (second < seconds.length) seconds[second]++;
  }
  return {
    frames: samples.length, fps: gaps.length * 1000 / (samples.at(-1)!.rendered - samples[0].rendered),
    p95Ms: gaps[Math.ceil(gaps.length * 0.95) - 1], maxMs: gaps.at(-1),
    overBudget: gaps.filter(ms => ms > 1000 / 30).length, framesPerSecond: seconds
  };
}

window.benchmark = async () => {
  const { project, editorView } = await (await fetch('scene.json')).json();
  const sequence = project.cinematography;
  const ranges = visibleShotRanges(shotRanges(sequence.shots), sequence.cameras);
  const duration = Math.max(timelineDuration(ranges), objectTimelineEnd(sequence.objects));
  if (!duration || !ranges.length) throw Error('Expected a scene with a visible camera sequence');
  const canvas = document.querySelector('canvas')!;
  canvas.style.cssText = 'width:1000px;height:774px';
  const previewWidth = 310;
  const style = document.createElement('style');
  style.textContent = styles + `\ncanvas[data-camera] { width:${previewWidth}px!important }`;
  document.head.append(style);
  let failed = false;
  const editor = openSceneEditor(canvas, project.modeling?.lighting === 'studio', () => {}, error => { failed = error; });
  const app = AppBase.getApplication();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let time = 0, serial = 0;
  const base = editor.cameraPort;
  const port = { ...base, animate(frames, ms) { time = ms; base.animate(frames, ms); } };
  const request = (playing: boolean, timeMs = 0) => flushSync(() => root.render(<CameraWorkspace project={{ ...project,
    requestedTimeline: { playing, timeMs, layout: 'dual', sequence: ++serial } }} port={port} children={null} metrics={null} />));
  try {
    editor.sync(project, editorView);
    const deadline = performance.now() + 30000;
    while (!editor.assetsReady) {
      if (failed || performance.now() >= deadline) throw Error('Scene assets did not load');
      await nextFrame();
    }
    const pose = port.read();
    request(false);
    await new Promise(resolve => setTimeout(resolve, 600));
    const device = app.graphicsDevice;
    const limit = Math.min(device.maxTextureSize, device.maxRenderBufferSize);
    const lens = app.root.findByName('Scene view')!.camera!;
    const rendering = lens.framePasses[0]?.cameraFrame?.rendering;
    const paused = { width: canvas.width, height: canvas.height, scale: rendering?.renderTargetScale, samples: rendering?.samples };
    const passes = [];
    for (let i = 0; i < 3; i++) {
      const main: Sample[] = [], shots: Sample[] = [];
      let lostClarity = false;
      const listener = app.on('postrender', () => {
        const target = device.shotTarget;
        if (target) {
          const width = Math.max(1, Math.round(Math.min(previewWidth * devicePixelRatio, limit, limit * lens.aspectRatio)));
          const height = Math.min(limit, Math.max(1, Math.round(width / lens.aspectRatio)));
          lostClarity ||= target.width !== width || target.height !== height;
        } else {
          lostClarity ||= canvas.width !== paused.width || canvas.height !== paused.height;
        }
        lostClarity ||= rendering?.renderTargetScale !== paused.scale || rendering?.samples !== paused.samples;
        const frames = target ? shots : main;
        if (frames.at(-1)?.time !== time) frames.push({ time, rendered: performance.now() });
      });
      const start = performance.now();
      request(true);
      while (time < duration) {
        if (performance.now() - start > duration + 5000) throw Error('Timeline did not reach its end');
        await nextFrame();
      }
      await nextFrame();
      listener.off();
      if (lostClarity) throw Error('Playback changed the resolution or anti-aliasing of a view');
      passes.push({ firstFrameMs: shots[0]?.rendered - start, editor: summarize(main, duration),
        shooting: summarize(shots, duration), shots: ranges.map(range => {
          const samples = shots.filter(frame => frame.time >= range.start && frame.time < range.end);
          return { id: range.shot.id, ...(samples.length >= 2 ? summarize(samples, 0) : { frames: samples.length }) };
        }) });
      request(false);
      await nextFrame();
    }
    // Hold both the timeline and the ambient simulation clock for native-pixel comparisons.
    AppBase.cancelTick(app);
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    function pixels(source: HTMLCanvasElement) {
      probe.canvas.width = source.width;
      probe.canvas.height = source.height;
      probe.drawImage(source, 0, 0);
      return probe.getImageData(0, 0, source.width, source.height).data;
    }
    function draw(playing: boolean, ms: number) {
      request(playing, ms);
      base.guides([]); // The editor intentionally hides selection controls during playback.
      app.update(0);
      app.fire('framerender');
      app.render();
      const tile = host.querySelector<HTMLCanvasElement>('canvas[data-camera]:not([hidden])')!;
      return [pixels(canvas), pixels(tile)];
    }
    const checkedTimes = [...new Set([ranges[0], ranges.at(-1)!])].map(r => Math.floor((r.start + r.end) / 2));
    for (const ms of checkedTimes) {
      draw(false, ms);
      const pausedPixels = draw(false, ms);
      const playingPixels = draw(true, ms);
      for (let i = 0; i < pausedPixels.length; i++) {
        const a = pausedPixels[i], b = playingPixels[i];
        if (a.length !== b.length || !a.every((value, j) => value === b[j])) {
          throw Error(`Playback changed the ${i === 0 ? 'editor' : 'shooting'} image at ${ms} ms`);
        }
      }
    }
    if (project.modeling && project.modeling.lighting !== 'studio') {
      // Exercise the water script's next app update too: hiding its mesh alone
      // can leave an offscreen camera rendering the entire scene.
      let revision = project.revision;
      for (const waterLevel of [undefined, 0, undefined]) {
        editor.sync({ ...project, revision: ++revision, modeling: { ...project.modeling, waterLevel } });
        app.update(0);
        const refracting = app.root.findComponents('camera').some(c =>
          c.entity.name === 'Lagoon:WaterRefraction' && c.enabled && c.entity.enabled);
        if (refracting !== (waterLevel !== undefined)) throw Error('Water refraction camera visibility mismatch');
      }
    }
    return { revision: project.revision, editorView: pose, dpr: devicePixelRatio, duration, passes, checkedTimes };
  } finally {
    flushSync(() => root.unmount());
    editor.destroy();
  }
};
