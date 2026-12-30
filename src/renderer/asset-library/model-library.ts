import type { ModelLibraryRequest, ModelLibraryResult } from '../../shared/model-library';
import { importedMesh } from './imported-mesh';
import { maxAssetBytes } from '../../shared/asset-limits';
import type { LibraryAsset } from './asset-library';
import { changeStoredAsset, storeAssetCover, storedAssets, storedFile, storeModelOutput } from './asset-storage';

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
  if (request.kind === 'list') {
    return (await placeableAssets(await storedAssets())).map(asset => ({ localAssetId: asset.id, name: asset.name, type: 'glb' as const }));
  }
  if (request.kind === 'store-output') {
    const file = modelFile(request.name, request.bytes);
    await storeModelOutput(request.id, file).catch(() => { throw new Error('STORAGE_FAILED'); });
    return true;
  }
  const file = await storedFile(request.id);
  if (request.kind === 'exists') return !!file;
  if (request.kind === 'read') {
    if (!file?.name.toLowerCase().endsWith('.glb') || file.size > maxAssetBytes) throw new Error('LOCAL_ASSET_UNAVAILABLE');
    return new Uint8Array(await file.arrayBuffer());
  }
  if (request.kind !== 'import') throw new Error('IMPORT_FAILED');
  if (!file) await storeLibraryModel(request.id, request.name, request.bytes);
  return true;
}

function modelFile(name: string, bytes: Uint8Array) {
  if (bytes.byteLength > maxAssetBytes) throw new Error('FILE_TOO_LARGE');
  return new File([new Uint8Array(bytes)], name + '.glb', { type: 'model/gltf-binary' });
}

export async function storeLibraryModel(id: string, name: string, bytes: Uint8Array, origin?: Pick<LibraryAsset, 'source'>) {
  const file = modelFile(name, bytes);
  const asset: LibraryAsset = { id, name, format: 'Mesh', color: 'blue', description: file.name,
    savedAt: new Date().toISOString(), ...origin };
  await changeStoredAsset(id, { asset, file, repair: false }).catch(() => { throw new Error('STORAGE_FAILED'); });
  // Delivery is complete once the validated GLB is durable, even on a device without WebGL.
  void import('./asset-renderer').then(({ createAssetCover }) => createAssetCover(file, 'Mesh'))
    .then(cover => storeAssetCover(asset, cover)).catch(() => undefined);
}
