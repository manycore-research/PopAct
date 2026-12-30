import { CameraFrame, type AppBase, type Entity } from 'playcanvas';
import type { ShootingView } from '../../shared/camera-focus';
import { trackMaterialRefraction } from '../viewport/material-refraction';

type Optics = ShootingView['depthOfField'];
interface LensState { requested?: Optics }
const lenses = new WeakMap<Entity, LensState>();

// Resolve the requested lens immediately before drawing. Consecutive export frames
// keep the same GPU passes, while the editor and cameras without DOF use their normal pass.
export function setupShotLens(app: AppBase, camera: Entity, environmentFrame?: CameraFrame) {
  const state: LensState = {};
  lenses.set(camera, state);
  let frame = environmentFrame;
  let refraction = false;
  trackMaterialRefraction(app, camera.camera!, enabled => {
    refraction = enabled;
    if (frame) {
      frame.rendering.sceneColorMap = enabled;
      frame.update();
    }
  });
  function getFrame() {
    if (!frame) {
      frame = new CameraFrame(app, camera.camera!);
      frame.rendering.sceneColorMap = refraction;
      frame.rendering.samples = app.graphicsDevice.samples;
    }
    return frame;
  }
  const render = app.on('prerender', () => {
    const optics = state.requested;
    if (!optics) {
      if (!frame) return;
      frame.dof.enabled = false;
      frame.enabled = !!environmentFrame || frame.volumetricFog.enabled;
      if (frame.enabled) frame.update();
      return;
    }
    const shotFrame = getFrame();
    const dof = shotFrame.dof;
    dof.enabled = true;
    dof.nearBlur = true;
    dof.focusDistance = optics.focusDistance;
    // CameraFrame specifies its blur radius in units of a 540-line reference
    // image. Opening the iris both narrows the sharp interval and enlarges bokeh.
    dof.focusRange = Math.max(.001, optics.focusDistance * optics.aperture * .032);
    dof.blurRadius = Math.min(28, 14 / optics.aperture);
    shotFrame.enabled = true;
    shotFrame.update();
  });
  app.once('destroy', () => {
    render.off();
    if (frame && !environmentFrame) frame.destroy();
    lenses.delete(camera);
  });
  return getFrame;
}

export function requestShotLens(camera: Entity, optics?: Optics) {
  const state = lenses.get(camera);
  if (!state) return;
  const previous = state.requested;
  state.requested = optics;
  return previous;
}
