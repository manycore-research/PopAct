import { meshImportCheckpoint } from '../shared/mesh-import';
import type { LuxRealRegion } from '../shared/session';
import { checkpointKey } from './imported-mesh';
import { readPreference } from './lib/preferences';

export function hasSavedMeshImport(account: string, asset: string, revision: string, region: LuxRealRegion, siteKey: string) {
  const record = readPreference(checkpointKey(account, asset, revision, region, siteKey));
  if (!record) return false;
  try {
    const saved = meshImportCheckpoint.safeParse(JSON.parse(record));
    return saved.success && !!saved.data.meshId;
  } catch {
    return false;
  }
}
