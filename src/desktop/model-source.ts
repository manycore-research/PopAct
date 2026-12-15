import { error } from './provider-transport';

import { maxModelImageBytes as MAX_MODEL_IMAGE_BYTES } from '../shared/model-generation';
export { MAX_MODEL_IMAGE_BYTES };
export const modelImageTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const jpegPngModelImageTypes = ['image/jpeg', 'image/png'] as const;

export type ModelSource = { mode: 'text'; prompt: string } | { mode: 'image'; bytes: Uint8Array; mime: string; additional?: { bytes: Uint8Array; mime: string }[] };
export type ModelMode = ModelSource['mode'];

export function validateModelImage(bytes: Uint8Array, mime: string) {
  if (!bytes.length || bytes.length > MAX_MODEL_IMAGE_BYTES) throw error('INVALID_IMAGE');
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  const jpeg = [255, 216, 255];
  if (mime === 'image/webp' && bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF' &&
      Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP') return;
  const signature = mime === 'image/png' ? png : mime === 'image/jpeg' ? jpeg : undefined;
  if (!signature || !signature.every((byte, i) => bytes[i] === byte)) throw error('INVALID_IMAGE');
}

export function imageDataUrl(input: Extract<ModelSource, { mode: 'image' }>) {
  validateModelImage(input.bytes, input.mime);
  return 'data:' + input.mime + ';base64,' + Buffer.from(input.bytes).toString('base64');
}
