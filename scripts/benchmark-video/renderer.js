// CLI fixture for the real PlayCanvas capture, context bridge and desktop encoder.
import { CameraFrame, Color, Entity, TONEMAP_NEUTRAL } from 'playcanvas';
import { createViewportApp } from 'bench-renderer/playcanvas-app';
import { createBoxScene } from 'bench-renderer/box-scene';
import { capturePng } from 'bench-renderer/shot-preview';
import { speakerProject } from '../../test/fixtures/project-inputs.cjs';
import { decodeScene } from '../../src/runtime/scene-file';
const project = decodeScene(speakerProject());

const options = new URLSearchParams(location.search);
const app = createViewportApp(document.querySelector('canvas'), options.get('msaa') === 'true');
createBoxScene(app, project);
const camera = new Entity('Editor', app);
camera.addComponent('camera', { clearColor: new Color(0.8, 0.85, 0.9) });
app.root.addChild(camera);
camera.setPosition(2, 2, 3);
camera.lookAt(0, 0.8, 0);
app.graphicsDevice.setResolution(960, 540);
if (options.get('effects') === 'true') {
  const frame = new CameraFrame(app, camera.camera);
  frame.rendering.toneMapping = TONEMAP_NEUTRAL;
  frame.rendering.sceneDepthMap = true;
  frame.bloom.intensity = .018;
  frame.update();
}
app.render();
let renderCount = 0, resizeCount = 0;
app.on('prerender', () => { renderCount++; });
app.graphicsDevice.on('resizecanvas', () => { resizeCount++; });
const verifyEditor = options.get('verifyEditor') === 'true';
const exportTargets = new Set();
if (verifyEditor) app.on('postrender', () => {
  const target = app.graphicsDevice.shotTarget ?? app.graphicsDevice.videoTarget;
  if (target) exportTargets.add(target);
});
let captures = 0, pendingSnapshots = 0;
window.studio.onViewportExport((_projectId, _revision, frame) => {
  const overlapping = pendingSnapshots > 0;
  const canvas = app.graphicsDevice.canvas;
  let editor;
  if (verifyEditor) {
    if (captures++ === 15) app.graphicsDevice.setResolution(640, 960);
    app.render();
    editor = canvas.toDataURL();
  }
  const start = performance.now();
  const beforeRender = renderCount, beforeResize = resizeCount;
  const result = capturePng(app, camera, 1, undefined, frame);
  const syncMs = performance.now() - start;
  const renders = renderCount - beforeRender, resizes = resizeCount - beforeResize;
  if (verifyEditor && (canvas.toDataURL() !== editor || renders !== 1 || resizes !== 0 || exportTargets.size !== 1)) {
    throw new Error('Offscreen capture changed the editor pixels or redrew/resized its viewport.');
  }
  // Preserve sync vs async return behavior in each version of the preload.
  function measured(value) {
    return { ...value, syncMs, overlapping, renders, resizes };
  }
  if (!(result instanceof Promise)) return measured(result);
  pendingSnapshots++;
  return result.then(measured).finally(() => { pendingSnapshots--; });
});
