import { createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { workerData } from 'node:worker_threads';
import type { StudioProject } from '../../shared/project';
import { blenderTimeline } from './timeline';
import { webGlbDocument } from '../../runtime/web-glb';
import { encodeSceneGlb } from '../../runtime/scene-glb';

async function prepare(scene: StudioProject, directory: string) {
  const web = scene.webScene && await webGlbDocument(scene, undefined, false);
  const glb = web ? await web.io.writeBinary(web.doc) : await encodeSceneGlb(scene, join(directory, 'project.json'));
  await writeFile(join(directory, 'scene.glb'), glb);
  function* lines() {
    for (const record of blenderTimeline(scene)) yield JSON.stringify(record) + '\n';
  }
  await pipeline(Readable.from(lines()), createWriteStream(join(directory, 'timeline.jsonl')));
}

void prepare(workerData.scene, workerData.directory);
