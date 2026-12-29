import { mcpConnection, readDiagnosticHeader, windowCaller, type WindowRequest } from './window-activation';
import { AgentConnections, presenceReport } from './agent-connections';
import { checkDelivery } from '../shared/web-delivery';
import { deliveryPrompt } from './web-validation';
import { runWorkbenchTool, workbenchTools, type WorkbenchHandlers, type WorkbenchTool } from './workbench-tools';
import { retestRequest, type RetestRequest } from './retest';
import { maxDecalPngBytes } from '../shared/modeling';
import { agentChat } from './project-agent-chat';
import { buildProgress, buildOutcome } from '../shared/scene-build';
import type { VideoExports } from '../shared/video-export';
import { sidebarPages, type StudioPage } from '../shared/navigation';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { createProject, exportGlb, exportTimeline, exportViewportStill, previewTimeline, projectId, selectObject, setView, updateScene } from './edit';
import type { SkillRegistry } from './skills';
import { runScenePython, scenePython } from './scene-python';
import { skillName } from '../shared/skills';
import { exportSceneGlb } from './glb-export';
import { loadProject } from './project';
import type { Session } from './session';
import { Workspace, StudioError } from './workspace';
import { maxModelImageBytes, ModelGenerationError, type ModelGenerationRuntime } from '../shared/model-generation';
import { generateModel, getGeneration, inspectGeneration, quoteGeneration, startGeneration } from './model-generation-input';

async function body(req: IncomingMessage, limit = 256 * 1024) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new StudioError('invalid_input', 'Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function listen(handler: (
  req: IncomingMessage, signal: AbortSignal, afterResponse: (action: () => void) => void
) => Promise<unknown>) {
  const token = randomUUID();
  const server = createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== 'Bearer ' + token || req.headers.origin)
      return send(401, { error: 'Unauthorized' });
    const connection = new AbortController();
    res.once('close', () => { if (!res.writableFinished) connection.abort(); });
    try {
      const result = await handler(req, connection.signal, action => res.once('finish', action));
      if (!connection.signal.aborted) send(200, result);
    } catch (err) {
      if (connection.signal.aborted) return;
      if (err instanceof ModelGenerationError) {
        send(400, { code: err.code, error: err.message, details: err.details });
      } else if (err instanceof StudioError) {
        const status = err.code.endsWith('_conflict') ? 409 : err.code.startsWith('unknown_') ? 404
          : err.code === 'wrong_method' ? 405 : 400;
        if (status === 405) res.setHeader('Allow', 'GET');
        send(status, { code: err.code, error: err.message });
      } else if (err instanceof SyntaxError || err instanceof z.ZodError) {
        send(400, { code: 'invalid_input', error: err.message });
      } else {
        console.error('PopAct Runtime:', err);
        send(500, { code: 'runtime_error', error: 'Operation failed. Check the local project file and retry.' });
      }
    }
  });
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  const session: Session = { port: (server.address() as AddressInfo).port, token };
  return { ...session, close: () => new Promise<void>((done, reject) =>
    server.close(error => error ? reject(error) : done())) };
}

export async function startRuntime(filename: string) {
  const project = await loadProject(filename);
  const path = '/v1/projects/' + project.projectId;
  const server = await listen(async req => {
    if (req.url !== path) throw new StudioError('unknown_project', 'Unknown project');
    if (req.method !== 'GET') throw new StudioError('wrong_method', 'Method not allowed');
    return project;
  });
  return { ...server, projectUrl: 'http://127.0.0.1:' + server.port + path };
}

export async function startStudioServer(workspace: Workspace, showWindow: (request: WindowRequest) => void,
  windowState: () => { workspaceRoot?: string; homeVisible?: boolean; layoutRestored?: boolean } = () => ({}),
  exportFrame?: (id: string, revision: number) => Promise<unknown>, skills?: SkillRegistry, openPage?: (page: StudioPage) => Promise<void>, videos?: VideoExports, glbDirectory?: string,
  generationServices?: () => { generation: ModelGenerationRuntime },
  exportLocalModel?: (localAssetId: string) => Promise<unknown>, importLocalModel?: (path: string) => Promise<unknown>,
  confirmCodexLaunch?: (id: string) => boolean, agents = new AgentConnections(), desktop: Partial<WorkbenchHandlers> = {},
  quitDesktop?: () => void, dispatchRetest?: (request: RetestRequest) => Promise<unknown>,
  exportStill?: (input: z.infer<typeof exportViewportStill>, taskId: string | undefined, signal: AbortSignal) => Promise<unknown>) {
  // All MCP connections to this desktop instance share the first-wake decision.
  let firstWake = true;
  let quitRequested = false;
  function registry() {
    if (!skills) throw new StudioError('unavailable', 'Skill registry is unavailable.');
    return skills;
  }
  const handlers: Partial<WorkbenchHandlers> = {
    get_popact_status: () => ({ online: true, pid: process.pid, ...windowState(), agentConnections: agents.list() }),
    restore_project: async ({ projectId, expectedRevision, direction }) => {
      const { revision, history } = await workspace.restoreWithState(projectId, expectedRevision, direction);
      return { projectId, revision, ...history };
    },
    list_build_tasks: ({ projectId, status }) => workspace.listBuildTasks().filter(task =>
      (!projectId || task.projectId === projectId) && (!status || status === (task.outcome ?? 'active'))),
    duplicate_project: ({ projectId, suffix }) => workspace.duplicateProject(projectId, suffix),
    import_html_scene: ({ path, name, dryRun }) => workspace.importWebSource(path, dryRun, name),
    get_web_source: ({ projectId, expectedRevision }, buildId) => workspace.getWebSource(projectId, expectedRevision, buildId),
    update_web_source: ({ projectId, expectedRevision, requestId, path }, buildId) =>
      workspace.updateWebSource(projectId, expectedRevision, requestId, path, buildId),
    inspect_web_object: async ({ projectId, objectId }, buildId) => {
      const project = await workspace.buildScene(projectId, buildId);
      const object = project.webScene?.objects.find(o => o.objectId === objectId);
      if (!object) throw new StudioError('unknown_object', 'Unknown Web object.');
      const canvasTrack = project.cinematography?.canvas?.objects?.find(t => t.id === objectId);
      return { revision: project.revision, object, ...(canvasTrack && { canvasTrack }), track: project.cinematography?.objects?.find(t => t.id === objectId) };
    },
    validate_web_scene: async ({ projectId, format }, buildId) => {
      const project = await workspace.buildScene(projectId, buildId);
      const { revision, webScene } = project;
      if (!webScene) throw new StudioError('invalid_input', 'Expected Web project.');
      const { sourceHash, camera, mode, durationMs, effects, objects } = webScene;
      return { revision, sourceHash, camera, ...(webScene.cameraSpace && { cameraSpace: webScene.cameraSpace }), mode, durationMs, effects,
        report: format && checkDelivery(project, format), bindings: objects.length,
        actions: objects.reduce((n, o) => n + o.actions.length, 0), timeControlled: mode !== 'preview' };
    },
    import_project_file: ({ path }) => workspace.importProjectFile(path),
    select_camera: async ({ projectId, cameraId, timelineSelectionId }) => {
      await workspace.selectCamera(projectId, cameraId, timelineSelectionId);
      return { projectId, cameraId };
    },
    install_skill: async ({ path }) => {
      const skills = registry();
      const { doc, update } = await skills.preview(path);
      await skills.install(path, doc);
      return { name: doc.name, updated: update };
    },
    remove_skill: async ({ name }) => { await registry().remove(name); return { name, removed: true }; },
    set_skill_enabled: async ({ name, source, enabled }) => {
      await registry().setEnabled(name, enabled);
      return { name, source, enabled };
    },
    ...desktop
  };
  return listen(async (req, signal, afterResponse) => {
    const { generation } = generationServices?.() ?? {};
    const header = req.headers['x-studio-build'];
    const buildId = typeof header === 'string' ? header : undefined;
    const provider = () => {
      if (!generation) throw new StudioError('unavailable', '3D generation is unavailable in this PopAct session.');
      return generation;
    };
    if (req.method === 'POST' && req.url?.startsWith('/v1/workbench/')) {
      const name = req.url.slice('/v1/workbench/'.length);
      if (!Object.hasOwn(workbenchTools, name)) throw new StudioError('unknown_route', 'Unknown workbench operation.');
      return runWorkbenchTool(handlers, name as WorkbenchTool, await body(req), buildId);
    }
    switch (req.method + ' ' + req.url) {
      case 'POST /v1/quit': {
        if (!quitDesktop) throw new StudioError('unavailable', 'This runtime cannot quit the desktop client.');
        z.strictObject({}).parse(await body(req));
        // Flush the receipt before Electron closes the HTTP server during shutdown.
        afterResponse(() => {
          if (quitRequested) return;
          quitRequested = true;
          quitDesktop();
        });
        return { pid: process.pid };
      }
      case 'POST /v1/retests': {
        if (!dispatchRetest) throw new StudioError('unavailable', 'This runtime cannot launch retests.');
        return dispatchRetest(retestRequest.parse(await body(req)));
      }
      case 'GET /v1/agents':
        return agents.list();
      case 'POST /v1/agents/presence':
        const presence = presenceReport.parse(await body(req, 2048));
        agents.report(presence, readDiagnosticHeader(req.headers['x-studio-window-caller'], mcpConnection));
        return { ok: true, agentConnections: agents.list() };
      case 'GET /v1/model-generation/apis':
        if (!generation) throw new StudioError('unavailable', '3D generation is unavailable in this PopAct session.');
        return generation.listApis();
      case 'POST /v1/assets/import-model': {
        if (!importLocalModel) throw new StudioError('unavailable', 'Local model import is unavailable.');
        const { path } = z.strictObject({ path: z.string().min(1).max(4096) }).parse(await body(req));
        return importLocalModel(path);
      }
      case 'POST /v1/assets/export-model': {
        if (!exportLocalModel) throw new StudioError('unavailable', 'Local model export is unavailable.');
        const { localAssetId } = z.strictObject({ localAssetId: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/) }).parse(await body(req));
        return exportLocalModel(localAssetId);
      }
      case 'GET /v1/assets/models':
        if (!generation) throw new StudioError('unavailable', 'The model library is unavailable.');
        return generation.listAssets();
      case 'POST /v1/model-generation/start':
      case 'POST /v1/model-generation/quote': {
        // Bound the encoded image bytes and leave room for per-image names and MIME types.
        const raw = await body(req, 4 * Math.ceil(maxModelImageBytes / 3) + 32 * 1024);
        const start = req.url === '/v1/model-generation/start' ? startGeneration.parse(raw) : undefined;
        const input = start ?? quoteGeneration.parse(raw);
        const source = input.mode === 'text' ? { mode: 'text' as const, prompt: input.prompt! }
          : { mode: 'image' as const, imageRef: input.imageRef, expectedProvider: input.expectedProvider,
              imageAttachment: input.imageAttachment, imageLink: input.imageLink, imageRecipe: input.imageRecipe };
        if (!generation) throw new StudioError('unavailable', '3D generation is unavailable in this PopAct session.');
        const readSkill = async () => {
          if (!input.skill) return;
          if (!skills) throw new StudioError('unavailable', 'Skill registry is unavailable.');
          const doc = await skills.read(input.skill.name, true);
          return doc.generation;
        };
        if (start) return generation.start(source, start, readSkill, signal);
        return generation.quote(source, { target: input.target, maxCredits: input.maxCredits, skill: await readSkill() }, signal);
      }
      case 'POST /v1/model-generation/generate':
        return provider().generate(generateModel.parse(await body(req)));
      case 'POST /v1/model-generation/retry-download':
        if (!generation) throw new StudioError('unavailable', '3D generation is unavailable in this PopAct session.');
        return generation.retryDownload(getGeneration.parse(await body(req)));
      case 'POST /v1/model-generation/task': {
        const input = inspectGeneration.parse(await body(req));
        const task = await provider().get(input);
        if (!task.localAssetId) return task;
        const placement = task.targetProjectId
          ? await workspace.generationPlacement(task.targetProjectId, input.taskId, task.localAssetId)
          : undefined;
        return { ...task, placementState: placement ? 'PLACED' : 'AWAITING_PLACEMENT', placement };
      }
      case 'GET /v1/skills/all': return registry().list();
      case 'GET /v1/skills': {
        if (!skills) throw new StudioError('unavailable', 'Skill registry is unavailable.');
        return (await skills.list()).filter(skill => skill.enabled).map(({ name, description }) => ({ name, description }));
      }
      case 'POST /v1/skills/read': {
        if (!skills) throw new StudioError('unavailable', 'Skill registry is unavailable.');
        const { name } = z.strictObject({ name: skillName, source: z.literal('local').optional() }).parse(await body(req));
        return skills.read(name, true);
      }
      case 'POST /v1/navigation': {
        const { page } = z.strictObject({ page: z.enum(sidebarPages) }).parse(await body(req));
        if (!openPage) throw new StudioError('unavailable', 'The PopAct window cannot navigate.');
        await workspace.close(true);
        await openPage(page);
        return { page, ...windowState() };
      }
      case 'POST /v1/focus': {
        const source = readDiagnosticHeader(req.headers['x-studio-window-caller'], windowCaller);
        showWindow({ route: '/v1/focus', caller: source?.tool === 'open_popact' ? source : null });
        const state = windowState();
        const arrangeOnWake = firstWake && !state.layoutRestored;
        firstWake = false;
        return { ready: true, pid: process.pid, arrangeOnWake, agentConnections: agents.list(), ...state };
      }
      case 'POST /v1/agent-launches/confirm':
      case 'GET /v1/projects': {
        const confirmation = req.method === 'POST'
          ? z.strictObject({ launchId: z.uuid() }).parse(await body(req)) : undefined;
        const projects = (await workspace.list()).map(({ projectId, name, revision }) => ({ projectId, name, revision }));
        if (confirmation && !confirmCodexLaunch?.(confirmation.launchId))
          throw new StudioError('launch_conflict', 'This PopAct launch has expired. Open a new chat from PopAct.');
        const threadId = req.headers['x-studio-codex-thread'];
        if (!confirmation && typeof threadId === 'string') confirmCodexLaunch?.(threadId);
        return projects;
      }
      case 'POST /v1/scene/python': return runScenePython(workspace, scenePython.parse(await body(req)), buildId);
      case 'POST /v1/scene/project': {
        const args = z.strictObject({ projectId }).parse(await body(req));
        return { scene: await workspace.buildScene(args.projectId, buildId) };
      }
      case 'GET /v1/scene': return { scene: await workspace.active() };
      case 'POST /v1/projects': {
        const { name, template, projectAspect } = createProject.parse(await body(req));
        const project = await workspace.create(name, template, undefined, projectAspect);
        return { projectId: project.projectId, name, revision: project.revision };
      }
      case 'POST /v1/open': {
        const args = z.strictObject({ projectId, agentChat: agentChat.nullish(), codexThreadId: z.uuid().optional() }).parse(await body(req));
        const scene = await workspace.open(args.projectId, undefined, undefined,
          args.agentChat !== undefined ? args.agentChat : args.codexThreadId ? { agent: 'Codex', threadId: args.codexThreadId } : undefined,
          false);
        return { projectId: scene.projectId, revision: scene.revision, displayed: false };
      }
      case 'POST /v1/selection': {
        const { projectId, objectId, toggle, materialPart, timelineSelectionId } = selectObject.parse(await body(req));
        const selection = await workspace.select(projectId, objectId, false, toggle, materialPart, timelineSelectionId);
        return toggle || materialPart || timelineSelectionId ? selection : { projectId, selectedObjectId: objectId };
      }
      case 'POST /v1/scene/export-glb': {
        if (!glbDirectory) throw new StudioError('unavailable', 'Scene export is unavailable.');
        const input = exportGlb.parse(await body(req));
        const project = await workspace.active();
        if (project?.webScene && project.projectId === input.projectId) {
          const prompt = deliveryPrompt(project, 'glb', input);
          if (prompt) return prompt;
        }
        return exportSceneGlb(workspace, input, glbDirectory);
      }
      case 'POST /v1/viewport/export': {
        const args = exportViewportStill.parse(await body(req));
        const project = buildId ? await workspace.buildScene(args.projectId, buildId) : await workspace.active();
        if (project?.webScene && project.projectId === args.projectId) {
          const prompt = deliveryPrompt(project, 'png', args);
          if (prompt) return prompt;
          if (!exportStill) throw new StudioError('unavailable', 'Web still export is unavailable.');
          return exportStill(args, buildId, signal);
        }
        if (args.cameraId !== undefined || args.timeMs !== undefined) {
          if (!exportStill) throw new StudioError('unavailable', 'Background still export is unavailable.');
          return exportStill(args, buildId, signal);
        }
        const scene = await workspace.active();
        if (scene?.projectId !== args.projectId || scene.revision !== args.revision)
          throw new StudioError('revision_conflict', 'Read the displayed scene again.');
        if (!exportFrame) throw new StudioError('unavailable','No viewport is attached.');
        try { return await exportFrame(args.projectId,args.revision); }
        catch (error) { throw new StudioError('viewport_unavailable', error instanceof Error ? error.message : 'Export failed'); }
      }
      case 'POST /v1/timeline/export': {
        if (!videos) throw new StudioError('unavailable', 'Video export is unavailable.');
        const request = exportTimeline.parse(await body(req));
        const project = buildId ? await workspace.buildScene(request.projectId, buildId) : await workspace.active();
        if (project?.webScene && project.projectId === request.projectId) {
          const prompt = deliveryPrompt(project, request.format, request);
          if (prompt) return prompt;
        }
        return buildId && videos.startBuild ? videos.startBuild(request, buildId) : videos.start(request);
      }
      case 'POST /v1/timeline/export/status':
      case 'POST /v1/timeline/export/cancel': {
        if (!videos) throw new StudioError('unavailable', 'Video export is unavailable.');
        const { id } = z.strictObject({ id: z.uuid() }).parse(await body(req));
        return req.url?.endsWith('/cancel') ? videos.cancel(id) : videos.status(id);
      }
      case 'POST /v1/timeline/preview': {
        const { projectId, revision, ...preview } = previewTimeline.parse(await body(req));
        return workspace.previewTimeline(projectId, revision, preview);
      }
      case 'POST /v1/view': {
        const { projectId, preset, framing } = setView.parse(await body(req));
        return workspace.setView(projectId, preset, framing);
      }
      case 'POST /v1/scene/generation': {
        const { projectId: id, owner, phase, ...ending } = z.strictObject({
          projectId, owner: z.uuid(), phase: z.enum(['begin', 'automatic', 'renew', 'end']),
          taskId: z.uuid().optional(), outcome: buildOutcome.optional(), reason: z.string().trim().max(500).optional()
        }).parse(await body(req));
        return workspace.setGeneration(id, owner, phase, ending);
      }
      case 'POST /v1/scene/generation/progress': {
        const args = z.strictObject({ projectId, owner: z.uuid(), taskId: z.uuid(), progress: buildProgress }).parse(await body(req));
        return workspace.reportBuildProgress(args.projectId, args.owner, args.taskId, args.progress);
      }
      case 'POST /v1/scene': {
        const input = await body(req, 4 * Math.ceil(maxDecalPngBytes / 3) + 256 * 1024);
        if (input?.addAssetInstances?.generationTaskId !== undefined) {
          const edit = updateScene.parse(input);
          const placement = edit.addAssetInstances!;
          await workspace.buildScene(edit.projectId, buildId);
          await provider().bindPlacement({ taskId: placement.generationTaskId!,
            localAssetId: placement.localAssetId, projectId: edit.projectId });
        }
        return workspace.update(input, false, undefined, buildId);
      }
      default: throw new StudioError('unknown_route', 'Unknown operation');
    }
  });
}
