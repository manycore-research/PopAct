import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { maxAssetBytes } from '../shared/asset-limits';

export function convertAsset(extension: string, buffer: ArrayBuffer): Promise<Uint8Array> {
  if (!['obj', 'fbx', 'stl', 'splat', 'ksplat', 'spz'].includes(extension) ||
      !(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > maxAssetBytes)
    throw new Error('Invalid preview asset.');
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'asset-conversion-worker.cjs'), {
      workerData: { extension, buffer }, transferList: [buffer]
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Asset conversion ended without a result (' + code + ').')));
  });
}
