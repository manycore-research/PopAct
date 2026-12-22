import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { writeAtomicText } from './project-library';

export const agentChat = z.discriminatedUnion('agent', [
  z.strictObject({ agent: z.literal('Codex'), threadId: z.uuid() }),
  z.strictObject({ agent: z.literal('WorkBuddy') })
]);
export type AgentChat = z.infer<typeof agentChat>;

export function originatingChat(client: { name: string; title?: string } | undefined, threadId: unknown, configuredAgent?: string): AgentChat | null {
  if (configuredAgent?.toLowerCase() === 'workbuddy') return { agent: 'WorkBuddy' };
  if (client?.name === 'codex-mcp-client') {
    const id = z.uuid().safeParse(threadId).data;
    return id ? { agent: 'Codex', threadId: id } : null;
  }
  return client && [client.name, client.title ?? ''].some(value => /work[ -]?buddy/i.test(value))
    ? { agent: 'WorkBuddy' } : null;
}

export class ProjectAgentChats {
  constructor(private readonly directory: string) {}

  private file(projectId: string) {
    return join(this.directory, createHash('sha256').update(projectId).digest('hex'));
  }

  async forOpen(projectId: string, chat?: AgentChat | null) {
    const path = this.file(projectId);
    if (chat === null) {
      await this.remove(projectId);
      return undefined;
    }
    if (chat) {
      await mkdir(this.directory, { recursive: true });
      await writeAtomicText(path, JSON.stringify(chat));
      return chat;
    }
    try {
      const stored = await readFile(path, 'utf8');
      const legacyId = z.uuid().safeParse(stored).data;
      if (legacyId) return { agent: 'Codex' as const, threadId: legacyId };
      return agentChat.safeParse(JSON.parse(stored)).data;
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  remove(projectId: string) {
    return rm(this.file(projectId), { force: true });
  }
}
