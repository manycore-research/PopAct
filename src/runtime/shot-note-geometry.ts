import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { StudioProject } from '../shared/project';
import type { ShotNote } from '../shared/shot-notes';
import { StudioError } from './workspace-edit';

export interface GeometryJob {
  scene: StudioProject;
  source?: string;
  note: ShotNote;
  drawingIndex?: number;
  objectIds: string[];
  masks?: boolean;
}

// Keep mesh loading and depth sampling off the desktop event loop.
export function measureNote(job: GeometryJob) {
  return new Promise<unknown>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'shot-note-geometry-worker.js'), { workerData: job });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new StudioError('unavailable', 'Geometry timed out. Read context without geometry.'));
    }, 20000);
    worker.once('message', resolve);
    worker.once('error', () => reject(new StudioError('unavailable', 'Cannot sample geometry for this project.')));
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new StudioError('unavailable', 'Geometry analysis stopped.'));
    });
  });
}
