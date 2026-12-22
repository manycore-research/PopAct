import type { Language, Message } from './i18n/locale';
import { generationProviders, providerIds } from '../shared/generation-profiles';
import type { AssetGeneration } from '../shared/model-library';
import { cardTimeLabel } from './card-time';
import { readPreference } from './lib/preferences';

export type ModelFormat = 'Mesh' | '3DGS';
export type AssetFormat = ModelFormat | 'Light' | 'Studio';
export const maxAssetNameLength = 100;

export function assetFormatLabel(format: AssetFormat, t: (message: Message) => string) {
  if (format === 'Studio') return t('assets.studioModel');
  if (format === 'Light') return t('light.lights');
  return format === 'Mesh' ? t('assets.meshFormat') : format;
}

export interface LibraryAsset {
  id: string;
  fileRevision?: string;
  sceneModelKey?: string;
  byteLength?: number;
  name: string;
  format: AssetFormat;
  color: 'sand' | 'blue' | 'mint' | 'rose';
  savedAt: string;
  generation?: AssetGeneration;
  source?: 'scene';
  description: string;
  cover?: string;
}

function legacyGenerationProvider(id: string, taskId = id.replace(/^model-/, '')) {
  // Older generators encoded the service in their task and local asset IDs.
  if (taskId.startsWith('g1-task-') || /^g1-[a-f0-9]{64}$/.test(id)) return 'Lux3D';
  return generationProviders.find(name => taskId.startsWith(providerIds[name] + '-t-'));
}

export function assetSourceLabel(id: string, generation: AssetGeneration | undefined, library: 'local' | 'public',
  t: (message: Message, params?: Record<string, string>) => string) {
  let provider = generation?.provider;
  if (!provider) {
    provider = legacyGenerationProvider(id, generation?.id);
    if (provider === 'Custom') provider = t('api.custom');
  }
  if (provider) return t('assets.generatedBy', { provider });
  if (generation) return t('assets.generated');
  return t(library === 'local' ? 'assets.localImport' : 'assets.publicSource');
}

export function assetSavedLabel(asset: Pick<LibraryAsset, 'id' | 'source' | 'generation' | 'savedAt'>, now: Date,
  language: Language, t: Parameters<typeof cardTimeLabel>[3]) {
  const savedToLibrary = asset.source === 'scene' || !!asset.generation || !!legacyGenerationProvider(asset.id);
  return cardTimeLabel(Date.parse(asset.savedAt), now, language, t, savedToLibrary
    ? { minutesAgo: 'assets.catalogedMinutesAgo', at: 'assets.catalogedAt' }
    : { minutesAgo: 'assets.uploadedMinutesAgo', at: 'assets.uploadedAt' });
}

const libraryKey = 'studio.assets.local.v1';

export function readLocalAssets(): LibraryAsset[] {
  const raw = readPreference(libraryKey);
  if (raw) {
    try {
      const assets: unknown = JSON.parse(raw);
      if (Array.isArray(assets) && assets.every(asset => asset && typeof asset.id === 'string' &&
        typeof asset.name === 'string' && typeof asset.description === 'string' &&
        ['Mesh', '3DGS'].includes(asset.format) && ['sand', 'blue', 'mint', 'rose'].includes(asset.color) &&
        typeof asset.savedAt === 'string' && Number.isFinite(Date.parse(asset.savedAt)))) return assets;
    } catch {
      // Invalid legacy catalog.
    }
  }
  return [];
}

export { maxAssetBytes, maxAssetMiB } from '../shared/asset-limits';

const extensions: Record<ModelFormat, string[]> = {
  Mesh: ['glb', 'gltf', 'obj', 'fbx', 'stl'],
  '3DGS': ['ply', 'splat', 'ksplat', 'spz']
};
export const acceptedFiles = Object.values(extensions).flat().map(ext => '.' + ext).join(',');

export function assetFromFile(filename: string): (LibraryAsset & { format: ModelFormat }) | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 1) return null;
  const ext = filename.slice(dot + 1).toLowerCase();
  const format = (Object.keys(extensions) as ModelFormat[]).find(key => extensions[key].includes(ext));
  if (!format) return null;
  return {
    id: crypto.randomUUID(), name: filename.slice(0, dot), description: filename, format,
    color: format === 'Mesh' ? 'blue' : 'mint', savedAt: new Date().toISOString()
  };
}
