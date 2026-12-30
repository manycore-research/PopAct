import { Asset, type AppBase, type GraphNode } from 'playcanvas';
import type { GLTF } from '@gltf-transform/core';
import { useOfflineFallbacks as applyOfflineFallbacks } from '../../shared/glb-compat';

async function offlineGlb(file: File) {
  const header = new DataView(await file.slice(0, 20).arrayBuffer());
  if (header.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== file.size || header.getUint32(16, true) !== 0x4e4f534a)
    throw new Error('Invalid GLB');
  const end = 20 + header.getUint32(12, true);
  if (end > file.size) throw new Error('Invalid GLB JSON chunk');
  const json: GLTF.IGLTF = JSON.parse(await file.slice(20, end).text());
  if (!applyOfflineFallbacks(json)) return file;
  const data = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(data.byteLength / 4) * 4).fill(0x20);
  padded.set(data);
  header.setUint32(12, padded.byteLength, true);
  header.setUint32(8, 20 + padded.byteLength + file.size - end, true);
  return new File([header.buffer as ArrayBuffer, padded, file.slice(end)], file.name, { type: file.type });
}

function localResource(resource: { uri?: string }, done: (error: string | null, result: null) => void) {
  const external = resource.uri && !/^(data:|blob:)/i.test(resource.uri);
  done(external ? 'The model references a separate file' : null, null);
}

export async function loadLocalAsset(app: AppBase, file: File, splats: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!splats && file.name.toLowerCase().endsWith('.glb')) file = await offlineGlb(file);
  signal?.throwIfAborted();
  const url = URL.createObjectURL(file);
  const resource = { processAsync: localResource };
  // PlayCanvas clones these tags onto each placed render entity.
  let nodeIndex = 0;
  const node = { postprocess(source: GLTF.INode, graphNode: GraphNode) {
    graphNode.tags.add('glb-node/' + nodeIndex++);
    if (source.extras?.popactGround === true) graphNode.tags.add('popact-ground');
  } };
  const options = { crossOrigin: null, image: resource, buffer: resource, node };
  const asset = new Asset(file.name, splats ? 'gsplat' : 'container', { url, filename: file.name }, {}, options);
  let cancel: (() => void) | undefined;
  try {
    app.assets.add(asset);
    await new Promise<void>((resolve, reject) => {
      cancel = () => reject(new Error('Model loading cancelled'));
      signal?.addEventListener('abort', cancel, { once: true });
      asset.once('load', resolve);
      asset.once('error', reject);
      app.assets.load(asset);
    });
    return asset;
  } catch (error) {
    app.assets.remove(asset);
    asset.unload();
    throw error;
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
    URL.revokeObjectURL(url);
  }
}
