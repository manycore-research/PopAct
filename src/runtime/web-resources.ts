import { z } from 'zod';
import type { StudioProject } from '../shared/project';

const data = z.array(z.tuple([z.string(), z.string().startsWith('data:')])).max(512);

export function unpackWebResources(source: string) {
  const tag = source.match(/<script type="application\/json" id="popact-resources">([^<]*)<\/script>$/);
  return {
    html: tag ? source.slice(0, -tag[0].length) : source,
    resources: new Map(tag ? data.parse(JSON.parse(tag[1])) : [])
  };
}

export function webAssets(project: StudioProject) {
  const { resources } = unpackWebResources(project.webSource ?? '');
  const assets = new Map<string, Buffer>();
  const prefix = 'data:model/gltf-binary;base64,';
  for (const { assetId } of project.webScene?.objects ?? []) {
    if (!assetId || assets.has(assetId)) continue;
    const uri = resources.get(assetId);
    if (!uri?.startsWith(prefix)) throw new Error('Missing Web GLB: ' + assetId);
    const bytes = Buffer.from(uri.slice(prefix.length), 'base64');
    if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF' ||
        bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length)
      throw new Error('Invalid Web GLB: ' + assetId);
    assets.set(assetId, bytes);
  }
  return assets;
}
