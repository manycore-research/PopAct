import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { restoreSession } from '../shared/session';

export class SessionStore {
  constructor(private readonly filename: string) {}

  async read() {
    try {
      const record = JSON.parse(await readFile(this.filename, 'utf8'));
      return restoreSession(record);
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return restoreSession(null);
      throw error;
    }
  }

  async skip() {
    const record = { kind: 'skipped', since: Date.now() };
    const temporary = this.filename + '.' + randomUUID();
    try {
      await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.filename);
    } finally {
      await rm(temporary, { force: true });
    }
    return restoreSession(record);
  }

  async clear() {
    await rm(this.filename, { force: true });
    return restoreSession(null);
  }
}
