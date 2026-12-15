// Codex app-server uses newline-delimited JSON-RPC over stdio.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { z } from 'zod';

export type CodexCall = (id: number, method: string, params: object) => Promise<unknown>;

export async function withCodexServer<T>(cli: string, operation: (call: CodexCall) => Promise<T>, directory?: string) {
  const child = spawn(cli, ['app-server'], {
    cwd: directory, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true
  });
  let failure: Error | undefined;
  const timeout = setTimeout(() => {
    failure = new Error('Codex app-server timed out after 20 seconds.');
    child.kill();
  }, 20000);
  const closed = new Promise<void>(done => child.once('close', () => {
    clearTimeout(timeout);
    done();
  }));
  const lines = createInterface({ input: child.stdout });
  const replies = lines[Symbol.asyncIterator]();
  child.on('error', error => { failure = error; lines.close(); });
  child.stdin.on('error', error => { failure = error; lines.close(); });
  async function call(id: number, method: string, params: object) {
    await new Promise<void>((done, reject) => {
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n', error => error ? reject(error) : done());
    });
    while (true) {
      const line = await replies.next();
      if (line.done) throw failure ?? new Error('Codex closed the connection.');
      const reply = JSON.parse(line.value);
      if (reply.id !== id || reply.method) continue;
      if (reply.error || !('result' in reply)) {
        const reason = typeof reply.error?.message === 'string' ? ' — ' + reply.error.message : '';
        throw new Error('Codex rejected ' + method + reason);
      }
      return reply.result as unknown;
    }
  }
  try {
    await once(child, 'spawn');
    await call(1, 'initialize', { clientInfo: { name: 'popact', version: '1' } });
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
    return await operation(call);
  } finally {
    child.stdin.end();
    lines.close();
    // The desktop can resume the thread once this app-server releases its writer lock.
    await closed;
  }
}

export async function createCodexThread(cli: string, directory: string) {
  await mkdir(directory, { recursive: true });
  return withCodexServer(cli, async call => {
    const started = await call(2, 'thread/start', { cwd: directory, ephemeral: false });
    const { thread } = z.object({ thread: z.object({ id: z.uuid() }) }).parse(started);
    await call(3, 'thread/name/set', { threadId: thread.id, name: 'PopAct' });
    return thread.id;
  }, directory);
}

export function isCodexThreadArchived(cli: string, threadId: string) {
  return withCodexServer(cli, async call => {
    const result = await call(2, 'thread/list', {
      archived: true, includedThreadIds: [threadId], modelProviders: [], limit: 1
    });
    const { data } = z.object({ data: z.array(z.object({ id: z.string() })) }).parse(result);
    return data.some(thread => thread.id === threadId);
  });
}
