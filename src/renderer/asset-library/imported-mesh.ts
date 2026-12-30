import { meshIdPattern } from '../../shared/model-library';
import { readPreference, savePreference } from '../lib/preferences';

export function checkpointKey(account: string, asset: string, revision: string, region: string, siteKey: string) {
  // Before the environment selector, domestic debug imports used SIT.
  let namespace = 'studio.debug-mesh-import.' + siteKey + '.v1.';
  if (siteKey === 'beta') namespace = 'studio.debug-mesh-import.beta-cn.v1.';
  if (siteKey === 'sit' || siteKey === 'beta-global') namespace = 'studio.debug-mesh-import.beta.v1.';
  return namespace + JSON.stringify([region, account, asset, revision]);
}

function resourceKey(site: string, account: string, resourceId: string) {
  return 'studio.imported-mesh.v1.' + JSON.stringify([site, account, resourceId]);
}

export async function fileDigest(file: File) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

export function rememberMesh(site: string, account: string, resourceId: string, meshId: string) {
  savePreference(resourceKey(site, account, resourceId), meshId);
}

export async function importedMesh(request: { siteKey: string; account: string; region: string; id: string; resourceId: string },
  getRevision: () => Promise<string | undefined>, getFile: (revision: string) => Promise<File | undefined>) {
  const { siteKey, account, resourceId } = request;
  const cached = readPreference(resourceKey(siteKey, account, resourceId));
  if (cached && meshIdPattern.test(cached)) return cached;
  const revision = await getRevision();
  if (!revision) return false;
  const record = readPreference(checkpointKey(account, request.id, revision, request.region, siteKey));
  if (!record) return false;
  let saved;
  try { saved = JSON.parse(record); } catch { return false; }
  if (!saved?.accepted || typeof saved.meshId !== 'string' || !meshIdPattern.test(saved.meshId)) return false;
  // Older checkpoints only identify the local revision. Verify its bytes before reusing the ID.
  const file = saved.resourceId ? undefined : await getFile(revision);
  const registeredResource = saved.resourceId ?? (file && await fileDigest(file));
  if (registeredResource !== resourceId) return false;
  rememberMesh(siteKey, account, resourceId, saved.meshId);
  return saved.meshId as string;
}
