import { parentPort, workerData } from 'node:worker_threads';
import { noteDrawings } from '../shared/shot-notes';
import { sceneGlbDocument } from './scene-glb';
import { noteView } from './shot-note-context';
import type { GeometryJob } from './shot-note-geometry';
import { boxRect, projection } from './shot-note-projection';
import { raster } from './shot-note-raster';
import { objectFrames } from '../shared/object-animation';

async function measure({ scene, source, note, drawingIndex, objectIds, masks }: GeometryJob) {
  const drawing = drawingIndex === undefined ? undefined : noteDrawings(note)[drawingIndex];
  const p = projection(noteView(scene, note), note.aspect, drawing?.guide);
  if (!p) return { unavailable: 'missing_camera' };
  const box = drawing?.mark.kind === 'box' ? boxRect(drawing.mark) : undefined;
  const frames = objectFrames(scene.cinematography?.objects, note.timeMs, scene.modeling?.objects);
  const { doc } = await sceneGlbDocument(scene, source, note.timeMs, frames);
  const roots = doc.getRoot().getDefaultScene()!.listChildren();
  const poses = new Map(frames.filter(f => !f.part && f.scale).map(f => [f.id, f.scale]));
  for (const root of roots) {
    const id = root.getExtras().objectId;
    const scale = typeof id === 'string' && poses.get(id);
    if (scale) root.setScale(scale);
  }
  return raster(p, roots, new Set(objectIds), box, masks);
}

void measure(workerData).then(result => parentPort!.postMessage(result));
