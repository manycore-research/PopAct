import { PIXELFORMAT_RGB8, RenderTarget, Texture, type AppBase } from 'playcanvas';
import { ViewportGraphicsDevice } from '../viewport/playcanvas-app';

export class ShotRenderTarget {
  readonly target: RenderTarget;
  readonly readTarget: RenderTarget;

  constructor(readonly device: ViewportGraphicsDevice, width: number, height: number) {
    const colorBuffer = new Texture(device, { name: 'Shot frame', width, height, format: PIXELFORMAT_RGB8, mipmaps: false });
    this.target = new RenderTarget({ colorBuffer, samples: device.samples, stencil: device.supportsStencil });
    // The resolved color texture must be bound to a single-sample framebuffer for readPixels.
    this.readTarget = this.target.samples === 1 ? this.target : new RenderTarget({ colorBuffer, depth: false });
  }

  private render<T>(app: AppBase, consume: (rendered: number) => T) {
    const { device, target } = this;
    let previousTarget = device.getRenderTarget();
    let backBuffer = device.backBuffer;
    // frameStart may recreate the real back buffer after a window resize. Redirect only
    // the render passes, including CameraFrame's bloom/compose passes that target the screen.
    const redirect = app.once('prerender', () => {
      backBuffer = device.backBuffer;
      previousTarget = device.getRenderTarget();
      device.backBuffer = target;
      device.shotTarget = target;
    });
    try {
      app.render();
      const rendered = performance.now();
      device.setRenderTarget(this.readTarget);
      device.updateBegin();
      return consume(rendered);
    } finally {
      redirect.off();
      if (device.shotTarget === target) {
        device.shotTarget = undefined;
        device.backBuffer = backBuffer;
        device.setRenderTarget(previousTarget);
        device.updateBegin();
      }
    }
  }

  capture(app: AppBase) {
    return this.render(app, rendered => {
      const { width, height } = this.target;
      const pixels = new Uint8ClampedArray(width * height * 4);
      this.device.readPixels(0, 0, width, height, pixels);
      if (this.device.isContextLost()) throw new Error('The video render context was lost.');
      return { pixels, rendered, read: performance.now() };
    });
  }

  drawPreview(app: AppBase, ctx: CanvasRenderingContext2D) {
    const { device } = this;
    const source = device.canvas as HTMLCanvasElement;
    const { width, height } = this.target;
    this.render(app, () => {
      // Stage the resolved tile in the canvas for a GPU-to-GPU 2D canvas copy.
      // PlayCanvas supplies its own MSAA back buffer; the actual WebGL canvas is single-sample.
      const gl = device.gl;
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      try {
        // Large/portrait tiles can exceed the editor canvas in either dimension.
        for (let y = 0; y < height; y += source.height) {
          const h = Math.min(source.height, height - y);
          for (let x = 0; x < width; x += source.width) {
            const w = Math.min(source.width, width - x);
            device.setScissor(0, 0, w, h);
            gl.blitFramebuffer(x, y, x + w, y + h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            ctx.drawImage(source, 0, source.height - h, w, h, x, height - y - h, w, h);
          }
        }
      } finally {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, device.activeFramebuffer);
      }
    });
  }

  destroy() {
    if (this.readTarget !== this.target) this.readTarget.destroy();
    this.target.destroy();
    this.target.destroyTextureBuffers();
  }
}

const surfaces = new WeakMap<AppBase, { surface: ShotRenderTarget; release(): void }>();

export function videoRenderTarget(app: AppBase, width: number, height: number) {
  const current = surfaces.get(app);
  if (current?.surface.target.width === width && current.surface.target.height === height) return current.surface;
  const device = app.graphicsDevice;
  if (!(device instanceof ViewportGraphicsDevice)) throw new Error('Video export requires a WebGL viewport.');
  if (Math.max(width, height) > Math.min(device.maxTextureSize, device.maxRenderBufferSize))
    throw new Error('Video dimensions exceed the graphics device limit.');
  current?.release();
  const surface = new ShotRenderTarget(device, width, height);
  const cleanup = () => {
    unsubscribe();
    destroyed.off();
    surfaces.delete(app);
    surface.destroy();
  };
  const destroyed = device.once('destroy', cleanup);
  const unsubscribe = window.studio.onVideoExport(job => {
    if (job.state !== 'rendering') cleanup();
  });
  surfaces.set(app, { surface, release: cleanup });
  return surface;
}
