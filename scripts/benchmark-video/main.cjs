// npm run build:node, then: node_modules/.bin/electron scripts/benchmark-video/main.cjs
// Optional first argument: another source root with its matching dist/node build.
// --hold measures a static shot. --preview and --edit exercise the viewport and editor.
// --mixed checks the cut and black bars. --portrait reverses its direction.
// --preview-dpr=2 fixes preview tiles at 480 CSS pixels. --preview-image=path.png saves a native-pixel comparison.
// --timeline-playback measures a four-minute multi-character sequence. --reference=before.json verifies frames.
// --scene-playback=/path/to/project.json runs three real-time passes with the saved editor camera.
// --verify-actors checks live local/world transforms and counts animation writes outside frame timing.
// Add --expanded-tracks to reveal camera and character keys and check edits in a temporary workspace.
// --msaa, --effects and --verify-editor exercise additional correctness cases outside timed runs.
const { app, BrowserWindow, ipcMain } = require('electron');
const { rspack } = require('@rspack/core');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const { speakerProject } = require('../../test/fixtures/project-inputs.cjs');

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || '.');
const scanExport = process.argv.includes('--scan-export');
const hold = process.argv.includes('--hold');
const preview = process.argv.includes('--preview');
const edit = process.argv.includes('--edit');
const sceneFile = process.argv.find(arg => arg.startsWith('--scene-playback='))?.slice('--scene-playback='.length);
const playback = process.argv.includes('--timeline-playback');
const verifyActors = process.argv.includes('--verify-actors');
const expandedTracks = process.argv.includes('--expanded-tracks');
const reference = process.argv.find(arg => arg.startsWith('--reference='))?.slice('--reference='.length);
const mixed = process.argv.includes('--mixed');
const portrait = process.argv.includes('--portrait');
const verifyEditor = process.argv.includes('--verify-editor');
const msaa = process.argv.includes('--msaa');
const effects = process.argv.includes('--effects');
const previewDpr = process.argv.find(arg => arg.startsWith('--preview-dpr='))?.split('=')[1];
const previewImage = process.argv.find(arg => arg.startsWith('--preview-image='))?.slice('--preview-image='.length);
if (previewDpr !== undefined) {
  assert.ok(preview && ['1','2','3'].includes(previewDpr), 'Use --preview-dpr=1, 2 or 3 with --preview');
}
const desktop = join(root, 'dist/node/desktop');
const { ViewportExporter } = require(join(desktop, 'viewport-export'));
const { TimelineVideoExporter } = require(join(desktop, 'timeline-video'));
const dir = mkdtempSync(join(tmpdir(), 'studio-video-benchmark-'));

app.dock?.hide();

async function bundle() {
  const renderer = join(root, 'src/renderer');
  const compiler = rspack({
    mode: 'development', target: 'web', devtool: false,
    optimization: playback || sceneFile ? { nodeEnv: 'production' } : undefined,
    entry: join(__dirname, scanExport ? 'export-confirm.tsx' : sceneFile ? 'scene-playback.tsx' : playback ? 'timeline-playback.tsx' : edit ? 'edit.js' : preview ? 'preview.js' : 'renderer.js'), output: { path: dir, filename: 'fixture.js' },
    resolve: {
      extensions: ['.tsx', '.ts', '.js'],
      alias: {
        '@': renderer,
        'bench-renderer': renderer,
        // Also benchmark checkouts that kept these modules directly under src/renderer.
        'bench-camera': [join(renderer, 'camera'), renderer],
        'bench-preview': [join(renderer, 'preview'), renderer],
        'bench-viewport': [join(renderer, 'viewport'), renderer]
      }
    },
    module: { rules: [{ test: /\.glb$/, type: 'asset/resource' }, { test: /\.css$/, type: 'asset/source' }, { test: /\.tsx?$/, loader: 'builtin:swc-loader',
      options: { jsc: { parser: { syntax: 'typescript', tsx: true }, transform: { react: { runtime: 'automatic', development: false } } } } }] }
  });
  try {
    await new Promise((ok, fail) => compiler.run((err, stats) => {
      if (err || stats.hasErrors()) fail(err || new Error(stats.toString({ all: false, errors: true })));
      else ok();
    }));
  } finally {
    await new Promise(done => compiler.close(done));
  }
}

function checkCut(file) {
  const width = portrait ? 1080 : 1920, height = portrait ? 1920 : 1080;
  const stripes = 32;
  const probe = execFileSync(process.env.STUDIO_TEST_FFMPEG || 'ffmpeg', ['-loglevel', 'error', '-i', file,
    '-vf', portrait ? 'scale=32:ih:flags=area' : 'scale=iw:32:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
    { maxBuffer: 4 * 1024 * 1024 });
  const extent = Math.max(width, height);
  const bar = (extent - Math.min(width, height) * 9/16) / 2;
  const bytes = extent * stripes;
  assert.equal(probe.length, bytes * 30);
  for (let frame = 0; frame < 30; frame++) {
    const bright = pos => {
      for (let stripe = 0; stripe < stripes; stripe++) {
        const offset = portrait ? pos * stripes + stripe : stripe * extent + pos;
        if (probe[frame * bytes + offset] > 12) return true;
      }
      return false;
    };
    // Sample inside each predicted edge. The H.264 filter can soften the boundary.
    if (frame < 15) assert.ok(bright(4) || bright(extent - 5), 'Opening shot fills the frame at ' + frame);
    else {
      for (const x of [4, Math.floor(bar) - 4, extent - Math.floor(bar) + 3, extent - 5]) {
        assert.ok(!bright(x), 'Black bar at frame ' + frame + ', pixel ' + x);
      }
      assert.ok(bright(Math.ceil(bar) + 4) || bright(extent - Math.ceil(bar) - 5), 'Picture inside cut at frame ' + frame);
    }
  }
}

async function benchmark() {
  await bundle();
  const html = join(dir, 'fixture.html');
  writeFileSync(html, '<meta charset="utf-8"><canvas width="960" height="540"></canvas><script src="fixture.js"></script>');
  let preload = join(desktop, 'preload.js');
  if (scanExport) {
    const bridge = `
;{ const { ipcRenderer, contextBridge } = require('electron');
      contextBridge.exposeInMainWorld('perfExport', {
        confirm: () => ipcRenderer.sendSync('benchmark:confirm-export'),
        openFinal: id => ipcRenderer.invoke('benchmark:open-export', id)
      }); }`;
    const source = readFileSync(preload, 'utf8');
    preload = join(dir, 'perf-preload.js');
    writeFileSync(preload, source + bridge);
  }
  const win = new BrowserWindow({ show: false, ...(sceneFile && { width: 1465, height: 1043 }), webPreferences: {
    additionalArguments: ['--studio-release=benchmark'], partition: 'video-benchmark', sandbox: true, contextIsolation: true, backgroundThrottling: false, preload
  } });
  win.webContents.on('console-message', event => {
    if (event.level === 'error') console.error(event.message);
  });
  await win.loadFile(html, { query: { verifyActors: String(verifyActors), expandedTracks: String(expandedTracks), previewDpr: previewDpr ?? '', previewImage: String(!!previewImage), msaa: String(msaa), effects: String(effects), verifyEditor: String(verifyEditor) } });
  if (sceneFile) {
    ipcMain.handle('studio:agent-connections', () => []);
    ipcMain.handle('studio:list-gallery-videos', () => []);
    ipcMain.handle('studio:list-frames', () => []);
    ipcMain.handle('studio:blender-export-state', () => ({}));
    const { decodeScene } = require(join(root, 'dist/node/runtime/scene-file'));
    const { readProjectGlb } = require(join(root, 'dist/node/runtime/project-resources'));
    const { ProjectCoverStore } = require(join(desktop, 'project-cover-store'));
    const project = decodeScene(JSON.parse(readFileSync(sceneFile, 'utf8')));
    const { shotRanges, visibleShotRanges, timelineDuration } = require(join(root, 'dist/node/shared/cinematography'));
    const { objectTimelineEnd } = require(join(root, 'dist/node/shared/object-animation'));
    const { shots, cameras, objects } = project.cinematography;
    const duration = Math.max(timelineDuration(visibleShotRanges(shotRanges(shots), cameras)), objectTimelineEnd(objects));
    clearTimeout(timeout);
    timeout = benchmarkTimeout(120000 + 3 * duration);
    const covers = new ProjectCoverStore(resolve(sceneFile, '../../project-covers'));
    const editorView = await covers.readCamera(project.projectId);
    writeFileSync(join(dir, 'scene.json'), JSON.stringify({ project, editorView }));
    ipcMain.handle('studio:read-project-resource', (_, id, resourceId) => {
      assert.equal(id, project.projectId);
      const resource = project.assetResources?.find(r => r.resourceId === resourceId);
      assert.ok(resource, 'Expected an asset referenced by the scene');
      return readProjectGlb(sceneFile, resource);
    });
    try {
      console.log(JSON.stringify(await win.webContents.executeJavaScript('window.benchmark()')));
    } finally {
      ipcMain.removeHandler('studio:read-project-resource');
      win.destroy();
    }
    return;
  }
  if (previewDpr) {
    const actualDpr = await win.webContents.executeJavaScript('devicePixelRatio');
    win.webContents.setZoomFactor(win.webContents.getZoomFactor() * Number(previewDpr) / actualDpr);
  }
  if (playback) {
    if (expandedTracks) {
      const { Workspace } = require(join(root, 'dist/node/runtime/workspace'));
      const scene = await win.webContents.executeJavaScript('window.timelineFixture()');
      const library = join(dir, 'library');
      require('node:fs').mkdirSync(library);
      const file = join(library, 'scene.json');
      writeFileSync(file, JSON.stringify(scene));
      const workspace = new Workspace(library, file, () => {});
      await workspace.init();
      await workspace.open(scene.projectId);
      ipcMain.handle('studio:select-camera', (_, id, camera) => workspace.selectCamera(id, camera));
      ipcMain.handle('studio:save-cinematography', (_, edit) => workspace.update(edit, true));
      ipcMain.handle('studio:active-scene', () => workspace.active());
    }
    const result = await win.webContents.executeJavaScript('window.benchmark()');
    if (reference) assert.deepEqual(result.verification, JSON.parse(require('node:fs').readFileSync(reference, 'utf8')).verification);
    console.log(JSON.stringify(result));
    win.destroy();
    return;
  }
  if (preview || edit) {
    const viewport = await win.webContents.executeJavaScript('window.benchmark()');
    if (previewImage) {
      assert.ok(viewport.comparison?.startsWith('data:image/png;base64,'));
      writeFileSync(previewImage, Buffer.from(viewport.comparison.split(',')[1], 'base64'));
      delete viewport.comparison;
    }
    const commit = edit ? await require('./commit.cjs').benchmarkCommits(root, dir) : undefined;
    console.log(JSON.stringify({ viewport, commit }));
    win.destroy();
    return;
  }
  const { decodeScene } = require('../../dist/node/runtime/scene-file');
  const scene = decodeScene(speakerProject());
  scene.cinematography = {
    cameras: [{ id: 'wide', aspect: portrait ? 9/16 : 16/9, view: { target: [0, .8, 0], distance: 3, pitch: 10, yaw: 20 } }],
    shots: [{ id: 'orbit', cameraId: 'wide', durationMs: 1000, motion: hold ? 'hold' : 'orbit-right', keys: [] }]
  };
  if (mixed) {
    const { cameras, shots } = scene.cinematography;
    shots[0].durationMs = 500;
    cameras.push({ id: 'insert', aspect: portrait ? 16/9 : 9/16, view: { ...cameras[0].view, yaw: 120 } });
    shots.push({ ...shots[0], id: 'cut', cameraId: 'insert' });
  }
  let sync = [], captures = [], bytes = 0;
  let renders = 0, resizes = 0;
  let inFlight = 0, peakInFlight = 0, overlappingFrames = 0;
  const exporter = new ViewportExporter(dir, (...args) => win.webContents.send('studio:export-viewport', ...args));
  ipcMain.handle('studio:viewport-exported', (_event, id, result, failure) => {
    if (result) {
      bytes += typeof result.png === 'string' ? Buffer.byteLength(result.png) : result.png.byteLength;
      sync.push(result.syncMs);
      renders += result.renders;
      resizes += result.resizes;
      if (result.overlapping) overlappingFrames++;
    }
    exporter.complete(id, result, failure);
  });
  const trace = scanExport ? require('./export-trace.cjs').exportTrace(ipcMain, win) : undefined;
  let captureIndex = 0;
  let finished;
  const movies = new TimelineVideoExporter(dir, async () => scene, async (...args) => {
    const start = performance.now();
    peakInFlight = Math.max(peakInFlight, ++inFlight);
    try {
      const index = captureIndex++;
      const image = await exporter.capture(...args);
      if (index === 0) trace?.firstReady();
      return image;
    } finally {
      captures.push(performance.now() - start);
      inFlight--;
    }
  }, job => {
    win.webContents.send('studio:video-export', job);
    if (job.state !== 'rendering') {
      trace?.finished(job);
      finished.resolve(job);
    }
  });
  if (scanExport) ipcMain.handle('studio:export-timeline', (_, request) => movies.start(request));
  const percentile = (values, p) => values.toSorted((a,b) => a-b)[Math.ceil(values.length*p)-1];
  const samples = mixed ? [30] : [30, 30, 30, 30];
  if (scanExport) samples.push(900);
  for (const [run, expectedFrames] of samples.entries()) {
    captureIndex = 0;
    if (scanExport) scene.cinematography.shots[0].durationMs = expectedFrames * 1000 / 30;
    renders = 0; resizes = 0; sync = []; captures = []; bytes = 0; peakInFlight = 0; overlappingFrames = 0;
    finished = Promise.withResolvers();
    const start = performance.now();
    if (scanExport) await win.webContents.executeJavaScript('window.benchmarkExport(' + JSON.stringify(scene) + ')');
    else await movies.start({ projectId: scene.projectId, revision: scene.revision, resolution: 1080, fps: 30, format: 'mp4' });
    const job = await finished.promise;
    const totalMs = performance.now() - start;
    assert.equal(job.state, 'completed', job.error);
    assert.equal(job.frames, expectedFrames, 'Video quality check: exported frame count');
    assert.equal(inFlight, 0);
    assert.ok(peakInFlight <= 2);
    const frameReport = execFileSync(process.env.STUDIO_TEST_FFMPEG || 'ffmpeg', ['-loglevel', 'error', '-i', job.path,
      '-f', 'framemd5', 'pipe:1'], { encoding: 'utf8' });
    assert.match(frameReport, portrait ? /#dimensions 0: 1080x1920/ : /#dimensions 0: 1920x1080/, 'Video quality check: decoded dimensions');
    assert.match(frameReport, /#tb 0: 1\/30/, 'Video quality check: frame rate');
    const hashes = frameReport.split('\n').filter(line => /^\d/.test(line));
    assert.deepEqual(hashes.map(line => Number(line.split(',')[2])), Array.from({ length: expectedFrames }, (_, i) => i), 'Video quality check: decoded frame order');
    if (mixed) checkCut(job.path);
    if (!hold) assert.ok(new Set(hashes.map(line => line.split(',').pop())).size > 1, 'Video quality check: orbit must render distinct frames');
    console.log(JSON.stringify({ run, totalMs, events: trace?.result(expectedFrames), bytes, syncP50: percentile(sync,.5), syncP95: percentile(sync,.95),
      captureP50: percentile(captures,.5), captureP95: percentile(captures,.95), timing: job.timing,
      renders, resizes, peakInFlight, overlappingFrames, frameMd5: hashes,
      decodedHash: createHash('sha256').update(hashes.join('\n')).digest('hex') }));
  }
  trace?.close();
  if (scanExport) ipcMain.removeHandler('studio:export-timeline');
  win.destroy();
}

function finish(code) {
  clearTimeout(timeout);
  try {
    rmSync(dir, { recursive: true, force: true });
  } finally {
    app.exit(code);
  }
}

function benchmarkTimeout(ms) {
  return setTimeout(() => { console.error('Benchmark timed out'); finish(1); }, ms);
}
let timeout = benchmarkTimeout(scanExport ? 600000 : 120000);
app.whenReady().then(benchmark).then(() => finish(0), err => { console.error(err); finish(1); });
