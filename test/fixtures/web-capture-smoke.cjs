// CLI-only Electron regression. Uses a private, offscreen render target and no editor session.
const { app, protocol } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { TimelineVideoExporter } = require('../../dist/node/desktop/timeline-video');
const { galleryVideoMetadata } = require('../../dist/node/desktop/cloud-video-file');
const { openWebCapture } = require('../../dist/node/desktop/web-scene-capture');
const { captureWebCover, captureWebFramePixels, webCoverFrame } = require('../../dist/node/desktop/web-project-cover');
const { webFrame } = require('../../dist/node/shared/web-frame');
const { webScene } = require('../../dist/node/shared/web-scene');
const sharp = require('sharp');
const dir = mkdtempSync(join(tmpdir(), 'web-capture-smoke-'));
app.setPath('userData', dir);
app.dock?.hide();
app.on('window-all-closed', () => {});
protocol.registerSchemesAsPrivileged([{ scheme: 'studio-web', privileges: { standard: true, secure: true } }]);
const scene = {
  projectId: 'fixture', revision: 1,
  webScene: webScene.parse({ version: 1, width: 640, height: 480, durationMs: 15000, sourceHash: 'f'.repeat(64) }),
  webSource: `<!doctype html><style>body{margin:0;background:#000}div{display:flex}</style>
    <div><canvas width="320" height="240"></canvas><canvas width="320" height="240"></canvas></div>
    <script>
      const [a,b] = document.querySelectorAll('canvas');
      const ctx = a.getContext('2d');
      const gl = b.getContext('webgl2');
      if (!gl || window.require || window.studio) throw Error('Invalid Web runtime.');
      PopAct.register({async renderAt(ms, frame) {
        document.body.style.background = ms === 8500 ? '#ff0000' : '#000000';
        ctx.fillStyle = frame.selectedId ? '#ff00ff' : '#00ff00';
        ctx.fillRect(0,0,320,240);
        gl.clearColor(0,0,1,1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }});
    </script>`
};

async function smoke() {
  const viewport = await openWebCapture(scene, AbortSignal.timeout(45000));
  try {
    for (const time of [8500, 3000, 8500]) {
      const { png } = await viewport.capture('fixture', 1, { sceneTimeMs: time, resolution: 480 });
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 640);
      assert.equal(info.height, 480);
      function pixel(x, y) {
        const start = 3 * (x + y * info.width);
        return [...data.subarray(start, start + 3)];
      }
      assert.deepEqual(pixel(100, 100), [0, 255, 0]);
      assert.deepEqual(pixel(500, 100), [0, 0, 255]);
      assert.deepEqual(pixel(300, 400), [time === 8500 ? 255 : 0, 0, 0]);
      const { bitmap } = await viewport.captureBitmap('fixture', 1, { sceneTimeMs: time, resolution: 480 });
      for (const [x, y] of [[100, 100], [500, 100], [300, 400]]) {
        const offset = 4 * (x + y * info.width);
        const [b, g, r, a] = bitmap.subarray(offset, offset + 4);
        assert.deepEqual([r, g, b, a], [...pixel(x, y), 255], 'video pixels match the same still and orientation');
      }
    }
    console.log('Web capture OK');
  } finally { viewport.close(); }
  const exitFrame = { ...webFrame(scene, 8500), selectedId: 'editor-selection' };
  const cover = webCoverFrame.parse({ sourceHash: scene.webScene.sourceHash,
    frame: exitFrame, crop: { left: 0.25, top: 0, right: 0.75, bottom: 1 } });
  const note = await captureWebFramePixels(scene, cover, 1280);
  const notePixels = sharp(note);
  const { width, height } = await notePixels.metadata();
  assert.deepEqual([width, height], [320, 480]);
  const notePixel = await notePixels.extract({ left: 100, top: 400, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual([...notePixel], [255, 0, 0], 'the annotation captures the Web frame at 8500 ms');
  const image = await captureWebCover(scene, cover);
  const { data, info } = await sharp(Buffer.from(image.split(',')[1], 'base64')).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [213, 320], 'the cover preserves the visible editor crop');
  function coverPixel(x, y) {
    const start = 3 * (x + y * info.width);
    return [...data.subarray(start, start + 3)];
  }
  assert.ok(coverPixel(10, 10)[1] > 245, 'the capture keeps the canvas and excludes editor selection');
  assert.ok(coverPixel(200, 10)[2] > 245, 'the capture keeps the WebGL canvas');
  assert.ok(coverPixel(100, 250)[0] > 245, 'the cover uses the exit frame time');
  console.log('Web exit cover OK');
  const finished = Promise.withResolvers();
  const movies = new TimelineVideoExporter(dir, async () => scene, () => {
    throw new Error('Unexpected editor capture.');
  }, status => { if (status.state !== 'rendering') finished.resolve(status); });
  const job = await movies.startSnapshot({ projectId: scene.projectId, revision: 1, fps: 30, format: 'mp4', resolution: 1080 }, {
    scene, open: signal => openWebCapture(scene, signal)
  }, false);
  const result = await finished.promise;
  assert.equal(result.id, job.id);
  assert.equal(result.state, 'completed', result.error);
  assert.equal(result.frames, 450);
  assert.ok(result.timing, 'the first completed status includes its final timing');
  for (const stage of ['sampleMs', 'renderMs', 'readbackMs', 'resizeMs', 'bitmapReadyMs']) {
    const timing = result.timing.perFrame[stage];
    assert.ok(timing && timing.p95 >= timing.p50, 'expected capture timings for ' + stage);
  }
  assert.equal(result.timing.pngBytes, 0, 'Web video bypasses PNG encoding');
  assert.equal(result.timing.bitmapBytes, 1440 * 1080 * 4 * result.frames, 'every BGRA frame reaches the encoder');
  const media = await galleryVideoMetadata(result.path, 450);
  assert.equal(media.durationMs, 15000);
  assert.equal(media.resolution, 1080);
  console.log('Encoded', result.frames, 'frames', media);
}

app.whenReady().then(smoke).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
