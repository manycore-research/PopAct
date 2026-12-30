import { Vec3, type AppBase, type Entity } from 'playcanvas';
import { eye } from '../../shared/camera-geometry';
import type { CameraView } from '../../shared/project';

export function croppedWebFov(fov: number, visibleHeightRatio: number) {
  return Math.atan(Math.tan(fov * Math.PI / 360) * visibleHeightRatio) * 360 / Math.PI;
}

// Orbit input can advance while the page is still drawing the previous view.
export function createWebOverlayCamera(app: AppBase, orbit: Entity) {
  const camera = orbit.clone();
  camera.name = 'Web editor overlay camera';
  app.root.addChild(camera);
  orbit.camera!.enabled = false;
  const lens = camera.camera!;
  let fov = lens.fov;
  let visibleHeightRatio = 1;
  let displayedView: string | undefined;

  function resize(ratio: number) {
    visibleHeightRatio = ratio;
    lens.fov = croppedWebFov(fov, ratio);
  }

  function present(view: CameraView, depthChanged = false) {
    const key = JSON.stringify(view);
    if (key === displayedView && !depthChanged) return;
    displayedView = key;
    camera.setPosition(...eye(view));
    camera.lookAt(new Vec3(...view.target), new Vec3(...(view.up ?? [0, 1, 0])));
    lens.nearClip = view.near ?? lens.nearClip;
    lens.farClip = view.far ?? lens.farClip;
    fov = view.fov ?? fov;
    resize(visibleHeightRatio);
    // Draw on the page's acknowledgement before the next queued view is sent.
    app.render();
  }
  return { camera, resize, present };
}
