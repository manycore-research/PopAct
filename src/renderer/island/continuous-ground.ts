import { Entity, PIXELFORMAT_RGBA8, StandardMaterial, Texture, type AppBase } from 'playcanvas';
import type { ModelScene } from '../../shared/modeling';

function groundGrain(app: AppBase) {
  const size = 128;
  const texture = new Texture(app.graphicsDevice, { name: 'Ground grain', width: size, height: size, format: PIXELFORMAT_RGBA8 });
  const pixels = texture.lock() as Uint8Array;
  let seed = 3167;
  for (let i = 0; i < pixels.length; i += 4) {
    // Fine grain averages to a uniform surface in the distant mip levels.
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = 228 + (seed >>> 28) - 8;
    pixels.set([value, value, value, 255], i);
  }
  texture.unlock();
  return texture;
}

export function createGround(app: AppBase, camera: Entity) {
  const ground = new Entity('Ground', app);
  app.root.addChild(ground);
  const texture = groundGrain(app);
  const soil = new StandardMaterial();
  soil.diffuseMap = texture;
  // Give authored pavement depth priority even at grazing angles, where the
  // world-space gap between it and the continuous plane can round to one depth value.
  soil.depthBias = 4;
  soil.slopeDepthBias = 1;
  soil.gloss = 0;
  soil.update();
  ground.addComponent('render', { type: 'plane', material: soil, castShadows: false });

  let level = 0;
  let color: string | undefined;
  // Shot previews temporarily borrow the editor camera. Fit the ground for the
  // actual render pose and keep its texture anchored to whole world-space tiles.
  const beforeRender = app.on('prerender', () => {
    if (!ground.enabled) return;
    const { x, z } = camera.getPosition();
    const lens = camera.camera!;
    const tile = 4;
    const repeats = 2 * Math.ceil(lens.farClip * (1 + Math.max(1, lens.aspectRatio) *
      Math.tan(lens.fov * Math.PI / 360)) / tile) + 2;
    ground.setPosition(Math.round(x / tile) * tile, level, Math.round(z / tile) * tile);
    ground.setLocalScale(tile * repeats, 1, tile * repeats);
    if (soil.diffuseMapTiling.x !== repeats) {
      soil.diffuseMapTiling.set(repeats, repeats);
      soil.update();
    }
  });
  return {
    entity: ground,
    apply(settings: NonNullable<ModelScene['ground']>) {
      // A slight depth offset lets an authored road or floor meet the extension.
      level = settings.level - 0.005;
      if (color !== settings.color) {
        color = settings.color;
        soil.diffuse.fromString(color);
        soil.update();
      }
    },
    destroy() {
      beforeRender.off();
      ground.destroy();
      soil.destroy();
      texture.destroy();
    }
  };
}
