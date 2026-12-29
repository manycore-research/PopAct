import { webAssets } from './web-resources';
import { inspectProjectGlb } from './project-resources';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { SceneGlbExportRequest, StudioProject } from '../shared/project';
import { selectionAsset } from './selection-asset';
import { maxAssetBytes } from '../shared/asset-limits';
import { StudioError, type Workspace } from './workspace';

export async function exportSceneGlb(workspace: Workspace, request: SceneGlbExportRequest,
  directory: string, destination?: string) {
  const scene = workspace.snapshotForWebVideo(request.projectId, request.revision) ?? await workspace.active();
  if (!scene || scene.projectId !== request.projectId || scene.revision !== request.revision)
    throw new StudioError('revision_conflict', 'Read the active scene again before exporting.');
  const resourceSource = scene.assetInstances?.length ? workspace.projectResourceSource(scene.projectId) : undefined;

  if (!destination) await mkdir(directory, { recursive: true });
  const path = destination ?? join(directory, scene.projectId + '-r' + scene.revision + '-' + randomUUID() + '.glb');
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    if (scene.webScene && request.objectId !== undefined) {
      const objects = scene.webScene.objects.filter(o => o.objectId === request.objectId);
      await writeGlbSnapshot({ ...scene, webScene: { ...scene.webScene, objects } }, temporary);
    } else if (request.objectId !== undefined) {
      const bytes = await readModelAsset(workspace, { ...request, objectId: request.objectId });
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    } else {
      const snapshot = request.includeGround === false && scene.modeling
        ? { ...scene, modeling: { ...scene.modeling, ground: undefined } } : scene;
      await writeGlbSnapshot(snapshot, temporary, resourceSource);
    }
    if (scene.webScene) await inspectProjectGlb(await readFile(temporary));
    const { size } = await stat(temporary);
    await rename(temporary, path);
    return { projectId: scene.projectId, revision: scene.revision, path, bytes: size };
  } finally {
    await rm(temporary, { force: true });
  }
}

export function writeGlbSnapshot(scene: StudioProject, temporary: string, resourceSource?: string, sampleTime?: number,
  sampledObjects?: import('../shared/object-animation').ObjectFrame[]) {
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'glb-worker.js'), {
      workerData: { scene, temporary, resourceSource, sampleTime, sampledObjects }
    });
    worker.once('error', reject);
    worker.once('exit', code => code === 0 ? resolve() : reject(new Error('GLB export worker exited with code ' + code)));
  });
}

export async function readModelAsset(workspace: Workspace, request: { projectId: string; revision: number; objectId: string }) {
  const project = await workspace.active();
  if (!project || project.projectId !== request.projectId || project.revision !== request.revision)
    throw new StudioError('revision_conflict', 'Read the active scene again before saving the model.');
  if (project.webScene) {
    const snapshot = workspace.snapshotForWebVideo(request.projectId, request.revision);
    const id = project.webScene.objects.find(o => o.objectId === request.objectId)?.assetId;
    const bytes = snapshot && id && webAssets(snapshot).get(id);
    if (!bytes) throw new Error('Missing bound model.');
    return bytes;
  }
  const asset = selectionAsset(project, request.objectId);
  if (asset.resourceId) return workspace.readProjectResource(project.projectId, asset.resourceId);
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'glb-worker.js'), { workerData: { scene: asset.scene } });
    worker.once('message', (bytes: Uint8Array) => {
      if (bytes.length > maxAssetBytes) reject(new Error('FILE_TOO_LARGE'));
      else resolve(bytes);
    });
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Model export stopped (' + code + ')')));
  });
}
