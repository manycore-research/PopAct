import { paintPixels } from '../../shared/weathering';
import type { ModelPart } from '../../shared/modeling';

export function paintMaps(finish: NonNullable<ModelPart['material']>) {
  const { size, albedo, packed } = paintPixels(finish);
  function canvasFor(pixels: Uint8ClampedArray<ArrayBuffer>) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, size, size), 0, 0);
    return canvas;
  }
  return { color: canvasFor(albedo), surface: canvasFor(packed) };
}
