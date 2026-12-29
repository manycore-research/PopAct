import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, readdir, rename, rm, rmdir, unlink, writeFile, type FileHandle } from 'node:fs/promises';
import type { GLTF } from '@gltf-transform/core';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { maxAssetBytes } from '../shared/asset-limits';
import { projectResource, type ProjectResource } from '../shared/project-assets';

function pathFor(projectFile: string, id: string, extension = '.glb') {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid project resource ID');
  return join(projectFile + '.assets', id + extension);
}

const maxWebSourceBytes = 128 * 1024 ** 2;

export async function readProjectWebSource(projectFile: string, sourceHash: string) {
  const filename = pathFor(projectFile, sourceHash, '.html');
  if (!(await lstat(projectFile + '.assets')).isDirectory()) throw new Error('Invalid project resource directory');
  const file = await lstat(filename);
  if (!file.isFile() || file.size > maxWebSourceBytes) throw new Error('Invalid project Web source file');
  return readFile(filename, 'utf8');
}

export async function storeProjectWebSource(projectFile: string, sourceHash: string, source: string) {
  const filename = pathFor(projectFile, sourceHash, '.html');
  const directory = projectFile + '.assets';
  try {
    if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid project resource directory');
    const file = await lstat(filename);
    if (!file.isFile() || file.size > maxWebSourceBytes) throw new Error('Invalid project Web source file');
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (Buffer.byteLength(source) > maxWebSourceBytes || createHash('sha256').update(source).digest('hex') !== sourceHash)
    throw new Error('Invalid Web project source.');
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid project resource directory');
  const temporary = filename + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, source, { flag: 'wx', mode: 0o600 });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function openProjectGlb(projectFile: string, resource: ProjectResource) {
  const path = pathFor(projectFile, resource.resourceId);
  if (!(await lstat(projectFile + '.assets')).isDirectory() || !(await lstat(path)).isFile())
    throw new Error('Expected a local model file');
  const file = await open(path, 'r');
  try {
    if ((await file.stat()).size !== resource.byteLength) throw new Error('Project model file size has changed');
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

// Picking a part needs the JSON header only, even when the GLB contains large textures.
export async function readProjectGlbJson(projectFile: string, resource: ProjectResource): Promise<GLTF.IGLTF> {
  const file = await openProjectGlb(projectFile, resource);
  try {
    async function read(size: number) {
      const buffer = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const { bytesRead } = await file.read(buffer, offset, size - offset);
        if (!bytesRead) throw new Error('Truncated GLB');
        offset += bytesRead;
      }
      return buffer;
    }
    const header = await read(20);
    const size = header.readUInt32LE(12);
    if (header.readUInt32LE(16) !== 0x4e4f534a || size > resource.byteLength - 20) throw new Error('Invalid GLB JSON chunk');
    return JSON.parse((await read(size)).toString('utf8'));
  } finally { await file.close(); }
}

export async function readProjectGlb(projectFile: string, resource: ProjectResource) {
  const file = await openProjectGlb(projectFile, resource);
  try {
    const bytes = await file.readFile();
    if (createHash('sha256').update(bytes).digest('hex') !== resource.resourceId)
      throw new Error('Project model file is damaged');
    return bytes;
  } finally { await file.close(); }
}

export async function copyProjectGlbs(source: string, target: string, resources: readonly ProjectResource[]) {
  if (!resources.length) return;
  if (!(await lstat(source + '.assets')).isDirectory()) throw new Error('Expected a project resource directory');
  await mkdir(target + '.assets');
  try {
    for (const resource of resources) {
      const from = pathFor(source, resource.resourceId);
      const to = pathFor(target, resource.resourceId);
      const file = await lstat(from);
      if (!file.isFile() || file.size !== resource.byteLength) throw new Error('Invalid project model file');
      await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(to)) hash.update(chunk);
      if (hash.digest('hex') !== resource.resourceId) throw new Error('Project model file is damaged');
    }
  } catch (error) {
    await removeProjectResources(target);
    throw error;
  }
}

type PinnedGlb = { file: FileHandle; resource: ProjectResource };

// Open the content-addressed files while the workspace still owns this revision.
// Their handles remain readable if the project is renamed or deleted during export.
export async function pinProjectGlbs(source: string, resources: readonly ProjectResource[], signal: AbortSignal) {
  const pinned: PinnedGlb[] = [];
  try {
    if (resources.length && !(await lstat(source + '.assets')).isDirectory()) throw new Error('Invalid asset directory');
    for (const resource of resources) {
      signal.throwIfAborted();
      const path = pathFor(source, resource.resourceId);
      if (!(await lstat(path)).isFile()) throw new Error('Expected a local model file');
      const file = await open(path, 'r');
      pinned.push({ file, resource });
      if ((await file.stat()).size !== resource.byteLength) throw new Error('Invalid project model size');
    }
    return pinned;
  } catch (error) {
    await Promise.all(pinned.map(({ file }) => file.close()));
    throw error;
  }
}

export async function copyPinnedGlbs(pinned: PinnedGlb[], target: string, signal: AbortSignal) {
  let created = false;
  try {
    signal.throwIfAborted();
    if (!pinned.length) return;
    await mkdir(target + '.assets');
    created = true;
    for (const { file, resource } of pinned) {
      signal.throwIfAborted();
      const hash = createHash('sha256');
      const checksum = new Transform({ transform(chunk, _encoding, next) { hash.update(chunk); next(null, chunk); } });
      await pipeline(file.createReadStream(), checksum,
        createWriteStream(pathFor(target, resource.resourceId), { flags: 'wx', mode: 0o600 }), { signal });
      if (hash.digest('hex') !== resource.resourceId) throw new Error('Project model file is damaged');
    }
  } catch (error) {
    if (created) await removeProjectResources(target);
    throw error;
  } finally {
    await Promise.all(pinned.map(({ file }) => file.close()));
  }
}

export async function removeProjectResources(projectFile: string) {
  const directory = projectFile + '.assets';
  const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!info?.isDirectory()) return;
  const entries = await readdir(directory, { withFileTypes: true });
  // Keep unrelated files if a user has put anything else in this sidecar directory.
  for (const entry of entries)
    if (entry.isFile() && /^[a-f0-9]{64}\.(?:glb|html)(?:\.[a-f0-9-]{36}\.tmp)?$/.test(entry.name))
      await unlink(join(directory, entry.name));
  await rmdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error;
  });
}

export async function inspectProjectGlb(bytes: Uint8Array) {
  if (bytes.byteLength < 20 || bytes.byteLength > maxAssetBytes) throw new Error('Invalid GLB size');
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== bytes.byteLength) throw new Error('Invalid GLB header');
  return new Promise<ProjectResource>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'project-resource-worker.js'), { workerData: bytes });
    worker.once('message', data => {
      const parsed = projectResource.safeParse(data);
      if (parsed.success) resolve(parsed.data);
      else reject(new Error('GLB has no finite geometry bounds'));
    });
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Model inspection stopped (' + code + ')')));
  });
}

export async function storeProjectGlb(projectFile: string, bytes: Uint8Array) {
  const resource = await inspectProjectGlb(bytes);
  const filename = pathFor(projectFile, resource.resourceId);
  await mkdir(projectFile + '.assets', { recursive: true });
  if (!(await lstat(projectFile + '.assets')).isDirectory()) throw new Error('Expected a project resource directory');
  try {
    await readProjectGlb(projectFile, resource);
    return resource;
  } catch (error) {
    // A missing or damaged sidecar can be reconstructed from the validated library copy.
    if ((error as NodeJS.ErrnoException).code && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const temporary = filename + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return resource;
}
