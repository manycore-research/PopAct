import {
  BLENDEQUATION_ADD, BLENDMODE_ONE_MINUS_SRC_ALPHA, BLENDMODE_ZERO, BlendState, Color,
  LAYERID_WORLD, PIXELFORMAT_RGBA8, RenderPass, RenderTarget, SHADER_FORWARD, Texture,
  type AppBase, type CameraComponent, type MeshInstance
} from 'playcanvas';
import type { ViewportGraphicsDevice } from '../viewport/playcanvas-app';

export const particleInstances = new WeakSet<MeshInstance>();
const erase = new BlendState(true, BLENDEQUATION_ADD, BLENDMODE_ZERO, BLENDMODE_ZERO);
const attenuate = new BlendState(true, BLENDEQUATION_ADD, BLENDMODE_ZERO, BLENDMODE_ONE_MINUS_SRC_ALPHA);

// Replay the shot's culled draw lists. Solid geometry writes depth, transparent
// foreground surfaces attenuate the layer, and only particles contribute color.
export function captureParticleLayer(app: AppBase, lens: CameraComponent, device: ViewportGraphicsDevice, width: number, height: number) {
  const world = app.scene.layers.getLayerById(LAYERID_WORLD);
  if (!world?.meshInstances.some(instance => particleInstances.has(instance))) return;
  const previous = device.getRenderTarget();
  const colorBuffer = new Texture(device, { name: 'Frozen particles', width, height, format: PIXELFORMAT_RGBA8, mipmaps: false });
  const target = new RenderTarget({ colorBuffer, depth: true });
  const pass = new RenderPass(device);
  try {
    pass.init(target);
    pass.setClearColor(new Color(0, 0, 0, 0));
    pass.setClearDepth(lens.clearDepth);
    const drawCallback = (instance: MeshInstance) => {
      const material = instance.material;
      if (material && particleInstances.has(instance)) {
        device.setBlendState(material.blendState);
      } else {
        device.setBlendState(material?.transparent ? attenuate : erase);
      }
    };
    pass.execute = () => {
      const layers = app.scene.layers;
      const water = layers.getLayerByName('Water');
      layers.layerList.forEach((layer, index) => {
        if (layer !== world && layer !== water) return;
        const transparent = layers.subLayerList[index];
        if (lens.layers.includes(layer.id) && layers.isEnabled(layer, transparent)) {
          app.renderer.renderForwardLayer(lens.camera, target, layer, transparent, SHADER_FORWARD, { drawCallback });
        }
      });
    };
    pass.render();
    device.setRenderTarget(target);
    device.updateBegin();
    const pixels = new Uint8ClampedArray(width * height * 4);
    device.readPixels(0, 0, width, height, pixels);
    if (device.isContextLost()) throw new Error('The particle capture context was lost.');
    return pixels;
  } finally {
    if (device.insideRenderPass) device.endRenderPass(pass);
    device.setDrawStates();
    device.setRenderTarget(previous);
    device.updateBegin();
    pass.destroy();
    target.destroy();
    colorBuffer.destroy();
  }
}
