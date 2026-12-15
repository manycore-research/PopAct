import {
  ADDRESS_REPEAT, EnvLighting, PIXELFORMAT_RGBA8, TEXTUREPROJECTION_EQUIRECT, TEXTURETYPE_RGBP, Texture,
  type GraphicsDevice
} from 'playcanvas';
import type { ModelScene } from '../../shared/modeling';

type Environment = NonNullable<ModelScene['reflectionEnvironment']>;

export function bakeStudioReflections(device: GraphicsDevice, environment: Environment) {
  const width = 256, height = 128;
  const source = new Texture(device, {
    name: 'Studio reflection source', width, height, format: PIXELFORMAT_RGBA8, type: TEXTURETYPE_RGBP,
    projection: TEXTUREPROJECTION_EQUIRECT, addressU: ADDRESS_REPEAT, mipmaps: true
  });
  let lightingSource: Texture | undefined;
  try {
    const pixels = source.lock() as Uint8Array;
    const { lower, upper, highlight, horizonBands, gradientElevation = [-.4, 1],
      highlightCenter = [.39, .83], highlightScale = [31, 17],
      bandFrequency = 49, bandPower = 8, bandDecay = 12 } = environment;
    const [lowElevation, highElevation] = gradientElevation;
    for (let row = 0; row < height; row++) {
      const v = 1 - (row + .5) / height;
      const elevation = Math.sin((v - .5) * Math.PI);
      const t = Math.min(1, Math.max(0, (elevation - lowElevation) / (highElevation - lowElevation)));
      const gradient = t * t * (3 - 2 * t);
      const horizon = Math.exp(-Math.abs(elevation) * bandDecay);
      for (let column = 0; column < width; column++) {
        // Convert PlayCanvas longitude (atan2(x, z)) into the source's atan2(z, x).
        const u = (1.25 - (column + .5) / width) % 1;
        const highlightWeight = Math.exp(-Math.hypot((u - highlightCenter[0]) * highlightScale[0],
          (v - highlightCenter[1]) * highlightScale[1]));
        const bandWeight = Math.max(0, Math.sin(u * bandFrequency)) ** bandPower * horizon;
        const gamma = lower.map((low, channel) => Math.sqrt(low + (upper[channel] - low) * gradient +
          highlight[channel] * highlightWeight + horizonBands[channel] * bandWeight));
        // Encode linear HDR radiance using PlayCanvas' RGBP texture format.
        const peak = Math.max(1, ...gamma);
        const alpha = Math.ceil((8 - peak) / 7 * 255);
        const scale = 8 - alpha * 7 / 255;
        const offset = 4 * (row * width + column);
        for (let channel = 0; channel < 3; channel++) pixels[offset + channel] = Math.round(gamma[channel] * 255 / scale);
        pixels[offset + 3] = alpha;
      }
    }
    source.unlock();
    lightingSource = EnvLighting.generateLightingSource(source, { size: 64 });
    return EnvLighting.generateAtlas(lightingSource, { numReflectionSamples: 64, numAmbientSamples: 128 });
  } finally {
    lightingSource?.destroy();
    source.destroy();
  }
}
