// Measure an actual four-camera refresh, including copying each result into its visible tile.
import { CameraFrame, Color, Entity, TONEMAP_NEUTRAL } from 'playcanvas';
import { createViewportApp } from 'bench-renderer/playcanvas-app';
import { createBoxScene } from 'bench-renderer/box-scene';
import { createShotPreview, withShotPose } from 'bench-renderer/shot-preview';
import { atDisplaySize, quality, comparisonImage } from './preview-quality';
import { speakerProject } from '../../test/fixtures/project-inputs.cjs';
import { decodeScene } from '../../src/runtime/scene-file';
const project = decodeScene(speakerProject());

window.benchmark = async () => {
  const source = document.querySelector('canvas');
  const options = new URLSearchParams(location.search);
  const fixedDpr = Number(options.get('previewDpr'));
  if (fixedDpr && fixedDpr !== devicePixelRatio) throw Error('Unexpected device pixel ratio: ' + devicePixelRatio);
  const cssWidth = fixedDpr ? 480 : 480 / devicePixelRatio;
  const nativeWidth = Math.round(cssWidth * devicePixelRatio);
  const app = createViewportApp(source, options.get('msaa') === 'true');
  const device = app.graphicsDevice;
  const scene = createBoxScene(app, project);
  const camera = new Entity('Camera', app);
  camera.addComponent('camera', { clearColor: new Color(0.8, 0.85, 0.9) });
  app.root.addChild(camera);
  if (options.get('effects') === 'true') {
    const frame = new CameraFrame(app, camera.camera);
    frame.rendering.toneMapping = TONEMAP_NEUTRAL;
    frame.bloom.intensity = .018;
    frame.update();
  }
  const preview = createShotPreview(app, camera);
  const tiles = [20, 80, 140, 200].map(yaw => {
    const canvas = document.createElement('canvas');
    canvas.style.width = cssWidth + 'px';
    document.body.append(canvas);
    return { canvas, view: { yaw, pitch: 10, distance: 3, target: [0,.8,0] }, aspect: 16/9 };
  });
  device.setResolution(1920,1080);
  preview.setTiles(tiles);
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const samples = [];
  for (let i = 0; i < 16; i++) {
    await new Promise(resolve => setTimeout(resolve, 36));
    const start = performance.now();
    app.fire('framerender');
    for (const {canvas} of tiles) probe.drawImage(canvas, 0, 0, 1, 1);
    probe.getImageData(0, 0, 1, 1);
    if (i >= 4) samples.push(performance.now() - start);
  }
  // Compare every tile with its native-size render, also catching a Y flip or stale camera.
  function pixels(canvas) {
    probe.canvas.width = 120; probe.canvas.height = 68;
    probe.drawImage(canvas, 0, 0, 120, 68);
    return probe.getImageData(0, 0, 120, 68).data;
  }
  const errors = [], clarity = [], idleRgbMae = [];
  let comparison;
  for (const tile of tiles) {
    device.setResolution(tile.canvas.width,tile.canvas.height);
    withShotPose(app,camera,tile.view,()=>app.render());
    const reference = pixels(source), actual = pixels(tile.canvas);
    if (!reference.some((v,i)=>i%4===0 && Math.abs(v-reference[0])>24)) throw Error('Reference has no visible subject');
    let sum = 0;
    for (let i=0;i<reference.length;i++) sum += Math.abs(reference[i]-actual[i]);
    errors.push(sum/reference.length);
    if (fixedDpr || options.get('previewImage') === 'true') {
      const height = Math.round(nativeWidth / tile.aspect);
      device.setResolution(nativeWidth, height);
      withShotPose(app, camera, tile.view, () => app.render());
      const ref = atDisplaySize(source, nativeWidth, height);
      const shown = atDisplaySize(tile.canvas, nativeWidth, height);
      clarity.push({ yaw: tile.view.yaw, width: tile.canvas.width, height: tile.canvas.height,
        ...quality(ref.pixels, shown.pixels, nativeWidth) });
      if (tile.view.yaw === 80 && options.get('previewImage') === 'true')
        comparison = comparisonImage(ref.canvas, shown.canvas, tile.view.yaw);
    }
  }
  if (options.get('verifyEditor') === 'true') {
    if (fixedDpr && clarity.some(tile => tile.width !== nativeWidth || tile.rgbMae > 1))
      throw Error('A refreshing camera preview differs from the native reference');
    const tile = { ...tiles[0], aspect: 9 / 16 };
    device.setResolution(320, 240);
    preview.setTiles([tile]);
    await new Promise(resolve => setTimeout(resolve, 36));
    app.fire('framerender');
    const actual = pixels(tile.canvas);
    if (tile.canvas.width !== nativeWidth || tile.canvas.height !== Math.round(nativeWidth / tile.aspect)) throw Error('Preview lost its native size');
    device.setResolution(tile.canvas.width, tile.canvas.height);
    withShotPose(app,camera,tile.view,()=>app.render());
    const reference = pixels(source);
    errors.push(reference.reduce((sum,v,i)=>sum+Math.abs(v-actual[i]),0)/reference.length);
    if (fixedDpr) {
      device.setResolution(1920, 1080);
      preview.setTiles(tiles);
      app.fire('framerender');
      app.autoRender = false;
      app.fire('framerender');
      for (const tile of tiles) {
        if (tile.canvas.width !== nativeWidth) throw Error('Idle tile lost native resolution');
        device.setResolution(nativeWidth, tile.canvas.height);
        withShotPose(app, camera, tile.view, () => app.render());
        const ref = atDisplaySize(source, nativeWidth, tile.canvas.height);
        const shown = atDisplaySize(tile.canvas, nativeWidth, tile.canvas.height);
        const error = quality(ref.pixels, shown.pixels, nativeWidth).rgbMae;
        idleRgbMae.push(error);
        if (error > 1) throw Error('Idle camera image differs from the native reference');
      }
      let redundant = 0;
      const listener = app.on('prerender', () => redundant++);
      await new Promise(resolve => setTimeout(resolve, 40));
      app.fire('framerender');
      listener.off();
      if (redundant) throw Error('Static tiles kept rendering without changes');
    }
    preview.setTiles([]);
    app.fire('framerender');
  }
  if (Math.max(...errors) > 5 || device.gl.getError()) throw Error('Preview pixel check failed: '+errors);
  scene.destroy(); app.destroy();
  const sorted = samples.toSorted((a, b) => a - b);
  return { dpr: devicePixelRatio, cssWidth, nativeWidth, clarity, idleRgbMae, comparison,
    medianMs: (sorted[5] + sorted[6]) / 2, samples, meanPixelErrors: errors };
};
