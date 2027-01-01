import { hierarchyError } from '../shared/object-hierarchy';
import { copiedReview, noteImages, NoteRecovery } from './note-images';
import { motionImpact } from './motion-impact';
import { z } from 'zod';
import { nextSelection, type ObjectTarget, type SelectionMode } from '../shared/object-selection';
import { nextShotNotes, type NoteImage } from '../shared/shot-notes';
import { softboxTimeRange } from '../shared/softbox-motion';
import type { BuildOutcome, BuildProgress, SceneBuildTask } from '../shared/scene-build';
import { objectTimelineEnd } from '../shared/object-animation';
import { hasSceneCamera, shotRanges, timelineDuration, visibleShotRanges } from '../shared/cinematography';
import { mergeWebSource, readWebScene, writeWebSourceCopy } from './web-scene-import';
import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { assignEditorIds, createLocalProject } from './project-library';
import { UnopenedScenes } from './unopened-scenes';
import { summarizeProject } from './project-summary';
import { ProjectSummaryCache } from './project-summary-cache';
import { importProjectPackage, writeProjectPackage } from './project-package';
import { ProjectAgentChats, type AgentChat } from './project-agent-chat';
import {
  type ProjectSummary, type StudioProject, type DisplayedProject,
  type Framing, type TimelinePreview, type ProjectTemplate, type ViewPreset, selectableObjects
} from '../shared/project';
import { glbMaterialSelection } from './glb-material';
import { createProject, projectAspectEdit, updateScene, type SceneEdit } from './edit';
import { copyPinnedGlbs, copyProjectGlbs, pinProjectGlbs, readProjectGlb, removeProjectResources } from './project-resources';
import { WorkspaceProjectFiles } from './workspace-project-files';
import {
  prepareWorkspaceEdit, nextRevision, StudioError, type EditResult, type StoredProject
} from './workspace-edit';
export { StudioError } from './workspace-edit';

interface GenerationLease { taskId: string; timer: NodeJS.Timeout; automatic: boolean }
function publicScene({ editReceipts, ...scene }: StoredProject): StudioProject { return scene; }

const targetsInput = z.array(z.strictObject({ objectId: z.string().min(1), part: z.string().min(1).optional() })).max(256);
const selectionMode = z.enum(['replace', 'toggle', 'pick']);

const historyLimit = 20;

async function readNewWebScene(path: string, name?: string) {
  const project = await readWebScene(path, name);
  const error = hierarchyError(project.webScene!.objects);
  if (error) throw new StudioError('invalid_input', error);
  return project;
}

export class Workspace {
  private unopenedScenes: UnopenedScenes;
  private currentPresented = false;
  private summaryCache: ProjectSummaryCache;
  private agentChats: ProjectAgentChats;
  private activeChat?: AgentChat;
  private readonly projectFiles = new WorkspaceProjectFiles();
  private files = new Map<string, { path: string; summary: ProjectSummary }>();
  private unavailableFiles = new Set<string>();
  private current: StoredProject | null = null;
  private readLocalAsset?: (id: string) => Promise<Uint8Array>;

  setLocalAssetReader(reader: (id: string) => Promise<Uint8Array>) {
    this.readLocalAsset = reader;
  }

  projectResourceSource(projectId: string) {
    const path = this.files.get(projectId)?.path;
    if (!path || this.current?.projectId !== projectId)
      throw new StudioError('project_conflict', 'The active project changed.');
    return path;
  }

  snapshotForWebVideo(id: string, revision: number) {
    if (this.current?.webScene) return this.snapshotForVideo(id, revision)?.scene;
  }

  snapshotForVideo(projectId: string, revision: number) {
    const scene = this.current;
    if (!scene || scene.projectId !== projectId || scene.revision !== revision) return undefined;
    // Project GLBs are content-addressed. Resolve their directory while this project is active.
    const source = scene.assetInstances?.length ? this.projectResourceSource(projectId) : undefined;
    return { scene: structuredClone(publicScene(scene)), source };
  }

  snapshotForBuildVideo(projectId: string, revision: number, taskId: string) {
    return this.run(async () => {
      const task = this.tasks.get(taskId);
      if (!task || task.projectId !== projectId || task.outcome)
        throw new StudioError('project_conflict', 'The requested project is not active in this build.');
      const project = await this.readBuildProject(projectId, taskId);
      if (project.revision !== revision)
        throw new StudioError('revision_conflict', 'Read the latest saved timeline before exporting.');
      const source = project.assetInstances?.length ? this.files.get(projectId)?.path : undefined;
      return { scene: structuredClone(publicScene(project)), source };
    });
  }

  async readProjectResource(projectId: string, resourceId: string): Promise<Uint8Array> {
    const current = this.current;
    const resource = current?.projectId === projectId && current.assetResources?.find(item => item.resourceId === resourceId);
    if (!resource) throw new StudioError('unknown_asset', 'Unknown model resource in the active project.');
    return readProjectGlb(this.projectResourceSource(projectId), resource);
  }
  private past: StudioProject[] = [];
  private future: StudioProject[] = [];
  private readonly tabHistory = new Map<string, { revision: number; past: StudioProject[]; future: StudioProject[] }>();
  private requestedView?: DisplayedProject['requestedView'];
  private requestedTimeline?: DisplayedProject['requestedTimeline'];
  private selectedMaterial?: DisplayedProject['selectedMaterial'];
  private targets: ObjectTarget[] = [];
  // Mixed part selections must never become a transform command on their owners.
  private get selection() {
    return this.targets.some(t => t.part) ? [] : this.targets.map(t => t.objectId);
  }
  private objectSelectionSequence = 0;
  private timelineSelectionId?: string;
  private get selectedObjectId() { return this.selection.at(-1); }
  private requestedCameraSelection?: DisplayedProject['requestedCameraSelection'];
  private viewSequence = 0;
  private pending = Promise.resolve();
  // Leases are runtime-only. A crashed MCP connection cannot leave a saved project locked.
  private generation = new Map<string, Map<string, GenerationLease>>();

  private tasks = new Map<string, SceneBuildTask>();

  listBuildTasks() { return Array.from(this.tasks.values()); }

  dismissBuildResult(taskId: string) {
    if (this.tasks.get(taskId)?.outcome) {
      this.tasks.delete(taskId);
      this.tasksChanged(this.listBuildTasks());
    }
  }

  reportBuildProgress(projectId: string, owner: string, taskId: string, progress: BuildProgress) {
    return this.run(async () => {
      if (this.generation.get(projectId)?.get(owner)?.taskId !== taskId)
        throw new StudioError('generation_conflict', 'This build session has ended.');
      const task = this.tasks.get(taskId)!;
      const previous = task.progress;
      if (previous && progress.sequence <= previous.sequence) return { sequence: previous.sequence };
      // Once a plan is supplied, only pending steps may be removed; completed work is monotonic.
      const steps = progress.steps ?? previous?.steps;
      if (previous?.steps && progress.steps) {
        const incoming = new Map(progress.steps.map(step => [step.id, step.status]));
        for (const step of previous.steps) {
          const status = incoming.get(step.id);
          if ((step.status === 'done' && status !== 'done') || (step.status === 'active' && (!status || status === 'pending')))
            throw new StudioError('invalid_input', 'Previously started steps must be retained and cannot move backwards.');
        }
      }
      this.tasks.set(taskId, { ...task, progress: { ...previous, ...progress, steps } });
      this.tasksChanged(this.listBuildTasks());
      return { sequence: progress.sequence };
    });
  }

  private finishTask(taskId: string, outcome?: BuildOutcome, reason?: string) {
    const task = this.tasks.get(taskId)!;
    if (outcome && this.current?.projectId !== task.projectId) {
      this.tasks.set(taskId, { ...task, outcome, reason });
    } else this.tasks.delete(taskId);
    this.tasksChanged(this.listBuildTasks());
  }

  setGeneration(id: string, owner: string, phase: 'begin' | 'automatic' | 'renew' | 'end',
    ending: { taskId?: string; outcome?: BuildOutcome; reason?: string } = {}) {
    return this.run(async () => {
      const project = this.projectSummary(id);
      const leases = this.generation.get(id) ?? new Map<string, GenerationLease>();
      const before = leases.size > 0;
      const old = leases.get(owner);
      if (ending.taskId && old?.taskId !== ending.taskId)
        throw new StudioError('generation_conflict', 'This build session has ended.');
      if (!before && (phase === 'begin' || phase === 'automatic')) await this.unopenedScenes.set(id, false);
      if (old) clearTimeout(old.timer);
      if (phase === 'begin' || phase === 'automatic' || (phase === 'renew' && old)) {
        const taskId = old?.taskId ?? randomUUID();
        const timer = setTimeout(() => {
          void this.run(async () => {
            if (leases.get(owner)?.timer !== timer) return;
            leases.delete(owner);
            this.finishTask(taskId, 'interrupted');
            if (!leases.size) {
              this.generation.delete(id);
              if (this.hasProject(id)) this.summaryChanged(this.projectSummary(id));
              if (this.current?.projectId === id) {
                this.requestedView = undefined;
                this.requestedTimeline = undefined;
                this.changed(this.displayed(), undefined, undefined, true);
              }
            }
          });
        }, 90000);
        leases.set(owner, { taskId, timer: timer.unref(), automatic: phase === 'automatic' || (phase === 'renew' && !!old?.automatic) });
        this.generation.set(id, leases);
        if (!old) {
          let number = 1;
          for (const task of this.tasks.values()) if (task.projectId === id) number = Math.max(number, task.number + 1);
          this.tasks.set(taskId, { id: taskId, projectId: id, projectName: project.name, number });
          this.tasksChanged(this.listBuildTasks());
        }
      } else if (old) {
        leases.delete(owner);
        if (!leases.size) this.generation.delete(id);
        if (ending.outcome === undefined || ending.outcome === 'completed') await this.markSceneGenerated(id);
        this.finishTask(old.taskId, ending.outcome, ending.reason);
      }
      const generating = leases.size > 0;
      if (generating !== before) this.summaryChanged(this.projectSummary(id));
      if (generating !== before && this.current?.projectId === id) {
        if (!generating) this.requestedView = undefined;
        this.requestedTimeline = undefined;
        this.changed(this.displayed(), undefined, undefined, true);
      }
      return { projectId: id, generating, owned: leases.has(owner), taskId: leases.get(owner)?.taskId };
    });
  }

  private async markSceneGenerated(id: string) {
    await this.unopenedScenes.set(id, !(this.currentPresented && this.isDisplayed(id)));
  }

  private assertEditable(id: string) {
    if (this.generation.has(id)) throw new StudioError('generation_conflict', '场景生成中，请稍候...');
  }

  constructor(private directory: string, private startupFile: string | undefined,
    private changed: (scene: DisplayedProject | null, kind?: 'interaction', openedTab?: string, background?: boolean) => void,
    private tasksChanged: (tasks: SceneBuildTask[]) => void = () => {},
    private summaryChanged: (summary: ProjectSummary) => void = () => {}) {
    this.unopenedScenes = new UnopenedScenes(directory);
    this.summaryCache = new ProjectSummaryCache(directory);
    this.agentChats = new ProjectAgentChats(join(directory, '.codex-chats'));
  }

  private resetHistory() {
    this.past = [];
    this.future = [];
  }
  get historyState() {
    return { canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
  }

  // UI navigation and agent writes share one ordering, including the disk commit.
  private run<T>(action: () => Promise<T>): Promise<T> {
    const result = this.pending.then(action);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  async init(openStartup = false) {
    await mkdir(this.directory, { recursive: true });
    await this.unopenedScenes.load();
    const entries = await readdir(this.directory, { withFileTypes: true });
    const filenames = entries.filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => entry.name).sort();
    const paths = filenames.map(name => join(this.directory, name)).filter(path => path !== this.startupFile);
    if (this.startupFile) paths.push(this.startupFile); // Explicit launch files take precedence, including external files.
    const summaries = await this.summaryCache.discover(paths);
    for (const path of paths) {
      const summary = summaries.get(path)!;
      if (summary instanceof Error) this.reportUnavailable(path, summary);
      else if (path !== this.startupFile && this.files.has(summary.projectId))
        this.reportUnavailable(path, new Error('Duplicate project ID: ' + summary.projectId));
      else this.files.set(summary.projectId, { path, summary });
    }
    if (openStartup && this.startupFile) {
      const startup = summaries.get(this.startupFile)!;
      if (!(startup instanceof Error)) await this.open(startup.projectId);
    }
  }

  isDisplayed(id: string) { return this.current?.projectId === id; }

  hasProject(id: string) { return this.files.has(id); }

  private reportUnavailable(path: string, error: unknown) {
    this.unavailableFiles.add(path);
    console.warn('Could not load PopAct project', path, error instanceof Error ? error.message : error);
  }

  listUnavailableProjectFiles() {
    return this.run(async () => [...this.unavailableFiles]);
  }

  private async readIndexedProject(id: string, path: string) {
    try {
      const project = await this.projectFiles.read(path);
      if (project.projectId !== id) throw new Error('Project ID changed on disk');
      return project;
    } catch (error) {
      this.files.delete(id);
      this.tabHistory.delete(id);
      this.reportUnavailable(path, error);
      if (this.current?.projectId === id) {
        this.resetHistory();
        this.current = null;
        this.changed(null);
      }
    }
  }

  private async index(path: string, scene: StudioProject, saved?: Stats) {
    const file = saved ?? await stat(path);
    const summary = summarizeProject(scene, Math.trunc(file.mtimeMs));
    this.files.set(scene.projectId, { path, summary });
    if (saved) await this.summaryCache.put(path, file, summary);
  }

  projectSummary(id: string): ProjectSummary {
    const entry = this.files.get(id);
    if (!entry) throw new StudioError('unknown_project', 'Unknown project: ' + id);
    if (this.generation.has(id)) return { ...entry.summary, sceneStatus: 'generating' };
    if (this.unopenedScenes.has(id)) return { ...entry.summary, sceneStatus: 'generated' };
    return entry.summary;
  }

  listSummaries() {
    return this.run(async () => Array.from(this.files.keys(), id => this.projectSummary(id)));
  }

  renameProject(id: string, name: string) {
    return this.run(async () => {
      const input = createProject.shape.name.safeParse(name);
      if (!input.success) throw new StudioError('invalid_input', 'Invalid project name.');
      this.assertEditable(id);
      const current = this.current?.projectId === id ? this.current : await this.loadForEditing(id);
      if (current.name === input.data) return this.projectSummary(id);

      const next = { ...current, name: input.data, revision: nextRevision(current) };
      await this.commit(next, this.past, this.future);
      const history = this.tabHistory.get(id);
      if (history?.revision === current.revision) history.revision = next.revision;
      return this.projectSummary(id);
    });
  }

  deleteProject(id: string, expectedRevision?: number) {
    return this.run(async () => {
      const file = this.files.get(id);
      if (!file) throw new StudioError('unknown_project', 'Unknown project: ' + id);
      this.assertEditable(id);
      if (expectedRevision !== undefined && file.summary.revision !== expectedRevision)
        throw new StudioError('revision_conflict', 'Read the project revision again before deleting.');
      await unlink(file.path);
      await this.noteImages(id).clear().catch(() => {});
      await this.unopenedScenes.set(id, false);
      await this.summaryCache.remove(file.path);
      this.files.delete(id);
      this.projectFiles.forget(file.path);
      this.tabHistory.delete(id);
      if (this.current?.projectId === id) {
        this.resetHistory();
        this.current = null;
        this.changed(null);
      }
      await removeProjectResources(file.path);
      await this.agentChats.remove(id);
    });
  }

  generationPlacement(projectId: string, taskId: string, localAssetId: string) {
    return this.run(async () => {
      const file = this.files.get(projectId);
      if (!file) return undefined;
      const scene: StoredProject | undefined = this.current?.projectId === projectId ? this.current : await this.readIndexedProject(projectId, file.path);
      const receipt = scene?.editReceipts?.find(item => item.generationTaskId === taskId && item.localAssetId === localAssetId);
      return receipt && { requestId: receipt.requestId, objectIds: [...receipt.result.objectIds] };
    });
  }

  list() {
    return this.run(async () => {
      const projects: StudioProject[] = [];
      for (const [id, { path }] of this.files) {
        const project = await this.readIndexedProject(id, path);
        if (project) projects.push(publicScene(project));
      }
      return projects;
    });
  }
  create(name: string, template?: ProjectTemplate, openInTab?: true | string, projectAspect?: StudioProject['projectAspect']) {
    return this.run(async () => {
      const { project, path, file } = await createLocalProject(this.directory, name, template, projectAspect);
      await this.index(path, project, file);
      if (openInTab) this.displayProject(project, openInTab === true ? undefined : openInTab);
      return project;
    });
  }

  exportProjectFile(id: string, revision: number, destination: string, buildId?: string) {
    return this.run(async () => {
      const scene = buildId ? await this.readBuildProject(id, buildId) : this.current;
      if (!scene || scene.projectId !== id || scene.revision !== revision)
        throw new StudioError('revision_conflict', 'Read the active scene again before exporting.');
      const source = buildId ? this.files.get(id)!.path : this.projectResourceSource(id);
      await writeProjectPackage(publicScene(scene), source, destination, this.noteImages(id));
      return destination;
    });
  }

  async snapshotForBlender(id: string, revision: number, resourceDestination: string, signal: AbortSignal) {
    const snapshot = await this.run(async () => {
      signal.throwIfAborted();
      const scene = this.current;
      if (!scene || scene.projectId !== id || scene.revision !== revision)
        throw new StudioError('revision_conflict', 'Read the active scene again before exporting.');
      const project = structuredClone(publicScene(scene));
      const pinned = await pinProjectGlbs(this.projectResourceSource(id), project.assetResources ?? [], signal);
      return { project, pinned };
    });
    await copyPinnedGlbs(snapshot.pinned, resourceDestination, signal);
    return snapshot.project;
  }

  webProbe?: (project: StudioProject) => Promise<void>;

  async importWebSource(path: string, dryRun: boolean, name?: string) {
    const project = await readNewWebScene(path, name);
    const probe = project.webScene?.mode === 'preview' ? undefined : this.webProbe;
    await probe?.(project);
    if (dryRun) return { webScene: project.webScene, runtimeVerified: !!probe };
    return this.importWebProject(project);
  }

  async getWebSource(id: string, revision: number, buildId?: string) {
    const current = await this.run(() => this.readBuildProject(id, buildId));
    if (current.revision !== revision)
      throw new StudioError('revision_conflict', 'Read the latest Web scene.');
    if (!current.webScene || current.webSource === undefined)
      throw new StudioError('invalid_input', 'Expected Web project.');
    const copy = await writeWebSourceCopy(current.webSource);
    return { projectId: id, revision, sourceHash: current.webScene.sourceHash, ...copy };
  }

  async updateWebSource(id: string, revision: number, requestId: string, path: string, buildId?: string) {
    const source = await readWebScene(path);
    const hash = source.webScene!.sourceHash;
    const current = await this.run(() => this.readBuildProject(id, buildId));
    const previous = current.editReceipts?.find(r => r.requestId === requestId);
    if (previous?.hash === hash) return previous.result;
    if (previous || revision !== current.revision)
      throw new StudioError('revision_conflict', 'Read the latest Web scene.');
    const next: StoredProject = mergeWebSource(current, source);
    next.revision = nextRevision(current);
    await this.webProbe?.(next);
    return this.run(async () => {
      const latest = await this.readBuildProject(id, buildId);
      const receipt = latest.editReceipts?.find(item => item.requestId === requestId);
      if (receipt?.hash === hash) return receipt.result;
      if (latest.revision !== revision) throw new StudioError('revision_conflict', 'Web scene changed during validation.');
      const result = { projectId: id, revision: next.revision, savedPath: this.files.get(id)!.path,
        objectIds: next.webScene!.objects.map(o => o.objectId) };
      next.editReceipts = [...(current.editReceipts ?? []), { requestId, hash, result }];
      await this.commit(next, [...this.past.slice(1 - historyLimit), publicScene(current)], []);
      return result;
    });
  }

  webDocument(hash: string) {
    if (this.current?.webScene?.sourceHash === hash) return this.current;
  }

  webCoverDocument(id: string, sourceHash: string) {
    return this.run(async () => {
      const current = this.webDocument(sourceHash);
      if (current?.projectId === id) return current;
      // The editor may already be switching projects when its exit cover arrives.
      const path = this.files.get(id)?.path;
      const saved = path && await this.readIndexedProject(id, path);
      if (saved && saved.webScene?.sourceHash === sourceHash) return saved;
    });
  }

  importWebProject(project: StudioProject, draftTabKey?: string) {
    return this.run(async () => {
      const path = join(this.directory, project.projectId + '.json');
      const file = await this.projectFiles.save(path, project).catch(async error => {
        await removeProjectResources(path);
        throw error;
      });
      await this.index(path, project, file);
      this.displayProject(project, draftTabKey);
      return this.projectSummary(project.projectId);
    });
  }

  importProjectFile(source: string, draftTabKey?: string) {
    if (/\.html?$/i.test(source))
      return readNewWebScene(source).then(project => this.importWebProject(project, draftTabKey));
    return this.run(async () => {
      const { project, path, file } = await importProjectPackage(source, this.directory);
      await this.index(path, project, file);
      this.displayProject(project, draftTabKey);
      return this.projectSummary(project.projectId);
    });
  }

  duplicateProject(id: string, suffix: string) {
    return this.run(async () => {
      if (!this.current || this.current.projectId !== id) throw new StudioError('project_conflict', 'The active project changed.');
      if (typeof suffix !== 'string' || !suffix.trim() || suffix.length > 40) throw new StudioError('invalid_input', 'Invalid copy suffix.');
      const source = this.current;
      const project = { ...publicScene(source), projectId: randomUUID(), name: source.name + ' ' + suffix.trim(), ...copiedReview(source) };
      const path = join(this.directory, project.projectId + '.json');
      const resources = project.assetResources ?? [];
      await copyProjectGlbs(this.projectResourceSource(id), path, resources);
      let file: Stats;
      try {
        const images = this.noteImages(id);
        const target = this.noteImages(project.projectId);
        for (const [i, note] of (source.shotNotes?.items ?? []).entries()) {
          const bytes = await images.readBytes(note);
          if (bytes) await target.restore(project.shotNotes!.items[i], bytes);
        }
        file = await this.projectFiles.save(path, project);
      } catch (error) {
        await this.noteImages(project.projectId).clear();
        if (resources.length || project.webScene) await removeProjectResources(path);
        throw error;
      }
      await this.index(path, project, file);
      this.displayProject(project);
      return this.projectSummary(project.projectId);
    });
  }
  private displayed(): DisplayedProject | null {
    if (!this.current) return null;
    const scene: DisplayedProject = publicScene(this.current);
    delete scene.webSource;
    delete scene.webOverrides;
    if (scene.webScene) {
      const { webRenderer, webRenderers } = this.projectSummary(scene.projectId);
      scene.webRenderer = webRenderer;
      scene.webRenderers = webRenderers;
    }
    if (this.activeChat) scene.agent = this.activeChat.agent;
    if (this.activeChat?.agent === 'Codex') scene.hasCodexChat = true;
    if (this.generation.has(scene.projectId)) scene.generating = true;
    if (this.requestedCameraSelection) Object.assign(scene, { requestedCameraSelection: this.requestedCameraSelection });
    if (this.timelineSelectionId && (this.selectedObjectId || this.requestedCameraSelection?.id)) scene.timelineSelectionId = this.timelineSelectionId;
    if (this.targets.some(t => t.part)) scene.selectedTargets = this.targets.map(t => ({ ...t }));
    if (this.selectedMaterial) scene.selectedMaterial = { ...this.selectedMaterial };
    if (this.selection.length > 1) scene.selectedObjectIds = [...this.selection];
    if (this.selectedObjectId) Object.assign(scene, { selectedObjectId: this.selectedObjectId, objectSelectionSequence: this.objectSelectionSequence });
    if (this.requestedTimeline) Object.assign(scene, { requestedTimeline: this.requestedTimeline });
    return this.requestedView ? { ...scene, requestedView: this.requestedView } : scene;
  }
  active(includeHistory = false) {
    return this.run(async () => {
      const scene = this.displayed();
      return scene && includeHistory ? { ...scene, history: this.historyState } : scene;
    });
  }
  private async readBuildProject(id: string, taskId?: string): Promise<StoredProject> {
    if (this.current?.projectId === id) return this.current;
    const task = taskId && this.tasks.get(taskId);
    if (!task || task.projectId !== id || task.outcome)
      throw new StudioError('project_conflict', 'The requested project is not active in this build.');
    return this.loadForEditing(id);
  }

  private async loadForEditing(id: string): Promise<StoredProject> {
    const path = this.files.get(id)?.path;
    if (!path) throw new StudioError('unknown_project', 'Unknown project: ' + id);
    const project = await this.readIndexedProject(id, path);
    if (!project) throw new StudioError('unavailable_project', 'Could not read project: ' + id);
    const saved = assignEditorIds(project) ? await this.projectFiles.save(path, project, (await stat(path)).mtime) : undefined;
    await this.index(path, project, saved);
    return project;
  }

  buildScene(id: string, taskId?: string) {
    return this.run(async () => this.current?.projectId === id ? this.displayed()! :
      { ...publicScene(await this.readBuildProject(id, taskId)), webSource: undefined, webOverrides: undefined, generating: true });
  }

  setView(id: string, preset: ViewPreset, framing?: Framing) {
    return this.run(async () => {
      if (this.current?.projectId !== id)
        throw new StudioError('project_conflict', 'Read the active scene before changing its view.');
      if (this.current.webScene && (this.current.webScene.camera !== 'studio' || this.current.webScene.cameraSpace === '2d'))
        throw new StudioError('invalid_input', 'View presets require a studio Web camera.');
      this.requestedTimeline = undefined;
      this.requestedView = { preset, ...(framing && { framing }), sequence: ++this.viewSequence };
      this.changed(this.displayed(), 'interaction');
      return { projectId: id, requestedView: preset };
    });
  }
  previewTimeline(id: string, revision: number, preview: TimelinePreview) {
    return this.run(async () => {
      if (this.current?.projectId !== id || this.current.revision !== revision)
        throw new StudioError('revision_conflict', 'Read the displayed scene again.');
      if (preview.playing) this.assertEditable(id);
      const sequence = this.current.cinematography;
      const ranges = sequence ? visibleShotRanges(shotRanges(sequence.shots), sequence.cameras) : [];
      const model = this.current.modeling;
      const lights = softboxTimeRange(model?.softboxes, sequence?.objects);
      if (this.current.webScene && (this.current.webScene.mode === 'preview' || preview.timeMs > this.current.webScene.durationMs))
        throw new StudioError('invalid_input', 'Web scene does not support this time.');
      const duration = this.current.webScene?.durationMs ?? Math.max(timelineDuration(ranges), objectTimelineEnd(sequence?.objects), lights?.endMs ?? 0);
      if (preview.playing && (!duration || preview.timeMs > duration))
        throw new StudioError('invalid_input', 'Choose a time within the visible timeline.');
      this.requestedTimeline = { ...preview, revision, sequence: ++this.viewSequence };
      this.requestedView = undefined;
      this.changed(this.displayed(), undefined, undefined, true);
      return { projectId: id, revision, ...preview };
    });
  }
  selectCamera(id: string, cameraId: string, timelineSelectionId?: string) {
    return this.run(async () => {
      if (this.current?.projectId !== id)
        throw new StudioError('project_conflict', 'The active project changed.');
      this.assertEditable(id);
      if (!hasSceneCamera(this.current, cameraId))
        throw new StudioError('unknown_camera', 'Unknown camera: ' + cameraId);
      this.targets = [];
      this.selectedMaterial = undefined;
      this.timelineSelectionId = timelineSelectionId;
      this.requestedCameraSelection = { id: cameraId, sequence: ++this.viewSequence };
      this.changed(this.displayed(), 'interaction');
    });
  }

  select(id: string, objectId: string | null, fromEditor = false, toggle = false, materialPart?: string, timelineSelectionId?: string) {
    if (materialPart !== undefined && (!objectId || toggle))
      return Promise.reject(new StudioError('invalid_input', 'Select an existing material part.'));
    return this.applyTargets(id, objectId ? [{ objectId, ...(materialPart !== undefined && { part: materialPart }) }] : [],
      toggle ? 'toggle' : 'replace', fromEditor, timelineSelectionId, materialPart !== undefined);
  }

  selectTargets(id: string, input: unknown, mode: unknown) {
    return this.applyTargets(id, targetsInput.parse(input), selectionMode.parse(mode), true);
  }

  private applyTargets(id: string, incoming: ObjectTarget[], mode: SelectionMode, fromEditor: boolean,
    timelineSelectionId?: string, materialRequired = false) {
    return this.run(async () => {
      if (fromEditor) this.assertEditable(id);
      const scene = this.current;
      if (!scene || scene.projectId !== id)
        throw new StudioError('project_conflict', 'The active project changed.');
      const objects = new Set(selectableObjects(scene).map(item => item.objectId));
      const lights = new Set(scene.modeling?.softboxes?.map(box => box.objectId));
      const next = nextSelection(this.targets, incoming, mode, owner => lights.has(owner));
      if (next.length > 256 || (next.length > 1 && next.some(t => lights.has(t.objectId))))
        throw new StudioError('invalid_input', 'Select up to 256 objects or one light.');
      const seen = new Set<string>();
      for (const target of next) {
        if (!objects.has(target.objectId)) throw new StudioError('unknown_object', 'Unknown object: ' + target.objectId);
        const key = JSON.stringify([target.objectId, target.part]);
        if (seen.has(key)) throw new StudioError('invalid_input', 'Duplicate target.');
        seen.add(key);
      }
      const first = next[0];
      const material = next.length === 1 && first.part
        ? await this.resolveMaterial(scene, { objectId: first.objectId, part: first.part }) : undefined;
      if (materialRequired && !material)
        throw new StudioError('invalid_input', 'Select an existing material part.');
      this.targets = next;
      this.selectedMaterial = material;
      this.timelineSelectionId = timelineSelectionId;
      this.requestedCameraSelection = this.selection.length ? undefined : { id: null, sequence: ++this.viewSequence };
      this.objectSelectionSequence++;
      this.changed(this.displayed(), 'interaction');
      return { projectId: id, selectedObjectId: this.selectedObjectId ?? null,
        selectedObjectIds: [...this.selection], selectedMaterial: this.selectedMaterial };
    });
  }
  private async resolveMaterial(scene: StudioProject, material: NonNullable<DisplayedProject['selectedMaterial']>) {
    const instance = scene.assetInstances?.find(item => item.objectId === material.objectId);
    if (instance) {
      if (material.asset?.resourceId === instance.resourceId) return material;
      const resource = scene.assetResources!.find(item => item.resourceId === instance.resourceId)!;
      const asset = await glbMaterialSelection(this.files.get(scene.projectId)!.path, resource, material.part);
      if (asset) return { objectId: material.objectId, part: material.part, asset };
      return;
    }
    const object = scene.modeling?.objects.find(item => item.objectId === material.objectId);
    if (object?.role === 'surroundings' && object.parts.some(part => part.key === material.part)) return material;
  }

  private rememberTabHistory() {
    if (this.current && (this.past.length || this.future.length)) {
      this.tabHistory.set(this.current.projectId, { revision: this.current.revision, past: this.past, future: this.future });
    }
  }
  prepareAgentDraft(projectId: string, agent: AgentChat['agent'], text: string) {
    if (!this.current || this.current.projectId !== projectId || !this.activeChat || agent !== this.activeChat.agent)
      throw new StudioError('project_conflict', 'The linked project or agent changed.');
    if (typeof text !== 'string' || !text.trim())
      throw new StudioError('invalid_input', 'Enter text for the draft.');
    if (this.activeChat.agent === 'WorkBuddy') return { agent: 'WorkBuddy', text } as const;
    const url = new URL('codex://threads/' + this.activeChat.threadId);
    url.searchParams.set('prompt', text);
    return { agent: 'Codex', url: url.href } as const;
  }

  codexDraftUrl(projectId: string, text: string) {
    const draft = this.prepareAgentDraft(projectId, 'Codex', text);
    if (draft.agent !== 'Codex') throw new StudioError('project_conflict', 'Expected a linked Codex project.');
    return draft.url;
  }

  forgetProjectTab(id: string) {
    return this.run(async () => {
      if (this.current?.projectId === id) return false;
      this.tabHistory.delete(id);
      return true;
    });
  }

  close(keepTab = false) {
    return this.run(async () => {
      if (keepTab) this.rememberTabHistory();
      this.resetHistory();
      this.current = null;
      this.changed(null);
    });
  }
  open(id: string, completedTaskId?: string, tabKey?: string, agentChat?: AgentChat | null, present = true) {
    return this.run(async () => {
      // A client can bind a chat, but only a window action may replace the project the user is viewing.
      if (!present && this.current && this.current.projectId !== id) {
        if (agentChat !== undefined) await this.agentChats.forOpen(id, agentChat);
        throw new StudioError('project_conflict', 'The user has another project open. open_project leaves their window unchanged.');
      }
      const project = await this.loadForEditing(id);
      const chat = await this.agentChats.forOpen(id, agentChat);
      if (present) await this.unopenedScenes.set(id, false);
      return this.displayProject(project, tabKey, completedTaskId, chat, present);
    });
  }

  private displayProject(project: StoredProject, tabKey?: string, completedTaskId?: string, chat?: AgentChat, present = true) {
    const id = project.projectId;
    this.rememberTabHistory();
    const history = this.tabHistory.get(id);
    this.tabHistory.delete(id);
    this.requestedView = undefined;
    this.targets = [];
    this.timelineSelectionId = undefined;
    this.selectedMaterial = undefined;
    this.requestedTimeline = undefined;
    this.past = history?.revision === project.revision ? history.past : [];
    this.future = history?.revision === project.revision ? history.future : [];
    this.requestedCameraSelection = undefined;
    this.currentPresented = present || (this.isDisplayed(id) && this.currentPresented);
    this.activeChat = chat;
    this.current = project;
    let cleared = false;
    for (const task of this.tasks.values()) {
      if (task.projectId !== id || !task.outcome || (completedTaskId !== undefined && task.id !== completedTaskId)) continue;
      this.tasks.delete(task.id);
      cleared = true;
    }
    if (cleared) this.tasksChanged(this.listBuildTasks());
    const scene = this.displayed()!;
    this.changed(scene, undefined, tabKey, !present);
    return scene;
  }

  // Review metadata has its own optimistic version. It does not edit the scene or reset playback/history.
  private readonly noteRecovery = new NoteRecovery();
  noteImages(id: string) {
    return noteImages(this.directory, id);
  }

  saveShotNotes(id: string, revision: number, version: number, items: unknown, image?: NoteImage, replay = false) {
    return this.run(async () => {
      const current = this.current;
      if (!current || current.projectId !== id || current.revision !== revision || (current.shotNotes?.version ?? 0) !== version)
        throw new StudioError('revision_conflict', 'Read the displayed scene and notes again.');
      this.assertEditable(id);
      const recovery = this.noteRecovery.forProject(id);
      const shotNotes = nextShotNotes(current.shotNotes, items, replay ? item => recovery.number(item) : undefined);
      const next = { ...current, shotNotes };
      const path = this.files.get(id)!.path;
      const file = await this.projectFiles.save(path, next);
      await this.index(path, next, file);
      // A missing visual aid must never prevent saving the text and geometry.
      await this.noteImages(id).update(shotNotes.items, image, recovery, current.shotNotes?.items, replay).catch(() => {});
      this.current = next;
      this.changed(this.displayed(), undefined, undefined, true);
      return shotNotes;
    });
  }

  private async commit(next: StoredProject, past: StudioProject[], future: StudioProject[], finishAutomaticBuild = false,
    objectEdit?: DisplayedProject['objectEdit']) {
    const path = this.files.get(next.projectId)!.path;
    const material = this.current?.projectId === next.projectId && this.selectedMaterial
      ? await this.resolveMaterial(next, this.selectedMaterial) : undefined;
    const file = await this.projectFiles.save(path, next);
    await this.index(path, next, file);
    // Legacy build clients finish by committing their final shots, sometimes from another connection.
    const leases = this.generation.get(next.projectId);
    if (finishAutomaticBuild && leases) {
      for (const [owner, lease] of leases) if (lease.automatic) {
        clearTimeout(lease.timer);
        leases.delete(owner);
        await this.markSceneGenerated(next.projectId);
        this.finishTask(lease.taskId);
      }
      if (!leases.size) {
        this.generation.delete(next.projectId);
        this.summaryChanged(this.projectSummary(next.projectId));
        if (this.current?.projectId === next.projectId) this.requestedView = undefined;
      }
    }
    if (this.current?.projectId !== next.projectId) return;
    this.current = next;
    this.past = past;
    this.future = future;
    const cameraId = this.requestedCameraSelection?.id;
    if (cameraId && !hasSceneCamera(next, cameraId)) {
      this.requestedCameraSelection = { id: null, sequence: ++this.viewSequence };
      this.timelineSelectionId = undefined;
    }
    this.requestedTimeline = undefined;
    if (this.targets.length) {
      const present = new Set(selectableObjects(next).map(object => object.objectId));
      this.targets = this.targets.filter(t => present.has(t.objectId) && !(this.selectedMaterial && !material));
    }
    this.selectedMaterial = material;
    const displayed = this.displayed()!;
    if (objectEdit) displayed.objectEdit = objectEdit;
    this.changed(displayed, undefined, undefined, true);
  }

  async restore(id: string, expectedRevision: number, direction: 'undo' | 'redo') {
    return (await this.restoreWithState(id, expectedRevision, direction)).cinematography;
  }

  restoreWithState(id: string, expectedRevision: number, direction: 'undo' | 'redo') {
    return this.run(async () => {
      const current = this.current;
      if (!current || current.projectId !== id || current.revision !== expectedRevision)
        throw new StudioError('revision_conflict', 'Read the displayed scene again.');
      this.assertEditable(id);
      if (direction !== 'undo' && direction !== 'redo')
        throw new StudioError('invalid_input', 'Unknown history direction.');
      const undo = direction === 'undo';
      const previous = (undo ? this.past : this.future).at(-1);
      if (!previous) throw new StudioError('invalid_input', 'No matching history entry.');
      // Project names are metadata outside the scene edit history.
      const next = { ...previous, name: current.name, shotNotes: current.shotNotes, revision: nextRevision(current), editReceipts: current.editReceipts };
      const snapshot = publicScene(current);
      await this.commit(next, undo ? this.past.slice(0, -1) : [...this.past, snapshot],
        undo ? [...this.future, snapshot] : this.future.slice(0, -1));
      return { projectId: id, revision: next.revision, history: this.historyState, cinematography: next.cinematography };
    });
  }

  update(input: unknown, fromEditor = false, stagedIds?: string[], buildId?: string): Promise<EditResult> {
    return this.run(async () => {
      const edit: SceneEdit = fromEditor && input && typeof input === 'object' && 'projectAspect' in input
        ? projectAspectEdit.parse(input) : updateScene.parse(input);
      if (fromEditor) this.assertEditable(edit.projectId);
      const current = await this.readBuildProject(edit.projectId, fromEditor ? undefined : buildId);
      const prepared = await prepareWorkspaceEdit(current, edit, this.files.get(edit.projectId)!.path,
        this.current?.projectId === edit.projectId ? this.selectedObjectId : undefined, stagedIds, this.readLocalAsset, this.current?.projectId === edit.projectId ? this.selection : [],
        this.current?.projectId === edit.projectId ? this.selectedMaterial : undefined);
      const { next, result, sceneChanged, objectEdit } = prepared;
      if (!next) return result;
      // The receipt references this result and is persisted atomically with the edit.
      if (edit.verifyMotion) result.motionImpact = motionImpact(current, next, edit.verifyMotion);
      await this.commit(next, sceneChanged ? [...this.past.slice(1 - historyLimit), publicScene(current)] : this.past,
        sceneChanged ? [] : this.future, !fromEditor && !!edit.cinematography?.shots.length,
        objectEdit);
      return result;
    });
  }
}
