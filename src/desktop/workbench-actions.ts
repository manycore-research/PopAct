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
