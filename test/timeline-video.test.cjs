const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const { test } = require('node:test');
const ffmpeg = process.env.STUDIO_TEST_FFMPEG || 'ffmpeg';
const { ViewportExporter } = require('../dist/node/desktop/viewport-export');
const { TimelineVideoExporter } = require('../dist/node/desktop/timeline-video');
const { VideoExportDiagnostics } = require('../dist/node/desktop/video-export-diagnostics');
const { VideoGallery } = require('../dist/node/desktop/video-gallery');
const { videoFilename } = require('../dist/node/desktop/video-filename');

const { cloudVideoOutput, defaultVideoFormat, dragExportRange, exportFrameCount, previewFrameTime, videoFrameSize } = require('../dist/node/shared/video-export');
const { exportTimeline } = require('../dist/node/runtime/edit');

const view = { target: [0, 1, 0], distance: 10, yaw: 0, pitch: 0 };
const scene = { projectId: 'speaker', name: '音箱样片', revision: 5, cinematography: {
  cameras: [{ id: 'wide', view }, { id: 'side', view: { ...view, yaw: 90 } }],
  shots: [
    { id: 'one', cameraId: 'wide', durationMs: 300, motion: 'keyframes', keys: [{ at: 1, view: { ...view, distance: 3 } }] },
    { id: 'two', cameraId: 'side', durationMs: 400, motion: 'orbit-right', keys: [] }
  ]
} };
const request = { projectId: scene.projectId, revision: scene.revision, fps: 30, startMs: 100, endMs: 600 };
function png(color, width, height) {
  return execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=' + color + ':s=' + width + 'x' + height,
    '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
}

function decodedSize(file) {
  const image = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', file, '-frames:v', '1', '-threads', '1',
    '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

test('exports with the same project name and local timestamp keep distinct files across a restart', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-video-names-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filename = videoFilename('客厅/夜景', new Date(2026, 0, 2, 3, 4, 5).getTime(), 'mp4');
  assert.equal(filename, '客厅_夜景_20260102_030405.mp4');
  const preferred = join(root, filename);
  await writeFile(preferred, 'previous export');
  const catalog = join(root, 'gallery.json');
  const gallery = new VideoGallery(catalog, root);
  const id = randomUUID();
  const reserved = await gallery.reserveCloudPath(id, preferred);
  assert.equal(basename(reserved), '客厅_夜景_20260102_030405 (2).mp4');
  const reopened = new VideoGallery(catalog, root);
  const temporary = join(root, 'encoded.mp4');
  await writeFile(temporary, 'local export');
  const job = { id: randomUUID(), projectId: 'room', fps: 30, total: 15, resolution: 720, format: 'mp4' };
  const path = await reopened.publish(job, temporary, preferred, new AbortController().signal, true);
  assert.equal(basename(path), '客厅_夜景_20260102_030405 (3).mp4');
  assert.equal(await reopened.reserveCloudPath(id, preferred), reserved);
  assert.equal(await readFile(preferred, 'utf8'), 'previous export');
});

test('gallery keeps published videos across folder changes and restarts and excludes cancelled exports', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-gallery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalog = join(root, 'gallery.json');
  const gallery = new VideoGallery(catalog, root);
  const job = { id: randomUUID(), projectId: 'speaker', fps: 24, total: 48, resolution: 720, format: 'mov' };
  const temporary = join(root, 'encoding.mov');
  const path = join(await gallery.directory(), 'first.mov');
  await writeFile(temporary, 'encoded video');
  await gallery.publish(job, temporary, path, new AbortController().signal);
  const next = await mkdtemp(join(root, 'new-folder-'));
  await gallery.setDirectory(next);
  const reopened = new VideoGallery(catalog, root);
  assert.equal(await reopened.directory(), next);
  assert.equal((await reopened.file(job.id, job.projectId)).path, path);
  assert.deepEqual(await reopened.list('other-project'), []);
  await assert.rejects(reopened.file(job.id, 'other-project'));
  await writeFile(temporary, 'cancelled video');
  await assert.rejects(reopened.publish({ ...job, id: randomUUID() }, temporary, join(next, 'cancelled.mov'), AbortSignal.abort()));
  const entries = await reopened.list(job.projectId);
  assert.deepEqual(entries.map(video => [video.id, video.durationMs, video.format]), [[job.id, 2000, 'mov']]);
  assert.deepEqual(await readdir(next), []);
  await assert.rejects(reopened.remove('other-project', job.id));
  assert.equal(await readFile(path, 'utf8'), 'encoded video');
  await reopened.remove(job.projectId, job.id);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
  assert.deepEqual(await new VideoGallery(catalog, root).list(job.projectId), []);
});

test('cloud settings use the selected range, output fps and first camera aspect', () => {
  const range = { startMs: 2000, endMs: 13000 };
  assert.deepEqual(cloudVideoOutput(range, 24, 1080, 16 / 9),
    { frames: 264, width: 1920, height: 1080, error: undefined });
  assert.deepEqual(cloudVideoOutput(range, 30, 720, 9 / 16),
    { frames: 330, width: 720, height: 1280, error: undefined });
  const short = { startMs: 2000, endMs: 2500 };
  assert.equal(cloudVideoOutput(short, 24, 720, 1).error, 'video.minimumFrames');
  assert.equal(cloudVideoOutput(short, 30, 720, 1).error, undefined);
  assert.equal(cloudVideoOutput(range, 30, 1080, 5).error, 'video.maximumDimension');
  assert.equal(cloudVideoOutput({ startMs: 0, endMs: 86401000 }, 24, 720, 1).error, 'video.maximumDuration');
});

test('domestic video quotes use the pixel budget for every launch composition', () => {
  const range = { startMs: 2000, endMs: 2600 };
  for (const [aspect, low, medium, high] of [
    [1, [640, 640], [960, 960], [1440, 1440]], [16 / 9, [854, 480], [1280, 720], [1920, 1080]],
    [9 / 16, [480, 854], [720, 1280], [1080, 1920]], [4 / 3, [740, 554], [1108, 832], [1662, 1248]],
    [3 / 4, [554, 740], [832, 1108], [1248, 1662]], [21 / 9, [978, 420], [1466, 628], [2200, 942]],
  ]) {
    for (const [tier, [width, height]] of [[480, low], [720, medium], [1080, high]]) {
      assert.deepEqual(cloudVideoOutput(range, 30, tier, aspect, 'cn'),
        { width, height, frames: 18, error: undefined }, tier + 'p at aspect ' + aspect);
    }
  }
});

test('export requests default to 1080p and only accept the three supported resolution tiers', () => {
  assert.equal(exportTimeline.parse(request).resolution, 1080);
  for (const tier of [480, 720, 1080]) {
    for (const resolution of [tier, String(tier), tier + 'p', tier + 'P'])
      assert.equal(exportTimeline.parse({ ...request, resolution }).resolution, tier);
  }
  for (const resolution of [360, '1920x1080', '480i', 720.5])
    assert.equal(exportTimeline.safeParse({ ...request, resolution }).success, false);
});

test('video format defaults follow the desktop platform and explicit requests are validated', () => {
  assert.equal(defaultVideoFormat('MacIntel'), 'mov');
  assert.equal(defaultVideoFormat('darwin'), 'mov');
  assert.equal(defaultVideoFormat('win32'), 'mp4');
  assert.equal(exportTimeline.parse(request).format, defaultVideoFormat(process.platform));
  assert.equal(exportTimeline.parse({ ...request, format: '.MOV' }).format, 'mov');
  assert.equal(exportTimeline.parse({ ...request, format: 'MP4' }).format, 'mp4');
  assert.equal(exportTimeline.safeParse({ ...request, format: 'avi' }).success, false);
});

test('export selections use absolute 30 fps boundaries, stay inside content and span at least 15 frames', () => {
  const bounds = { startMs: 19470, endMs: 22470 };
  const trimmed = dragExportRange(dragExportRange(bounds, bounds, 'start', 500), bounds, 'end', -750);
  assert.deepEqual(trimmed, { startMs: 20000, endMs: 21733 });
  assert.deepEqual(dragExportRange(trimmed, bounds, 'move', Infinity), { startMs: 20733, endMs: 22467 });
  assert.deepEqual(dragExportRange(trimmed, bounds, 'move', -Infinity), { startMs: 19500, endMs: 21233 });
  assert.equal(dragExportRange(trimmed, bounds, 'start', 99999).startMs, trimmed.endMs - 500);
  assert.equal(dragExportRange(trimmed, bounds, 'end', -99999).endMs, trimmed.startMs + 500);
});

test('selection preview holds the actual final export frame before an exclusive end at a camera cut', () => {
  for (const fps of [24, 30]) {
    for (const length of [1, 100, 500, 1203]) {
      const range = { startMs: 19470, endMs: 19470 + length };
      const count = exportFrameCount(range, fps);
      assert.equal(previewFrameTime(range, fps, range.startMs - 100), range.startMs);
      const last = range.startMs + (count - 1) * 1000 / fps;
      assert.equal(previewFrameTime(range, fps, range.endMs), last);
      assert.ok(last < range.endMs);
    }
  }
});

test('video IPC accepts binary PNG and rejects stale string payloads; still export preserves PNG bytes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-frame-ipc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const image = png('red', 32, 48);
  const binary = Uint8Array.from(image).buffer;
  const still = { png: 'data:image/png;base64,' + image.toString('base64'), renderedAt: 7 };
  const timing = { renderMs: 1, pngSubmitMs: 2, pngReadyMs: 4, restoreMs: 1, syncMs: 3 };
  let response = { png: binary, renderedAt: 7, timing };
  const exporter = new ViewportExporter(dir, id => queueMicrotask(() => exporter.complete(id, response)));
  const frame = { view, resolution: 480 };
  const result = await exporter.capture('speaker', 5, frame);
  assert.deepEqual(result.png, image);
  assert.equal(result.width, 32);
  assert.equal(result.height, 48);
  assert.equal(result.timing.pngReadyMs, 4);
  assert.ok(result.timing.unpackMs >= 0);

  response = { ...response, png: new ArrayBuffer(24) };
  await assert.rejects(exporter.capture('speaker', 5, frame), /Invalid viewport PNG/);
  response = still;
  await assert.rejects(exporter.capture('speaker', 5, frame), /Expected a binary PNG/);
  const exported = await exporter.export('speaker', 5);
  assert.deepEqual(await readFile(exported.path), image);
  assert.equal(exported.renderedAt, 7);
});

test('MP4 export encodes the selected time range with the shooting camera and motion at every frame', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-movie-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const expected = [];
  const completed = [];
  let active = 0, peak = 0;
  const done = Promise.withResolvers();
  const movies = new TimelineVideoExporter(dir, async () => scene, async (id, revision, frame) => {
    assert.equal(id, scene.projectId);
    assert.equal(revision, scene.revision);
    const i = expected.length;
    const ms = Math.round((3 + i) * 1000 / 30);
    assert.equal(frame.showExterior, false, 'Every frame uses the confirmed exterior setting');
    assert.equal(frame.resolution, 480);
    assert.deepEqual(frame.size, i ? { width: 854, height: 480 } : undefined);
    const size = videoFrameSize(frame, i ? 360 : 640, i ? 640 : 360);
    const progress = ms / 300;
    const distance = ms < 300 ? 10 - 7 * progress : 10;
    const yaw = ms < 300 ? 0 : 90 + 90 * (ms - 300) / 400;
    assert.ok(Math.abs(frame.view.yaw - yaw) < 1e-9);
    assert.ok(Math.abs(frame.view.distance - distance) < 1e-9);
    const rgb = [Math.round(frame.view.distance * 20), 40, Math.round(frame.view.yaw)];
    expected.push(rgb);
    peak = Math.max(peak, ++active);
    // Leave one capture outstanding until its successor has returned.
    if (i === 1) await new Promise(resolve => setImmediate(resolve));
    completed.push(i);
    active--;
    return { png: png('0x' + Buffer.from(rgb).toString('hex'), size.width, size.height), ...size,
      timing: { renderMs: i, pngSubmitMs: 1, pngReadyMs: 2, restoreMs: 0, syncMs: i + 1, unpackMs: 0 } };
  }, job => { if (job.state !== 'rendering') done.resolve(job); });
  const initial = await movies.start({ ...request, format: 'mp4', resolution: 480, showExterior: false });
  const activeExport = { id: initial.id, projectId: scene.projectId, renderId: undefined, projectName: scene.name };
  assert.equal(movies.isExporting, true);
  assert.deepEqual(movies.activeExport, activeExport);
  assert.throws(() => movies.assertIdle(), { code: 'export_conflict', activeExport });
  await assert.rejects(movies.start(request), /already running/);
  const result = await done.promise;
  assert.equal(movies.isExporting, false);
  assert.equal(movies.activeExport, undefined);
  movies.assertIdle();
  assert.equal(result.state, 'completed', result.error);
  assert.deepEqual(movies.status(initial.id), result);
  assert.equal(peak, 2);
  assert.deepEqual(completed.slice(0, 3), [0, 2, 1]);
  assert.equal(result.frames, 15);
  assert.equal(result.timing.frames, 15);
  assert.ok(result.timing.pngBytes > 0);
  assert.ok(result.timing.totalMs >= result.timing.encoderPipelineMs);
  assert.ok(result.timing.encoderPipelineMs >= result.timing.encoderTailMs);
  assert.ok(result.timing.perFrame.captureMs.p95 >= result.timing.perFrame.captureMs.p50);
  assert.ok(Math.abs(result.timing.perFrame.renderMs.p50 - 7) < .01);
  assert.ok(Math.abs(result.timing.perFrame.renderMs.p95 - 13) < .01);
  assert.equal(result.timing.perFrame.restoreMs.p50, 0);
  assert.equal(result.total, 15);
  assert.equal(basename(result.path), videoFilename(scene.name, initial.createdAt, 'mp4'));
  assert.equal((await readFile(result.path)).toString('ascii', 4, 8), 'ftyp');
  assert.deepEqual(decodedSize(result.path), { width: 854, height: 480 });
  const decoded = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', result.path, '-fps_mode', 'passthrough', '-vf', 'crop=2:2:0:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  assert.equal(decoded.length, 2 * 2 * 3 * 15);
  for (const [i, rgb] of expected.entries()) {
    const actual = decoded.subarray(i * 2 * 2 * 3, i * 2 * 2 * 3 + 3);
    assert.ok(rgb.every((v, c) => Math.abs(v - actual[c]) < 9), 'Decoded shot at frame ' + i);
  }
  assert.deepEqual(await readdir(dir), [basename(result.path)]);
});

test('portrait MOV and square MP4 use the selected container and preserve shooting dimensions', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-video-sizes-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [sourceWidth, sourceHeight, resolution, width, height, format, brand, region, projectAspect] of [
    [360, 640, 720, 720, 1280, 'mov', 'qt  '], [377, 377, undefined, 1080, 1080, 'mp4', 'isom'],
    [377, 377, 480, 640, 640, 'mp4', 'isom', 'cn', '1:1'],
    [1280, 720, 480, 480, 600, 'mp4', 'isom', 'global', '4:5']
  ]) {
    const done = Promise.withResolvers();
    const movies = new TimelineVideoExporter(directory, async () => ({ ...scene, projectAspect }), async (_id, _revision, frame) => {
      const size = videoFrameSize(frame, sourceWidth, sourceHeight);
      return { png: png('blue', size.width, size.height), ...size };
    }, job => { if (job.state !== 'rendering') done.resolve(job); }, undefined, () => region);
    await movies.start({ ...request, startMs: 0, endMs: 30, resolution, format });
    const result = await done.promise;
    assert.equal(result.state, 'completed', result.error);
    assert.equal(result.format, format);
    assert.ok(result.path.endsWith('.' + format));
    assert.equal((await readFile(result.path)).toString('ascii', 8, 12), brand);
    assert.deepEqual(decodedSize(result.path), { width, height });
  }
});

test('a paired frontend export matches the KE aspect and retains its render ID and owner across restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-video-pair-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const catalog = join(dir, 'gallery.json');
  const gallery = new VideoGallery(catalog, dir);
  const done = Promise.withResolvers();
  const pixels = png('blue', 854, 480);
  const exporter = new TimelineVideoExporter(gallery, async () => scene, async (_id, _revision, frame) => {
    assert.equal(frame.aspect, 16 / 9);
    return { png: pixels, ...videoFrameSize(frame, 320, 240) };
  }, job => { if (job.state !== 'rendering') done.resolve(job); });
  const owner = { account: 'alice', siteKey: 'sit' };
  const renderId = randomUUID();
  const createdAt = Date.now() - 60_000;
  const job = await exporter.start({ ...request, resolution: 480, format: 'mp4' }, undefined, { renderId, createdAt, owner });
  const result = await done.promise;
  assert.equal(result.state, 'completed', result.error);
  assert.equal(result.renderId, renderId);
  assert.deepEqual(decodedSize(result.path), { width: 854, height: 480 });
  const reopened = new VideoGallery(catalog, dir);
  assert.deepEqual(await reopened.list(scene.projectId), []);
  const [local] = await reopened.list(scene.projectId, owner);
  assert.equal(local.createdAt, createdAt);
  assert.deepEqual([local.id, local.source, local.renderId, local.durationMs, local.fps], [job.id, 'local', renderId, 500, 30]);
});

test('a build snapshot is marked for local review and a viewport export is not', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-video-review-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const catalog = join(dir, 'gallery.json');
  const gallery = new VideoGallery(catalog, dir);
  const pixels = png('blue', 854, 480);
  const capture = async () => ({ png: pixels, width: 854, height: 480 });
  const snapshot = { scene, open: async () => ({ capture, close() {} }) };
  const done = Promise.withResolvers();
  const exporter = new TimelineVideoExporter(gallery, async () => scene, capture, job => {
    if (job.state !== 'rendering') done.resolve(job);
  });
  const reviewRequest = { ...request, startMs: 0, endMs: 30, resolution: 480, format: 'mp4' };
  await exporter.startSnapshot(reviewRequest, snapshot);
  const reviewed = await done.promise;
  assert.equal(reviewed.state, 'completed', reviewed.error);
  const again = Promise.withResolvers();
  const plain = new TimelineVideoExporter(gallery, async () => scene, capture, job => {
    if (job.state !== 'rendering') again.resolve(job);
  });
  await plain.start(reviewRequest);
  const exported = await again.promise;
  assert.equal(exported.state, 'completed', exported.error);
  const listed = await new VideoGallery(catalog, dir).list(scene.projectId);
  assert.equal(listed.find(video => video.id === reviewed.id).verification, true);
  assert.equal(listed.find(video => video.id === exported.id).verification, undefined);
});

test('revision changes and capture failures discard partial video, preserve existing destinations and permit retry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-abort-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'movie.mp4');
  await writeFile(file, 'previous export');
  const pixel = png('red', 32, 32);
  let done = Promise.withResolvers();
  let started = Promise.withResolvers();
  let release = Promise.withResolvers();
  let fail = false;
  const events = [];
  const diagnostics = new VideoExportDiagnostics(entry => {
    events.push(entry);
    throw new Error('Console disconnected');
  });
  const movies = new TimelineVideoExporter(dir, async () => scene, async () => {
    started.resolve();
    await release.promise;
    if (fail) throw new Error('capture failed: /private/path?token=secret');
    return { png: pixel, width: 32, height: 32 };
  }, job => { if (job.state !== 'rendering') done.resolve(job); }, diagnostics);
  await assert.rejects(movies.start({ ...request, revision: 4 }), /current timeline/);
  await assert.rejects(movies.start({ ...request, endMs: 900 }), /range/);
  for (const reason of ['cancel', 'revision', 'renderer', 'capture']) {
    done = Promise.withResolvers();
    started = Promise.withResolvers();
    release = Promise.withResolvers();
    const job = await movies.start(request, file);
    await started.promise;
    if (reason === 'cancel') movies.cancel(job.id);
    if (reason === 'revision') movies.sceneChanged({ ...scene, revision: 6 });
    if (reason === 'renderer') void movies.stop('renderer_crashed', 42);
    fail = reason === 'capture';
    release.resolve();
    const result = await done.promise;
    assert.equal(result.state, fail ? 'failed' : 'cancelled');
    const last = events.at(-1);
    assert.equal(last.jobId, job.id);
    assert.equal(last.event, result.state);
    assert.equal(last.reason, { cancel: 'user_cancelled', revision: 'scene_changed', renderer: 'renderer_crashed', capture: 'capture_failed' }[reason]);
    if (reason === 'renderer') assert.equal(last.exitCode, 42);
    if (fail) assert.deepEqual([last.stage, last.frame], ['capture', 1]);
    assert.equal(await readFile(file, 'utf8'), 'previous export');
    assert.deepEqual(await readdir(dir), ['movie.mp4']);
  }
  assert.doesNotMatch(JSON.stringify(events), /private\/path|token=secret|movie\.mp4/);
  assert.ok(events.some(e => e.stage === 'prepare' && e.reason === 'revision_conflict'));
});

test('parallel capture drains late replies before retry on cancellation or out-of-order failure', { timeout: 10000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-pending-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'movie.mp4');
  await writeFile(file, 'previous export');
  const frame = { png: png('blue', 480, 480), width: 480, height: 480 };
  for (const mode of ['cancel', 'late-frame-error']) {
    const pending = [Promise.withResolvers(), Promise.withResolvers()];
    let done = Promise.withResolvers();
    const bothStarted = Promise.withResolvers();
    let count = 0;
    const events = [];
    const diagnostics = new VideoExportDiagnostics(entry => events.push(entry));
    const movies = new TimelineVideoExporter(dir, async () => scene, async () => {
      const index = count++;
      if (index === 0) return frame;
      if (index === 2) bothStarted.resolve();
      return pending[index - 1].promise;
    }, job => { if (job.state !== 'rendering') done.resolve(job); }, diagnostics);
    const input = { ...request, resolution: 480 };
    const job = await movies.start(input, file);
    await bothStarted.promise;
    if (mode === 'cancel') {
      movies.cancel(job.id);
      pending[0].resolve(frame);
    } else {
      pending[1].reject(new Error('Later PNG failed'));
    }
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(movies.start(input, file), /already running/);
    if (mode === 'cancel') pending[1].reject(new Error('Late reply'));
    else pending[0].resolve(frame);
    const result = await done.promise;
    assert.equal(count, 3);
    assert.equal(result.state, mode === 'cancel' ? 'cancelled' : 'failed');
    if (mode === 'late-frame-error') {
      assert.match(result.error, /Later PNG failed/);
      assert.equal(events.at(-1).frame, 3);
    }
    assert.equal(await readFile(file, 'utf8'), 'previous export');
    assert.deepEqual(await readdir(dir), ['movie.mp4']);
    count = 0;
    // A single-frame retry only needs the immediate first capture.
    done = Promise.withResolvers();
    await movies.start({ ...input, endMs: input.startMs + 1 });
    const retry = await done.promise;
    assert.equal(retry.state, 'completed', retry.error);
    assert.deepEqual(events.filter(e => e.jobId === retry.id).map(e => [e.stage, e.event]), [
      ['prepare', 'started'], ['encode', 'started'], ['capture', 'started'], ['capture', 'finished'],
      ['encode', 'finished'], ['publish', 'started'], ['publish', 'finished']
    ]);
    await rm(retry.path);
  }
});

test('video diagnostics distinguish encoder exit from a failed file publish', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-diagnostic-stages-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const pixel = png('blue', 480, 480);
  const events = [];
  const diagnostics = new VideoExportDiagnostics(entry => events.push(entry));
  const gallery = {
    directory: async () => directory,
    publish: async () => { throw Object.assign(new Error('private destination'), { code: 'ENOSPC' }); }
  };
  for (const stage of ['encode', 'publish']) {
    const done = Promise.withResolvers();
    const exporter = new TimelineVideoExporter(gallery, async () => scene, async () => ({
      png: stage === 'encode' ? Buffer.from('invalid PNG') : pixel, width: 480, height: 480
    }), job => { if (job.state !== 'rendering') done.resolve(job); }, diagnostics);
    const job = await exporter.start({ ...request, resolution: 480, endMs: request.startMs + 1 });
    assert.equal((await done.promise).state, 'failed');
    const failure = events.at(-1);
    assert.deepEqual([failure.jobId, failure.stage, failure.event], [job.id, stage, 'failed']);
    if (stage === 'encode') {
      assert.equal(failure.reason, 'encoder_exit');
      assert.ok(Number.isInteger(failure.exitCode) && failure.exitCode !== 0);
    } else assert.equal(failure.reason, 'ENOSPC');
  }
});

test('MP4 uses the visible clip span and resumes the underlying camera after an overlapping cut', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-track-video-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const startMs = 19470;
  const base = { id: 'base', cameraId: 'wide', startMs, durationMs: 300, motion: 'hold', keys: [] };
  const insert = { ...base, id: 'insert', cameraId: 'side', startMs: startMs + 100, durationMs: 100,
    framingKeys: [{ at: 0, distance: 5 }, { at: 1, distance: 2 }] };
  const disabled = { ...base, id: 'muted', cameraId: 'muted', startMs: 0, durationMs: 30000 };
  const [wide, side] = scene.cinematography.cameras;
  const cameras = [{ ...wide, id: 'muted', hidden: true }, side, wide];
  const project = { ...scene, cinematography: { cameras, shots: [disabled, base, insert] } };
  const done = Promise.withResolvers();
  const poses = [];
  const size = { width: 480, height: 480 };
  const blue = png('blue', size.width, size.height);
  const red = png('red', size.width, size.height);
  const movies = new TimelineVideoExporter(directory, async () => project, async (_id, _revision, frame) => {
    poses.push(frame.view);
    return { png: frame.view.yaw ? red : blue, ...size };
  }, job => { if (job.state !== 'rendering') done.resolve(job); });
  await movies.start({ projectId: project.projectId, revision: project.revision, fps: 30, resolution: 480 });
  const result = await done.promise;
  assert.equal(result.state, 'completed', result.error);
  assert.equal(result.frames, 9);
  assert.deepEqual(poses.map(p => p.yaw), [0, 90, 90, 90, 0]);
  assert.equal(poses[1].distance, 5);
  assert.ok(poses[2].distance > poses[3].distance);
  const pixels = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', result.path, '-vf', 'scale=1:1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  assert.deepEqual(Array.from({ length: pixels.length / 3 }, (_, i) => pixels[i * 3] > pixels[i * 3 + 2]),
    [false, false, false, true, true, true, false, false, false]);
  assert.deepEqual(decodedSize(result.path), size);
});

test('a portrait camera exports its composed frame independently of editor dimensions', () => {
  const frame = { view, resolution:720, aspect:9/16, shotAspect:9/16 };
  assert.deepEqual(videoFrameSize(frame,1200,500),{width:720,height:1280});
  const next = {...frame,shotAspect:16/9,size:{width:720,height:1280}};
  assert.deepEqual(videoFrameSize(next,400,800),next.size);
});

test('export samples the connected transition through the shooting camera at the selected composition', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-transition-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const a = { ...view, distance: 8, target: [0,0,0], fov: 40 };
  const b = { ...a, yaw: 90, distance: 4, target: [2,1,0], fov: 70 };
  const shot = { id:'first',cameraId:'camera',durationMs:1000,motion:'hold',keys:[],view:a };
  const project = {...scene,cinematography:{cameras:[{id:'camera',name:'A',aspect:1,view:a}],shots:[
    shot,{...shot,id:'cut',transition:{kind:'continuous',from:'first',to:'last'}},{...shot,id:'last',view:b}
  ]}};
  const done=Promise.withResolvers(), still=png('gray',480,480);
  let count=0;
  const movies=new TimelineVideoExporter(dir,async()=>project,async(_id,_revision,frame)=>{
    assert.deepEqual(videoFrameSize(frame,800,600),{width:480,height:480});
    // Reference sampleClip after compileTransition + writeSamples at 24 fps.
    const expectedX=[1,1.1249936786240076][count];
    const t=(500+count++*1000/24)/1000;
    assert.ok(Math.abs(frame.view.target[0]-expectedX)<1e-9);
    assert.ok(Math.abs(frame.view.fov-(40+30*t))<1e-9);
    return {png:still,width:480,height:480};
  },job=>{if(job.state!=='rendering')done.resolve(job);});
  await movies.start({...request,startMs:1500,endMs:1580,fps:24,resolution:480});
  const result=await done.promise;
  assert.equal(result.state,'completed',result.error);
  assert.equal(count,2);
  assert.deepEqual(decodedSize(result.path),{width:480,height:480});
});

test('animated environments capture every frame even when the shooting camera is stationary', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-sky-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const size = { width: 480, height: 480 }, still = png('blue', size.width, size.height);
  const chimney = { objectId: 'chimney', position: [0,0,0], rotation: [0,0,0], parts: [],
    smokeEmitter: { offset: [0,1,0], wind: [1,0,0] } };
  const spray = { objectId: 'rain', position: [0,0,0], rotation: [0,0,0], parts: [],
    particleField: { kind: 'rain', offset: [0,0,0], size: [20,7,20] } };
  for (const environment of [{ island: { objects: [] } }, { modeling: { lighting: 'sky', objects: [] } },
      { modeling: { lighting: 'studio', objects: [], softboxes: [{ positionKeys: [
        { time: 0, position: [1,1,0] }, { time: 300, position: [2,1,0] }] }] } },
      { modeling: { lighting: 'studio', objects: [spray] } },
      { modeling: { lighting: 'studio', objects: [chimney] } }]) {
    const project = { ...scene, ...environment, cinematography: {
      cameras: [{ id: 'wide', view }], shots: [{ id: 'hold', cameraId: 'wide', durationMs: 300, motion: 'hold', keys: [] }]
    } };
    const done = Promise.withResolvers();
    let captures = 0;
    const movies = new TimelineVideoExporter(dir, async () => project, async (_id, _revision, frame) => {
      if (environment.modeling?.objects.length || environment.modeling?.softboxes)
        assert.equal(frame.sceneTimeMs, Math.round(captures * 1000 / 30));
      captures++;
      return { ...size, png: still };
    }, job => { if (job.state !== 'rendering') done.resolve(job); });
    await movies.start({ projectId: scene.projectId, revision: scene.revision, fps: 30, resolution: 480 });
    const result = await done.promise;
    assert.equal(result.state, 'completed', result.error);
    assert.equal(captures, 9);
  }
});
