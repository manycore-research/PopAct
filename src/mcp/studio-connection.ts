import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { desktopSessionDirectory, registeredDesktopSessions, sessionFile } from '../runtime/session';
import type { McpConnection, WindowCaller } from '../runtime/window-activation';

const sessionSchema = z.object({
  port: z.number().int().min(1).max(65535),
  token: z.uuid(),
  workspaceRoot: z.string().optional(),
  profile: z.string().refine(isAbsolute).nullable().optional()
});
type Session = z.infer<typeof sessionSchema>;
type RequestContext = { codexThreadId?: string; caller?: McpConnection | WindowCaller; signal?: AbortSignal };

const statusPath = '/v1/workbench/get_popact_status';
const presencePath = '/v1/agents/presence';

export class StudioTargetConflict extends Error {}
class StudioOffline extends Error {
  constructor() { super('No active PopAct session. Tell the user PopAct is offline.'); }
}

export function isStudioOffline(error: unknown) {
  return error instanceof StudioOffline ||
    (error instanceof TypeError && (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ECONNREFUSED');
}

async function readSession(path: string) {
  try { return sessionSchema.parse(JSON.parse(await readFile(path, 'utf8'))); }
  catch { throw new StudioOffline(); }
}

function studioUrl(session: Session, path: string) {
  return 'http://127.0.0.1:' + session.port + path;
}

async function isLiveDesktop(session: Session, workspaceRoot?: string) {
  try {
    const response = await fetch(studioUrl(session, statusPath), {
      method: 'POST', headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
      body: '{}', redirect: 'error', signal: AbortSignal.timeout(1500)
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const status = await response.json();
    return status.online === true && (!workspaceRoot || status.workspaceRoot === workspaceRoot);
  } catch {
    return false;
  }
}

export function createStudioConnection(workspaceRoot: string, configuredPath = sessionFile(),
  directory = desktopSessionDirectory(workspaceRoot)) {
  let selected: { path: string; profile?: string | null } | undefined;
  let selecting: Promise<Session> | undefined;

  async function readTarget(path: string, presence: boolean) {
    const session = await readSession(path);
    if (session.workspaceRoot === workspaceRoot) return session;
    if (presence || await isLiveDesktop(session)) {
      throw new StudioTargetConflict('Another PopAct checkout is running. Close it before opening this workspace.');
    }
    throw new StudioOffline();
  }

  async function selectTarget(allowDiscovery: boolean) {
    try {
      const session = await readTarget(configuredPath, false);
      if (await isLiveDesktop(session)) {
        selected = { path: configuredPath };
        return session;
      }
    } catch (error) {
      if (!isStudioOffline(error)) throw error;
    }
    if (!allowDiscovery) throw new StudioOffline();

    const paths = new Set(await registeredDesktopSessions(directory));
    paths.delete(configuredPath);
    const available = await Promise.all([...paths].map(async path => {
      const session = await readSession(path).catch(() => undefined);
      if (session?.workspaceRoot !== workspaceRoot || session.profile === undefined) return;
      if (await isLiveDesktop(session, workspaceRoot)) return { path, session, profile: session.profile };
    }));
    const live = available.filter(candidate => candidate !== undefined);
    if (live.length > 1) {
      throw new StudioTargetConflict('Multiple PopAct sessions from this installation are running. Copy the connection prompt from the project you want to use and reload its MCP configuration.');
    }
    const [candidate] = live;
    if (!candidate) throw new StudioOffline();
    selected = { path: candidate.path, profile: candidate.profile };
    return candidate.session;
  }

  async function targetFor(path: string, payload: unknown) {
    const presence = path === presencePath;
    if (selected || presence) return readTarget(selected?.path ?? configuredPath, presence);
    // Bind to a profile for the life of the MCP session so subsequent edits stay on the verified instance.
    const allowDiscovery = path === statusPath || path === '/v1/scene/project' || path === '/v1/focus' ||
      (payload === undefined && (path === '/v1/scene' || path === '/v1/projects'));
    selecting ??= selectTarget(allowDiscovery).finally(() => { selecting = undefined; });
    return selecting;
  }

  async function request(path: string, payload?: unknown, timeoutMs?: number | null, buildId?: string,
    context: RequestContext = {}) {
    const session = await targetFor(path, payload);
    const timeout = timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs ??
      (path === '/v1/scene/export-glb' ? 120000 : path === '/v1/navigation' ? 10000 : 5000));
    const signal = timeout && context.signal ? AbortSignal.any([context.signal, timeout]) : timeout ?? context.signal;
    const response = await fetch(studioUrl(session, path), {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json', ...(buildId && { 'X-Studio-Build': buildId }),
        ...(context.codexThreadId && { 'X-Studio-Codex-Thread': context.codexThreadId }),
        ...(context.caller && { 'X-Studio-Window-Caller': encodeURIComponent(JSON.stringify(context.caller)) }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      redirect: 'error', signal
    });
    const data = await response.json();
    if (!response.ok) throw new Error((data.code ?? response.status) + ': ' + data.error
      + (data.details ? ' ' + JSON.stringify(data.details) : ''));
    return data;
  }

  return {
    request,
    profileForLaunch: (configuredProfile: string | undefined) =>
      selected?.profile === undefined ? configuredProfile : selected.profile ?? undefined
  };
}
