import { maxAssetNameLength, readLocalAssets, type LibraryAsset } from './asset-library';

const listeners = new Set<(assets: LibraryAsset[]) => void>();
export function subscribeAssets(listener: (assets: LibraryAsset[]) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Previous releases seeded these IDs without storing their bundled files. A relinked
// file is user data and keeps its catalog entry when the library is upgraded.
const bundledAssetIds = new Set(['vase', 'lamp', 'car', 'headphones', 'cafe', 'studio', 'courtyard', 'showroom',
  'arch', 'chair', 'garden', 'gallery']);

// Keep large model files out of the catalog so listing assets never reads model bytes.
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('studio-asset-library', 3);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion === 0) {
        db.createObjectStore('files');
        const assets = readLocalAssets().filter(asset => !bundledAssetIds.has(asset.id));
        db.createObjectStore('catalog').put(assets, 'local');
        return;
      }
      const tx = request.transaction!;
      const catalog = tx.objectStore('catalog');
      const assets = catalog.get('local');
      // Backfill sizes once using File metadata, without loading model contents.
      const sizes = new Map<IDBValidKey, number>();
      const files = tx.objectStore('files').openCursor();
      files.onsuccess = () => {
        const cursor = files.result;
        if (cursor) {
          sizes.set(cursor.key, (cursor.value as File).size);
          cursor.continue();
          return;
        }
        const existing: LibraryAsset[] = assets.result;
        const retained = event.oldVersion === 1
          ? existing.filter(asset => !bundledAssetIds.has(asset.id) || sizes.has(asset.id)) : existing;
        catalog.put(retained.map(asset => ({ ...asset, byteLength: sizes.get(asset.id) })), 'local');
      };
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = () => { database = undefined; reject(request.error); };
  });
  return database;
}

export async function storedAssets(): Promise<LibraryAsset[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('catalog').objectStore('catalog').get('local');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function storedFile(id: string): Promise<File | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('files').objectStore('files').get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Generated and simplified GLBs stay addressable by ID without creating a catalog entry.
export async function storeModelOutput(id: string, file: File): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    const files = tx.objectStore('files');
    const lookup = files.getKey(id);
    lookup.onsuccess = () => {
      if (lookup.result === undefined) files.add(file, id);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Model output transaction aborted'));
  });
}

// Read-modify-write in one transaction so imports, repairs, renames and deletes cannot overwrite each other.
export async function changeStoredAsset(id: string, replacement?: { asset: LibraryAsset; file: File; repair: boolean }): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['catalog', 'files'], 'readwrite');
    const catalog = tx.objectStore('catalog');
    const request = catalog.get('local');
    let next: LibraryAsset[];
    request.onsuccess = () => {
      const existing: LibraryAsset[] = request.result;
      const current = replacement?.repair ? existing.find(asset => asset.id === id) : undefined;
      if (replacement?.repair && !current) {
        tx.abort();
        return;
      }
      next = existing.filter(asset => asset.id !== id);
      if (replacement) {
        const asset = { ...replacement.asset, byteLength: replacement.file.size };
        if (current) {
          asset.name = current.name;
          asset.fileRevision = crypto.randomUUID();
          delete asset.sceneModelKey;
        }
        next.unshift(asset);
        tx.objectStore('files').put(replacement.file, id);
      } else tx.objectStore('files').delete(id);
      catalog.put(next, 'local');
    };
    tx.oncomplete = () => {
      for (const listener of listeners) listener(next);
      resolve();
    };
    tx.onabort = () => reject(tx.error ?? new Error('Asset storage transaction aborted'));
  });
}

// Apply metadata only to the same file revision, even if the asynchronous read outlives a repair.
export async function updateAssetMetadata(asset: LibraryAsset, fields: Partial<Pick<LibraryAsset, 'cover' | 'name'>>): Promise<boolean> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('catalog', 'readwrite');
    const catalog = tx.objectStore('catalog');
    const request = catalog.get('local');
    let next: LibraryAsset[] | undefined;
    request.onsuccess = () => {
      const assets: LibraryAsset[] = request.result;
      const current = assets.find(entry => entry.id === asset.id);
      if (!current || current.savedAt !== asset.savedAt || current.fileRevision !== asset.fileRevision) return;
      if (fields.cover && current.cover) return;
      next = assets.map(entry => entry === current ? { ...entry, ...fields } : entry);
      catalog.put(next, 'local');
    };
    tx.oncomplete = () => {
      if (next) for (const listener of listeners) listener(next);
      resolve(!!next);
    };
    tx.onabort = () => reject(tx.error ?? new Error('Asset cover transaction aborted'));
  });
}

export function storeAssetCover(asset: LibraryAsset, cover: string) {
  return updateAssetMetadata(asset, { cover });
}

export async function renameStoredAsset(asset: LibraryAsset, value: string) {
  const name = value.trim();
  if (!name || name.length > maxAssetNameLength) throw new Error('Invalid asset name');
  if (!await updateAssetMetadata(asset, { name })) throw new Error('Asset is missing or was replaced');
}
