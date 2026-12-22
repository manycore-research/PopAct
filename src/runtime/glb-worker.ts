import { parentPort, workerData } from 'node:worker_threads';
import { writeFile } from 'node:fs/promises';
import { encodeSceneGlb } from './scene-glb';
import type { StudioProject } from '../shared/project';

const { scene, temporary, resourceSource, sampleTime, sampledObjects }: {
  scene: StudioProject; temporary?: string; resourceSource?: string; sampleTime?: number; sampledObjects?: import('../shared/object-animation').ObjectFrame[]
} = workerData;
void encodeSceneGlb(scene, resourceSource, sampleTime, sampledObjects).then(bytes => {
  if (temporary) return writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
  parentPort!.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
});
