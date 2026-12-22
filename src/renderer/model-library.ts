import type { ModelLibraryRequest, ModelLibraryResult, SceneModelAsset } from '../shared/model-library';
import { fileDigest, importedMesh } from './imported-mesh';
import { maxAssetBytes } from '../shared/asset-limits';
import type { LibraryAsset } from './asset-library';
import { changeStoredAsset, storeAssetCover, storedAssets, storedFile, updateAssetMetadata } from './asset-storage';

export async function placeableAssets(assets: LibraryAsset[]) {
  const result: LibraryAsset[] = [];
  for (const asset of assets) {
    if (asset.format !== 'Mesh') continue;
    const file = await storedFile(asset.id);
    if (file?.name.toLowerCase().endsWith('.glb') && file.size <= maxAssetBytes) result.push(asset);
  }
  return result;
}

export async function modelLibrary(request: ModelLibraryRequest): Promise<ModelLibraryResult> {
  if (request.kind === 'scene-model') {
    return storeRenderAsset(request.model, request.bytes);
  }
  if (request.kind === 'render-mesh') {
    const revision = async () => {
      const entry = (await storedAssets()).find(asset => asset.id === request.id);
      return entry?.fileRevision ?? entry?.savedAt;
    };
    return importedMesh(request, revision, async expected => {
      const file = await storedFile(request.id);
      // A relink between the catalog read and the file read invalidates this legacy checkpoint.
      return await revision() === expected ? file : undefined;
    });
  }
  const assets = await storedAssets();
  if (request.kind === 'list') {
    return (await placeableAssets(assets)).map(asset => ({ localAssetId: asset.id, name: asset.name, type: 'glb' as const }));
  }
  const entry = assets.find(asset => asset.id === request.id);
  if (request.kind === 'exists') return !!entry && !!await storedFile(request.id);
  if (request.kind === 'read') {
    const file = entry && await storedFile(entry.id);
    if (!file?.name.toLowerCase().endsWith('.glb') || file.size > maxAssetBytes) throw new Error('LOCAL_ASSET_UNAVAILABLE');
    return new Uint8Array(await file.arrayBuffer());
  }
  if (entry && await storedFile(entry.id)) return true;
  await storeLibraryModel(request.id, request.name, request.bytes, { generation: request.generation });
  return true;
}

async function storeRenderAsset(model: SceneModelAsset, bytes?: Uint8Array) {
  const assets = await storedAssets();
  let found = assets.some(asset => asset.sceneModelKey === model.key);
  for (const asset of assets) {
    if (asset.sceneModelKey === model.key || !model.aliases.includes(asset.id)) continue;
    const file = await storedFile(asset.id);
    if (!file || await fileDigest(file) !== model.key) continue;
    if (await updateAssetMetadata(asset, { sceneModelKey: model.key })) found = true;
  }
  if (found) return true;
  if (!bytes) return false;
  const id = 'scene-' + model.key;
  await storeLibraryModel(assets.some(asset => asset.id === id) ? crypto.randomUUID() : id,
    model.name, bytes, { source: 'scene', sceneModelKey: model.key });
  return true;
}

export async function storeLibraryModel(id: string, name: string, bytes: Uint8Array, origin: Pick<LibraryAsset, 'generation' | 'source' | 'sceneModelKey'>) {
  if (bytes.byteLength > maxAssetBytes) throw new Error('FILE_TOO_LARGE');
  const file = new File([new Uint8Array(bytes)], name + '.glb', { type: 'model/gltf-binary' });
  const asset: LibraryAsset = { id, name, format: 'Mesh', color: 'blue', description: file.name,
    savedAt: new Date().toISOString(), ...origin };
  await changeStoredAsset(id, { asset, file, repair: false }).catch(() => { throw new Error('STORAGE_FAILED'); });
  // Delivery is complete once the validated GLB is durable, even on a device without WebGL.
  void import('./asset-renderer').then(({ createAssetCover }) => createAssetCover(file, 'Mesh'))
    .then(cover => storeAssetCover(asset, cover)).catch(() => undefined);
}
