import { z } from 'zod';

export const windowRoutes = {
  open_popact: '/v1/focus',
  open_project: '/v1/open',
  set_view: '/v1/view',
  preview_timeline: '/v1/timeline/preview',
  update_scene: '/v1/scene',
  set_softboxes: '/v1/scene'
} as const;

export type WindowTool = keyof typeof windowRoutes;
export type WindowRoute = typeof windowRoutes[WindowTool];

const runAsNode = z.enum(['1', '0', 'unset', 'other']);
export function nodeMode(value: string | undefined): z.infer<typeof runAsNode> {
  if (value === undefined) return 'unset';
  if (value === '1' || value === '0') return value;
  return 'other';
}

export const processLaunch = z.object({
  pid: z.int().positive(), ppid: z.int().nonnegative(), ELECTRON_RUN_AS_NODE: runAsNode,
  mcpScript: z.boolean(), studioHome: z.boolean()
});
export function launchDetails(argv = process.argv) {
  return {
    pid: process.pid, ppid: process.ppid, ELECTRON_RUN_AS_NODE: nodeMode(process.env.ELECTRON_RUN_AS_NODE),
    mcpScript: argv.some(arg => /(?:^|[/\\])mcp[/\\]main\.js$/.test(arg)), studioHome: argv.includes('--studio-home')
  };
}

export const mcpConnection = z.object({
  sessionId: z.uuid(),
  agent: z.string().regex(/^[\p{L}\p{N} ._-]{1,80}$/u), process: processLaunch
});
export type McpConnection = z.infer<typeof mcpConnection>;
export const windowCaller = mcpConnection.extend({
  tool: z.enum(Object.keys(windowRoutes) as WindowTool[]), threadId: z.uuid().optional()
});
export type WindowCaller = z.infer<typeof windowCaller>;

export function readDiagnosticHeader<T>(value: unknown, schema: z.ZodType<T>) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try { return schema.safeParse(JSON.parse(decodeURIComponent(value))).data ?? null; }
  catch { return null; }
}

export interface WindowRequest { route: WindowRoute; caller: WindowCaller | null }
