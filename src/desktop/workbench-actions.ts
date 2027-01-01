import { inspectMotion } from '../runtime/motion-inspection';
import { inlineNote } from '../runtime/shot-note-context';
import { measureNote } from '../runtime/shot-note-geometry';
import { guideOffsets, noteDrawings } from '../shared/shot-notes';
import { deliveryPrompt } from '../runtime/web-validation';
import { exportWebPlayer } from '../runtime/web-project-export';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelGenerationTask } from '../shared/model-generation';
import type { Workspace } from '../runtime/workspace';
import { readModelAsset } from '../runtime/glb-export';
import { simplifyGlb } from '../runtime/glb-simplification';
import { StudioError } from '../runtime/workspace-edit';
import type { WorkbenchHandlers } from '../runtime/workbench-tools';
import type { FrameRenders } from './frame-render';
import type { VideoGallery } from './video-gallery';
import type { BlenderExport } from '../exports/blender/exporter';
import type { DesktopModelLibrary } from './model-library';
import type { EditorInspector } from './editor-inspector';
import { importIntoProject } from './project-import';

interface Services {
  workspace: Workspace;
  library: DesktopModelLibrary;
  editor: EditorInspector;
  blender: BlenderExport;
  directory: string;
  deleteProject(id: string, revision: number): Promise<void>;
  blenderExecutable(): Promise<string | undefined>;
  frames: FrameRenders;
  gallery: VideoGallery;
  listGenerations(): Promise<(ModelGenerationTask & { name: string; startedAt?: number })[]>;
}

export function desktopWorkbenchActions(services: Services) {
  const { workspace, editor, library, blender } = services;
  async function destination(id: string, extension: string) {
    await mkdir(services.directory, { recursive: true });
    return join(services.directory, id + '-' + randomUUID() + '.' + extension);
  }
  return {
    delete_project: async ({ projectId, expectedRevision }) => {
      await services.deleteProject(projectId, expectedRevision);
      return { projectId, deleted: true };
    },
    export_web_player: async input => {
      const { projectId, revision, format } = input;
      const project = workspace.snapshotForWebVideo(projectId, revision);
      if (!project) throw new StudioError('revision_conflict', 'Read the current Web project.');
      const prompt = deliveryPrompt(project, format, input);
      if (prompt) return prompt;
      return { path: await exportWebPlayer(project, await destination(projectId, format), format) };
    },
    export_project_file: async ({ projectId, revision }, buildId?: string) => ({
      path: await workspace.exportProjectFile(projectId, revision, await destination(projectId, 'o3studio'), buildId)
    }),
    simplify_model: async ({ source, name, ...options }) => {
      const input = source.kind === 'library' ? await library.readAsset(source.localAssetId) : await readModelAsset(workspace, source);
      const { bytes, ...counts } = await simplifyGlb(input, options);
      if (!bytes) return counts;
      const asset = await library.storeReducedGlb(name ?? 'Reduced model', bytes);
      return { ...asset, ...counts, byteLength: bytes.byteLength };
    },
    import_camera_path: async ({ projectId, expectedRevision, requestId, path }) => {
      const scene = await workspace.active();
      if (scene?.projectId !== projectId || scene.revision !== expectedRevision)
        throw new StudioError('revision_conflict', 'Read the displayed scene again.');
      const initialCamera = scene.cinematography ? undefined : (await editor.read(projectId, expectedRevision)).cameras[0];
      const result = await importIntoProject(workspace, library, async () => path,
        { projectId, expectedRevision, requestId, source: { kind: 'cameraPath', initialCamera } });
      if (result !== 'imported') throw new StudioError('camera_import_failed', result);
      return { projectId, revision: expectedRevision + 1 };
    },
    inspect_motion: async ({ projectId, revision, ...query }) => {
      const scene = await workspace.active();
      if (!scene || (projectId && scene.projectId !== projectId))
        throw new StudioError('project_conflict', 'Open the requested project in PopAct.');
      if (revision !== undefined && scene.revision !== revision)
        throw new StudioError('revision_conflict', 'Read the current revision before inspecting motion.');
      return inspectMotion(scene, query);
    },
    set_shot_note_status: async ({ projectId, expectedRevision, version, noteId, noteIds, completed }) => {
      const scene = await workspace.active();
      if (!scene || scene.projectId !== projectId)
        throw new StudioError('project_conflict', 'Open the requested project in PopAct.');
      const notes = scene.shotNotes ?? { version: 0, items: [] };
      if (scene.revision !== expectedRevision)
        throw new StudioError('revision_conflict', 'Verify the current scene revision before updating notes.');
      if (notes.version !== version)
        throw new StudioError('revision_conflict', 'Saved review notes changed. Check the latest version.');
      const ids = new Set(noteIds ?? [noteId]);
      if (noteIds && ids.size !== noteIds.length)
        throw new StudioError('invalid_input', 'Duplicate noteId.');
      const selected = notes.items.filter(item => ids.has(item.id));
      if (selected.length !== ids.size) throw new StudioError('invalid_input', 'Unknown noteId.');
      const result = selected.some(item => !!item.completed !== completed)
        ? await workspace.saveShotNotes(projectId, expectedRevision, version,
          notes.items.map(item => ids.has(item.id) ? { ...item, completed } : item))
        : notes;
      return { projectId, version: result.version, ...(noteIds ? { noteIds } : { noteId }), completed };
    },
    get_shot_note_image: async ({ projectId, version, noteId }) => {
      const scene = await workspace.active();
      if (scene?.projectId !== projectId) throw new StudioError('project_conflict', 'Open the requested project.');
      if (scene.shotNotes?.version !== version)
        throw new StudioError('revision_conflict', 'Refresh list_shot_notes before requesting an image.');
      const note = scene.shotNotes.items.find(item => item.id === noteId);
      if (!note) throw new StudioError('invalid_input', 'Unknown noteId.');
      const data = await workspace.noteImages(projectId).read(note);
      const current = await workspace.active();
      if (current?.projectId !== projectId || current.shotNotes?.version !== version || current.revision !== scene.revision)
        throw new StudioError('revision_conflict', 'Project changed. Refresh list_shot_notes.');
      if (!data) throw new StudioError('invalid_input', 'Image unavailable. Use list_shot_notes with context or geometry.');
      return { projectId, version, noteId, number: note.number, timeMs: note.timeMs,
        noteRevision: note.revision, revision: scene.revision, stale: note.revision !== scene.revision, data };
    },
    list_shot_notes: async ({ projectId, version, format, noteId, drawingIndex, objectIds, masks }) => {
      const scene = await workspace.active();
      if (!scene || (projectId && scene.projectId !== projectId))
        throw new StudioError('project_conflict', 'Open the requested project in PopAct.');
      const notes = scene.shotNotes ?? { version: 0, items: [] };
      if (version !== undefined && version !== notes.version)
        throw new StudioError('revision_conflict', 'Saved review notes changed. Check the latest version.');
      const images = format === 'geometry' ? undefined : await workspace.noteImages?.(scene.projectId).available(notes.items);
      const numbered = notes.items.map((item, i) => ({ ...item, ...(images?.has(item.id) && { hasImage: true }), number: item.number ?? i + 1 }));
      const items = noteId ? numbered.filter(item => item.id === noteId) : numbered;
      if (noteId && !items.length) throw new StudioError('invalid_input', 'Unknown noteId.');
      const meta = { projectId: scene.projectId, revision: scene.revision, version: notes.version, count: items.length };
      if (format === 'geometry') {
        if (!noteId || !objectIds) throw new StudioError('invalid_input', 'Specify noteId and the target objectIds.');
        const note = items[0];
        if (note.revision !== scene.revision) throw new StudioError('revision_conflict', 'The note references an older scene.');
        if (drawingIndex !== undefined && !noteDrawings(note)[drawingIndex])
          throw new StudioError('invalid_input', 'Unknown drawingIndex.');
        const source = scene.assetInstances?.length ? workspace.projectResourceSource(scene.projectId) : undefined;
        const geometry = await measureNote({ scene, source, note, drawingIndex, objectIds, masks });
        const current = await workspace.active();
        if (current?.projectId !== scene.projectId || current.revision !== scene.revision || current.shotNotes?.version !== notes.version)
          throw new StudioError('revision_conflict', 'The scene or review notes changed during measurement.');
        return { ...meta, noteId, number: note.number, timeMs: note.timeMs, drawingIndex, geometry };
      }
      if (drawingIndex !== undefined || objectIds || masks !== undefined)
        throw new StudioError('invalid_input', 'Use format geometry for mesh measurements.');
      const mode = format ?? (items.some(item => item.content) ? 'summary' : 'raw');
      if (mode !== 'raw') {
        return {
          ...meta, format: mode,
          coordinates: 'Inline in order. timeMs anchors the requested frame in the shot, not a duration. Preserve adjacent motion and check interpolation across cuts. UV right/down from top left in guide or shot. No implied action or depth.'
            + (mode === 'inline' ? '' : ' Current world Y up, degrees. Arrow matches are candidates. Bounds LTRB approximate, not visibility.')
            + (mode === 'context' ? ' Motion edgeMs bounds the hold toward adjacentMs.' : ''),
          notes: items.map(item => ({ ...inlineNote(scene, item, mode), ...(item.hasImage && { hasImage: true }), number: item.number }))
        };
      }
      return {
        ...meta,
        coordinates: 'Normalized image XY from top left, right/down. For multiple marks, read annotations in drawing order, each with its own mark and optional guide. For a single mark use the note-level mark and guide. timeMs is the exact playhead position. shot.start and shot.end describe the surrounding shot only. Optional legacy startMs/endMs specify a range. Read content in order: strings are text, drawing and reference indices are zero-based into annotations and references (index 0 means mark or reference for a single entry). When content is absent, use the comment with all marks and references. A brush is a list of independent strokes, with no implied movement or target. Interpret the mark together with its comment and explicit references. Empty comments carry no extra instruction. Without guide use the shot image, depth unknown. For scene use the saved perspective in guide.view at guide.aspect (fallback to note.aspect), depth unknown. For top/side use a temporary view centered on guide.center, height in world units. Top = X/Z, side = -Z/-Y. worldOffsetsXYZ are relative to the first stroke sample, not absolute positions. No speed data. Times in project ms. Check each note revision.',
        notes: items.map(item => {
          if (item.annotations) return { ...item, annotations: item.annotations.map(drawing => {
            const offsets = guideOffsets({ ...drawing, aspect: item.aspect });
            return offsets ? { ...drawing, worldOffsetsXYZ: offsets } : drawing;
          }) };
          const offsets = guideOffsets(item);
          return offsets ? { ...item, worldOffsetsXYZ: offsets } : item;
        })
      };
    },
    get_editor_state: async () => {
      const scene = await workspace.active();
      return scene ? editor.read(scene.projectId, scene.revision) : null;
    },
    export_blender_project: async input => {
      const { projectId, revision } = input;
      const project = workspace.snapshotForWebVideo(projectId, revision);
      const prompt = project && deliveryPrompt(project, 'blend', input);
      if (prompt) return prompt;
      const executable = await services.blenderExecutable();
      if (!executable) throw new StudioError('unavailable', 'Blender 4.4 or newer is required.');
      const path = await destination(projectId, 'blend');
      const completion = blender.start(workspace, projectId, revision, { executable, destination: path });
      void completion.catch(() => {}); // BlenderExport records failures in the project receipt.
      return blender.state(projectId);
    },
    get_blender_export: ({ projectId }) => blender.state(projectId),
    cancel_blender_export: async ({ jobId }) => {
      if (blender.state('').active?.jobId !== jobId) throw new StudioError('unknown_job', 'No matching active Blender export.');
      await blender.cancel(jobId);
      return { jobId, cancelled: true };
    },
    list_3d_generations: async ({ projectId }) => (await services.listGenerations())
      .filter(task => !projectId || projectId === task.targetProjectId)
      .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)),
    list_project_outputs: async ({ projectId }) => {
      workspace.projectSummary(projectId);
      const [frames, videos] = await Promise.all([services.frames.list(projectId), services.gallery.list(projectId)]);
      return { projectId, frames, videos };
    },
  } satisfies Partial<WorkbenchHandlers>;
}
