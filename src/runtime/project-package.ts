import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readZipEntry } from '../shared/zip-entry';
import { openPromise, type Entry } from 'yauzl';
import { ZipFile } from 'yazl';
import { maxProjectNameLength, type StudioProject } from '../shared/project';
import { parseProject } from './project';
import { assignEditorIds, saveProject } from './project-library';
import { readProjectGlb, removeProjectResources, storeProjectGlb } from './project-resources';
import { verifyArchiveEntry } from './web-validation';
import { validateDecalPng } from './decal-image';
import { copiedReview, maxNoteImageBytes, noteImageFilename, noteImages } from './note-images';
import { encodeScene } from './scene-file';

const sceneEntry = 'project.json';
const maxSceneBytes = 128 * 1024 ** 2;
const maxResources = 16384;
const maxImages = 500;
const imagePrefix = 'project.json.notes/';
const maxExpandedBytes = 16 * 1024 ** 3;

function modelEntry(id: string) { return sceneEntry + '.assets/' + id + '.glb'; }

function checkPackageSize(sceneBytes: number, resources: StudioProject['assetResources'] = [], imageBytes = 0) {
  if (sceneBytes > maxSceneBytes || resources.length > maxResources ||
      resources.reduce((total, resource) => total + resource.byteLength, sceneBytes + imageBytes) > maxExpandedBytes)
    throw new Error('Project package exceeds the supported size.');
}

export async function writeProjectPackage(project: StudioProject, projectFile: string, destination: string,
  images = noteImages(dirname(projectFile), project.projectId)) {
  const archive = new ZipFile();
  const json = Buffer.from(JSON.stringify(encodeScene(project)));
  const notes = project.shotNotes?.items ?? [];
  const available = notes.length ? await images.available(notes, true) : new Set<string>();
  checkPackageSize(json.length, project.assetResources, available.size * maxNoteImageBytes);
  archive.addBuffer(json, sceneEntry);

  // Keep the native sidecar layout. Each content-addressed model is read and verified once.
  for (const resource of project.assetResources ?? []) {
    archive.addReadStreamLazy(modelEntry(resource.resourceId),
      { size: resource.byteLength, compress: false }, ready => {
        void readProjectGlb(projectFile, resource).then(bytes => ready(null, Readable.from(bytes)),
          error => archive.emit('error', error));
      });
  }

  for (const note of notes) {
    if (!available.has(note.id)) continue;
    archive.addReadStreamLazy(imagePrefix + noteImageFilename(note), { compress: false }, ready => {
      void images.readBytes(note).then(bytes => {
        if (!bytes) throw new Error('Missing or damaged project note image.');
        ready(null, Readable.from(bytes));
      }).catch(error => archive.emit('error', error));
    });
  }

  const temporary = join(dirname(destination), '.studio-project-' + randomUUID() + '.tmp');
  const output = createWriteStream(temporary, { flags: 'wx', mode: 0o600 });
  archive.on('error', (error: Error) => output.destroy(error));
  try {
    const written = pipeline(archive.outputStream, output);
    archive.end();
    await written;
    if (project.webScene) {
      const saved = parseProject(json.toString('utf8'), temporary);
      if (saved.webScene?.sourceHash !== project.webScene.sourceHash) throw new Error('Web source mismatch.');
      await verifyArchiveEntry(temporary, sceneEntry, json);
    }
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function importProjectPackage(
  source: string, directory: string, projectId: string = randomUUID(), namePrefix = ''
) {
  const zip = await openPromise(source, { autoClose: false, strictFileNames: true });
  const path = join(directory, projectId + '.json');
  try {
    if (zip.entryCount > maxResources + maxImages + 1) throw new Error('Too many project entries.');
    const entries = new Map<string, Entry>();
    for await (const entry of zip.eachEntry()) {
      const fileType = entry.externalFileAttributes >>> 28;
      const image = /^project\.json\.notes\/[a-f0-9]{64}\.jpg$/.test(entry.fileName);
      if (image && entry.uncompressedSize > maxNoteImageBytes) throw new Error('Oversized project note image.');
      if (entries.has(entry.fileName) || entry.isEncrypted() || (fileType && fileType !== 8) ||
          (!image && entry.fileName !== sceneEntry && !/^project\.json\.assets\/[a-f0-9]{64}\.glb$/.test(entry.fileName)))
        throw new Error('Unexpected project package entry.');
      entries.set(entry.fileName, entry);
    }
    const document = entries.get(sceneEntry);
    if (!document || document.uncompressedSize > maxSceneBytes) throw new Error('Missing or oversized project document.');
    const scene = parseProject((await readZipEntry(zip, document)).toString('utf8'), source);
    const resources = scene.assetResources ?? [];
    const review = copiedReview(scene);
    const pictures = (scene.shotNotes?.items ?? []).map(note => entries.get(imagePrefix + noteImageFilename(note)));
    const imageBytes = pictures.reduce((sum, entry) => sum + (entry?.uncompressedSize ?? 0), 0);
    checkPackageSize(document.uncompressedSize, resources, imageBytes);
    const decalPngs = new Set<string>();
    for (const object of scene.modeling?.objects ?? []) {
      for (const part of object.parts) if (part.decal) decalPngs.add(part.decal.png);
    }
    for (const png of decalPngs) await validateDecalPng(png);
    if (entries.size !== resources.length + pictures.filter(Boolean).length + 1)
      throw new Error('Project resource list does not match the package.');
    for (const resource of resources) {
      const entry = entries.get(modelEntry(resource.resourceId));
      if (!entry || entry.uncompressedSize !== resource.byteLength) throw new Error('Missing or damaged project model.');
      const inspected = await storeProjectGlb(path, await readZipEntry(zip, entry));
      if (inspected.resourceId !== resource.resourceId) throw new Error('Project model checksum mismatch.');
    }
    const images = noteImages(directory, projectId);
    for (const [i, entry] of pictures.entries()) {
      if (entry) await images.restore(review.shotNotes!.items[i], await readZipEntry(zip, entry));
    }
    // Start a new local document. Only scene fields and their internal IDs travel with it.
    const { boxes, modeling, island, savedViews, cinematography, assetResources, assetInstances } = scene;
    const name = namePrefix + scene.name;
    if (namePrefix && name.length > maxProjectNameLength) throw new Error('Project name is too long.');
    const project: StudioProject = { schemaVersion: 1, projectId, ...review, name, boxes, modeling, island,
      savedViews, cinematography, projectAspect: scene.projectAspect, assetResources, assetInstances,
      ...(scene.webScene && { webScene: scene.webScene, webSource: scene.webSource, webOverrides: scene.webOverrides }) };
    assignEditorIds(project);
    return { project, path, file: await saveProject(path, project) };
  } catch (error) {
    await Promise.all([rm(path, { force: true }), removeProjectResources(path), noteImages(directory, projectId).clear()]);
    throw error;
  } finally {
    zip.close();
  }
}
