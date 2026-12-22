import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { BrowserWindow } from 'electron';
import { z } from 'zod';
import { maxAssetBytes } from '../shared/asset-limits';
import { ModelGenerationError, type ModelAsset } from '../shared/model-generation';
import { meshIdPattern, type AssetGeneration, type SceneModelAsset, type ModelLibraryRequest, type ModelLibraryResult } from '../shared/model-library';
import { validateGlb } from './model-download';
import { inspectProjectGlb } from '../runtime/project-resources';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const model = z.object({ localAssetId: id, name: z.string(), type: z.literal('glb') });
const libraryErrors = new Set(['IMPORT_FAILED', 'STORAGE_FAILED', 'FILE_TOO_LARGE', 'LOCAL_ASSET_UNAVAILABLE']);
function failure(code = 'LIBRARY_UNAVAILABLE') { return new ModelGenerationError(code, 'The local model library could not complete this operation.'); }

export class DesktopModelLibrary {
  private readonly pending = new Map<string, {
    resolve: (value: ModelLibraryResult) => void; reject: (reason: Error) => void; timer: NodeJS.Timeout
  }>();
  constructor(private readonly window: BrowserWindow) {}

  private request(request: ModelLibraryRequest): Promise<ModelLibraryResult> {
    const key = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.complete(key, null), 45_000);
      this.pending.set(key, { resolve, reject, timer });
      try { this.window.webContents.send('studio:model-library-request', key, request); }
      catch { this.complete(key, null); }
    });
  }
  complete(key: string, result: ModelLibraryResult | null, code?: string) {
    const pending = this.pending.get(key);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(key);
    if (result === null || code) pending.reject(failure(code && libraryErrors.has(code) ? code : undefined));
    else pending.resolve(result);
  }
  stop() { for (const key of this.pending.keys()) this.complete(key, null); }

  async listAssets(): Promise<ModelAsset[]> { return z.array(model).parse(await this.request({ kind: 'list' })); }
  async renderMesh(account: string, siteKey: string, region: string, id: string, resourceId: string) {
    const result = await this.request({ kind: 'render-mesh', id, resourceId, account, siteKey, region });
    return result === false ? undefined : z.string().regex(meshIdPattern).parse(result);
  }
  async readAsset(localAssetId: string): Promise<Uint8Array> {
    const result = await this.request({ kind: 'read', id: id.parse(localAssetId) });
    if (!(result instanceof Uint8Array) || result.byteLength > maxAssetBytes) throw failure('LOCAL_ASSET_UNAVAILABLE');
    return result;
  }
  async exportAsset(localAssetId: string, directory: string) {
    const bytes = await this.readAsset(localAssetId);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await mkdir(directory, { recursive: true });
    const path = join(directory, sha256 + '.glb');
    const temporary = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
      return { path, sha256, bytes: bytes.length };
    } finally { await rm(temporary, { force: true }); }
  }

  async exists(localAssetId: string) { return (await this.request({ kind: 'exists', id: id.parse(localAssetId) })) === true; }
  async importFile(path: string) {
    const extension = extname(path);
    if (!isAbsolute(path) || extension.toLowerCase() !== '.glb' || !(await stat(path)).isFile())
      throw new ModelGenerationError('INVALID_GLB', 'Choose a local GLB file by absolute path.');
    const file = await open(path, 'r');
    let bytes: Buffer;
    try {
      const info = await file.stat();
      if (info.size > maxAssetBytes) throw failure('FILE_TOO_LARGE');
      if (!info.isFile()) throw failure('IMPORT_FAILED');
      bytes = Buffer.alloc(info.size);
      for (let offset = 0; offset < bytes.length;) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw failure('IMPORT_FAILED');
        offset += bytesRead;
      }
    } finally { await file.close(); }
    const name = basename(path, extension).slice(0, 100) || 'Model';
    return this.importGlb(name, bytes);
  }

  async importGlb(name: string, bytes: Uint8Array) {
    validateGlb(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const { resourceId, min, max } = await inspectProjectGlb(bytes);
    const localAssetId = 'glb-' + resourceId;
    await this.importAsset(localAssetId, name, bytes);
    // Undo the library's unit-length normalization when preserving authored world coordinates.
    const size = Math.max(...max.map((n, i) => n - min[i]));
    return { localAssetId, sourceInstance: { name, position: [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2],
      scale: [size, size, size] } };
  }
  async storeSceneModel(model: SceneModelAsset, load: () => Promise<Uint8Array>) {
    if (await this.request({ kind: 'scene-model', model }) === true) return;
    const bytes = await load();
    if (bytes.byteLength > maxAssetBytes) throw failure('FILE_TOO_LARGE');
    if (await this.request({ kind: 'scene-model', model, bytes }) !== true) throw failure('STORAGE_FAILED');
  }
  async importAsset(localAssetId: string, name: string, bytes: Uint8Array, generation?: AssetGeneration) {
    if (bytes.byteLength > maxAssetBytes) throw failure('FILE_TOO_LARGE');
    if (await this.request({ kind: 'import', id: id.parse(localAssetId), name, bytes, generation }) !== true) throw failure('STORAGE_FAILED');
  }
}
