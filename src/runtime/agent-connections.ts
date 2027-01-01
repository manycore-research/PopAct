import { z } from 'zod';
import type { McpConnection } from './window-activation';
import type { AgentConnection } from '../shared/project';

export const presenceReport = z.strictObject({
  sessionId: z.uuid(), name: z.string().trim().min(1).max(100), online: z.boolean()
});

export function agentDisplayName(client: { name: string; title?: string }, configured?: string) {
  const name = configured?.trim() || client.title?.trim() || client.name.trim();
  if (/work[ -]?buddy/i.test(name)) return 'WorkBuddy';
  if (/^(codex|codex-mcp-client)$/i.test(name) || (!configured && client.name === 'codex-mcp-client')) return 'Codex';
  if (/^claude[-_ ]?code(?:[-_ ].*)?$/i.test(name)) return 'Claude Code';
  return name.slice(0, 100);
}

const leaseMs = 35_000;
const retentionMs = 10 * 60_000;

export class AgentConnections {
  private sessions = new Map<string, { name: string; expires: number }>();
  private attempts = new Map<string, number>();

  constructor(private readonly now = Date.now, private readonly onConnected?: (source: McpConnection) => void,
    private readonly onChange?: (connections: AgentConnection[]) => void) {}

  private lastState = '[]';

  private publish() {
    const connections = this.list();
    const state = JSON.stringify(connections);
    if (state === this.lastState) return;
    this.lastState = state;
    this.onChange?.(connections);
  }

  report({ sessionId, name, online }: z.infer<typeof presenceReport>, source?: McpConnection | null) {
    const now = this.now();
    const firstReport = !this.sessions.has(sessionId);
    if (!online && firstReport) return;
    this.sessions.set(sessionId, { name, expires: online ? now + leaseMs : now });
    if (online) this.attempts.delete(name);
    this.publish();
    if (firstReport && source?.sessionId === sessionId) this.onConnected?.(source);
  }

  connecting(name: string) {
    this.attempts.set(name, this.now() + 5 * 60_000);
    this.publish();
  }

  failed(name: string) {
    if (this.attempts.has(name)) this.attempts.set(name, this.now());
    this.publish();
  }

  // A desktop app that is not installed never starts a session. Drop that launch
  // attempt so the project does not show a disconnected badge. A real session remains.
  cancel(name: string) {
    this.attempts.delete(name);
    this.publish();
  }

  list(): AgentConnection[] {
    const now = this.now();
    const states = new Map<string, AgentConnection['state']>();
    const activeCounts = new Map<string, number>();
    for (const [id, { name, expires }] of this.sessions) {
      if (expires + retentionMs <= now) this.sessions.delete(id);
      else if (expires > now) {
        states.set(name, 'connected');
        activeCounts.set(name, (activeCounts.get(name) ?? 0) + 1);
      }
      else if (!states.has(name)) states.set(name, 'disconnected');
    }
    for (const [name, expires] of this.attempts) {
      if (expires + retentionMs <= now) this.attempts.delete(name);
      else if (states.get(name) !== 'connected') states.set(name, expires > now ? 'connecting' : 'disconnected');
    }
    return Array.from(states, ([name, state]) => ({ name, state, connectedSessions: activeCounts.get(name) ?? 0 }));
  }
}
