import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProjectImportRequest, ProjectImportResult } from '../shared/project';
import { emptySequence, maxEditorCameras, shotRanges, timelineDuration } from '../shared/cinematography';
import { objectTimelineEnd } from '../shared/object-animation';
import { softboxTimeRange } from '../shared/softbox-motion';
import { ModelGenerationError } from '../shared/model-generation';
import { cameraView } from '../runtime/edit';
import type { Workspace } from '../runtime/workspace';
import { StudioError } from '../runtime/workspace-edit';
import type { DesktopModelLibrary } from './model-library';

const trajectory = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  durationMs: z.number().int().min(1).max(600000),
  keys: z.array(z.strictObject({ at: z.number().min(0).max(1), view: cameraView })).min(2).max(600001)
}).refine(({ keys }) => keys[0].at === 0 && keys.at(-1)?.at === 1 &&
  keys.every((key, i) => !i || keys[i - 1].at < key.at));

async function readTrajectory(path: string) {
  if (extname(path).toLowerCase() !== '.json') throw new Error('Expected a JSON camera path');
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('Invalid camera path file size');
    const data = trajectory.parse(JSON.parse((await file.readFile('utf8')).replace(/^\uFEFF/, '')));
    return { ...data, name: data.name ?? (basename(path, extname(path)).trim().slice(0, 100) || 'Camera') };
  } finally {
    await file.close();
  }
}

export async function importIntoProject(
  workspace: Workspace, library: Pick<DesktopModelLibrary, 'importFile'>,
  pick: (extension: 'json' | 'glb') => Promise<string | undefined>,
  { source, projectId, expectedRevision, requestId, selectImportedModel }: ProjectImportRequest
): Promise<ProjectImportResult> {
  const edit = { projectId, expectedRevision, requestId };
  try {
    const scene = await workspace.active();
    if (scene?.projectId !== projectId || scene.revision !== expectedRevision || scene.generating) return 'changed';
    if (source.kind === 'cameraPath') {
      const sequence = scene.cinematography ?? (source.initialCamera ? { cameras: [source.initialCamera], shots: [] } : emptySequence);
      if (sequence.cameras.length >= maxEditorCameras) return 'cameraLimit';
      const path = await pick('json');
      if (!path) return 'cancelled';
      const track = await readTrajectory(path).catch(() => null);
      if (!track) return 'invalidPath';
      const camera = { id: randomUUID(), name: track.name, view: track.keys[0].view };
      const startMs = Math.max(timelineDuration(shotRanges(sequence.shots)), objectTimelineEnd(sequence.objects),
        softboxTimeRange(scene.modeling?.softboxes, sequence.objects)?.endMs ?? 0);
      const shot = { ...track, id: randomUUID(), cameraId: camera.id, startMs,
        motion: 'keyframes' as const, pathMode: 'linear' as const, gaze: { mode: 'free' as const } };
      await workspace.update({ ...edit, cinematography: { ...sequence, cameras: [...sequence.cameras, camera],
        shots: [...sequence.shots, shot] } }, true);
    } else {
      let placement;
      if (source.kind === 'localModel') {
        const path = await pick('glb');
        if (!path) return 'cancelled';
        placement = await library.importFile(path);
      } else if (source.kind === 'libraryModel') {
        placement = { localAssetId: source.localAssetId,
          sourceInstance: { name: source.name.trim().slice(0, 100), position: [0, 0, 0] } };
      } else {
        return 'failed';
      }
      const result = await workspace.update({ ...edit, addAssetInstances: {
        localAssetId: placement.localAssetId, instances: [placement.sourceInstance]
      } }, true);
      const [objectId] = result.objectIds;
      if (selectImportedModel === true && objectId) {
        try {
          await workspace.select(projectId, objectId, true);
        } catch (error) {
          // The model is already saved if the tab, generation lock, or scene changes before selection.
          if (!(error instanceof StudioError && ['project_conflict', 'generation_conflict', 'unknown_object'].includes(error.code))) {
            console.warn('[ProjectImport] Could not select the imported model.');
          }
        }
      }
    }
    return 'imported';
  } catch (error) {
    if (error instanceof StudioError && ['project_conflict', 'revision_conflict', 'generation_conflict'].includes(error.code)) return 'changed';
    if (error instanceof ModelGenerationError && error.code === 'FILE_TOO_LARGE') return 'fileTooLarge';
    return 'failed';
  }
}
