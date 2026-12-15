import sharp from 'sharp';
import { maxDecalPngBytes } from '../shared/modeling';

export async function validateDecalPng(png: string) {
  try {
    const bytes = Buffer.from(png, 'base64');
    if (bytes.length > maxDecalPngBytes || bytes.toString('base64') !== png) throw new Error('Invalid PNG bytes');
    await sharp(bytes, { limitInputPixels: 2048 * 2048 }).raw().toBuffer();
  } catch (cause) {
    throw new Error('Decal must be a valid PNG up to 1 MiB and 4 megapixels.', { cause });
  }
}
