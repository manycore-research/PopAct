import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { maxAssetBytes } from '../shared/asset-limits';
import { ModelGenerationError } from '../shared/model-generation';
import { useOfflineFallbacks } from '../shared/glb-compat';
import { DownloadHostError, fetchProviderResult } from './model-download-host';
import { openPromise, type Entry } from 'yauzl';
import { readZipEntry } from '../shared/zip-entry';
import type { GLTF } from '@gltf-transform/core';

function invalid() { return new ModelGenerationError('INVALID_GLB', 'The delivered GLB is invalid.'); }
function storage() { return new ModelGenerationError('STORAGE_FAILED', 'PopAct could not store the model on this device.'); }
function unavailable() { return new ModelGenerationError('DOWNLOAD_UNAVAILABLE', 'The download address is unavailable.'); }
function oversized(limit: number) { return new ModelGenerationError('FILE_TOO_LARGE', `The model exceeds the ${limit / (1024 * 1024)} MiB limit.`); }

export async function clearInterruptedDownloads(directory: string) {
  const files = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const file of files) {
    if (file.isFile() && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.glb$/i.test(file.name)) {
      await rm(join(directory, file.name), { force: true }).catch(() => undefined);
    }
  }
}

type DownloadPolicy =
  | { kind: 'allowlist'; hosts: readonly string[]; sha256: string }
  | { kind: 'provider-result'; configuredOrigin?: string; redirectHosts?: readonly string[]; sha256?: string };

function readAddress(value: string, base?: URL) {
  let url: URL;
  try { url = new URL(value, base); } catch { throw new DownloadHostError('url'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new DownloadHostError('url', url.hostname);
  return url;
}

export function validateGlb(bytes: Buffer) {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 ||
      bytes.readUInt32LE(8) !== bytes.length || bytes.readUInt32LE(16) !== 0x4e4f534a) throw invalid();
  let offset = 12;
  try {
    while (offset < bytes.length) {
      if (offset + 8 > bytes.length) throw invalid();
      const length = bytes.readUInt32LE(offset);
      const end = offset + 8 + length;
      if (length % 4 || end > bytes.length) throw invalid();
      if (offset === 12) {
        const json: GLTF.IGLTF = JSON.parse(bytes.toString('utf8', offset + 8, end));
        if (json.asset?.version !== '2.0' || !json.meshes?.some(mesh =>
          mesh.primitives?.some(primitive => Number.isInteger(primitive.attributes?.POSITION)))) throw invalid();
        if ([...(json.buffers ?? []), ...(json.images ?? [])].some(resource => resource.uri && !/^data:/i.test(resource.uri))) throw invalid();
        useOfflineFallbacks(json);
      }
      offset = end;
    }
  } catch { throw invalid(); }
}

async function readArchivedGlb(path: string, limit: number) {
  const zip = await openPromise(path, { autoClose: false, strictFileNames: true }).catch(() => { throw invalid(); });
  try {
    if (zip.entryCount > 1024) throw invalid();
    let model: Entry | undefined;
    for await (const entry of zip.eachEntry()) {
      if (!entry.fileName.toLowerCase().endsWith('.glb')) continue;
      const fileType = entry.externalFileAttributes >>> 28;
      if (model || entry.isEncrypted() || (fileType && fileType !== 8)) throw invalid();
      if (entry.uncompressedSize > limit) throw oversized(limit);
      model = entry;
    }
    if (!model) throw invalid();
    return await readZipEntry(zip, model);
  } catch (failure) {
    if (failure instanceof ModelGenerationError) throw failure;
    throw invalid();
  } finally {
    zip.close();
  }
}

export async function downloadModelGlb({ address, directory, policy, expectedBytes, retainAt, archive }: {
  address: string; directory: string; policy: DownloadPolicy; expectedBytes?: number; retainAt?: string; archive?: 'zip'
}): Promise<{ bytes: Uint8Array; sha256: string }> {
  // Official G1 delivery has its own 50 MiB settlement contract.
  const limit = policy.kind === 'allowlist' ? 50 * 1024 * 1024 : maxAssetBytes;
  let url = readAddress(address);
  const hosts = policy.kind === 'allowlist' ? policy.hosts : [url.hostname, ...(policy.redirectHosts ?? [])];
  const permitted = new Set(hosts.map(host => host.trim().toLowerCase()));
  if ((policy.kind === 'allowlist' || policy.sha256 !== undefined) && !/^[a-f0-9]{64}$/i.test(policy.sha256 ?? ''))
    throw invalid();
  if (expectedBytes !== undefined && (!Number.isSafeInteger(expectedBytes) || expectedBytes < 20)) throw invalid();
  if (expectedBytes !== undefined && expectedBytes > limit) throw oversized(limit);
  let response: Response | undefined;
  const signal = AbortSignal.timeout(90_000);
  for (let hop = 0; hop < 5; hop++) {
    const configuredOrigin = policy.kind === 'provider-result' && url.origin === policy.configuredOrigin;
    if (!permitted.has(url.hostname)) throw new DownloadHostError('host', url.hostname);
    if (url.port && !configuredOrigin) throw new DownloadHostError('port', url.hostname);
    try {
      // A user-selected API may also host its own files (including on an internal HTTPS proxy).
      // All other provider-supplied destinations must resolve to public addresses.
      response = policy.kind === 'provider-result' && !configuredOrigin ? await fetchProviderResult(url, signal)
        : await fetch(url, { signal, redirect: 'manual', credentials: 'omit', headers: { 'Accept-Encoding': 'identity' } });
    } catch (error) { throw error instanceof ModelGenerationError ? error : unavailable(); }
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const next = response.headers.get('location');
    await response.body?.cancel();
    if (!next || hop === 4) throw unavailable();
    url = readAddress(next, url);
  }
  if (!response?.ok || !response.body) {
    await response?.body?.cancel();
    if (response && [403,404,410].includes(response.status)) throw new ModelGenerationError('DOWNLOAD_EXPIRED', 'Check the original task for a current download address.');
    throw unavailable();
  }
  const reader = response.body.getReader();
  const path = join(directory, randomUUID() + '.glb');
  let file: Awaited<ReturnType<typeof open>> | undefined;
  let length = 0;
  try {
    const lengthHeader = response.headers.get('content-length');
    const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
    const declared = lengthHeader !== null && (!encoding || encoding === 'identity') ? Number(lengthHeader) : undefined;
    if (declared !== undefined && (!Number.isSafeInteger(declared) || declared < 0)) throw invalid();
    if (declared !== undefined && declared > limit) throw oversized(limit);
    await mkdir(directory, { recursive: true, mode: 0o700 }).catch(() => { throw storage(); });
    file = await open(path, 'wx', 0o600).catch(() => { throw storage(); });
    while (true) {
      const chunk = await reader.read().catch(() => { throw unavailable(); });
      if (chunk.done) break;
      length += chunk.value.length;
      if (length > limit) throw oversized(limit);
      await file.writeFile(chunk.value).catch(() => { throw storage(); });
    }
    await file.close();
    file = undefined;
    if (declared !== undefined && length !== declared) throw invalid();
    const bytes = archive === 'zip' ? await readArchivedGlb(path, limit) : await readFile(path).catch(() => { throw storage(); });
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if ((policy.sha256 && sha256 !== policy.sha256.toLowerCase()) ||
        (expectedBytes !== undefined && bytes.length !== expectedBytes)) throw invalid();
    validateGlb(bytes);
    if (retainAt) {
      if (archive) await writeFile(path, bytes, { flush: true }).catch(() => { throw storage(); });
      await rename(path, retainAt).catch(() => { throw storage(); });
    }
    return { bytes, sha256 };
  } finally {
    await reader.cancel().catch(() => undefined);
    await file?.close().catch(() => undefined);
    await rm(path, { force: true }).catch(() => undefined);
  }
}
