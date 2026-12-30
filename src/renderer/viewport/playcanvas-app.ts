import {
  AppBase, AppOptions, CameraComponentSystem, ContainerHandler, GSplatComponentSystem, GSplatHandler,
  LightComponentSystem, RenderComponentSystem,
  ScriptComponentSystem, TextureHandler, WebglGraphicsDevice, type RenderTarget
} from 'playcanvas';

// Screen-space shader uniforms and auto-sized post-processing passes must see the
// same dimensions as the framebuffer currently used for the shot.
export class ViewportGraphicsDevice extends WebglGraphicsDevice {
  shotTarget?: RenderTarget;
  override get width() { return this.shotTarget?.width ?? super.width; }
  override get height() { return this.shotTarget?.height ?? super.height; }
}

export function trackViewportSize(app: AppBase, canvas: HTMLCanvasElement, maxPixelRatio: number) {
  app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio, maxPixelRatio);
  let resizePending = true;
  function invalidate() {
    resizePending = true;
    app.renderNextFrame = true;
  }
  const observer = new ResizeObserver(invalidate);
  const restore = app.graphicsDevice.on('devicerestored', invalidate);
  observer.observe(canvas);
  // Resizing clears the WebGL buffer. Keep the previous frame visible until its replacement is drawn.
  function resize() {
    if (!resizePending) return;
    resizePending = false;
    app.graphicsDevice.resizeCanvas(Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight));
    app.renderNextFrame = true;
  }
  app.on('framerender', resize);
  app.once('destroy', () => {
    observer.disconnect();
    restore.off();
  });
  return { resize };
}

export function createViewportApp(canvas: HTMLCanvasElement, antialias = false, splats = false, alpha = false) {
  const options = new AppOptions();
  options.graphicsDevice = new ViewportGraphicsDevice(canvas, { antialias, alpha });
  options.componentSystems = [CameraComponentSystem, LightComponentSystem, RenderComponentSystem, ScriptComponentSystem];
  options.resourceHandlers = [TextureHandler, ContainerHandler];
  if (splats) {
    options.componentSystems.push(GSplatComponentSystem);
    options.resourceHandlers.push(GSplatHandler);
  }
  const app = new AppBase(canvas);
  try {
    app.init(options);
    return app;
  } catch (error) {
    app.destroy();
    throw error;
  }
}
