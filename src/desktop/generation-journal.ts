import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Each update publishes its new state only after atomically replacing the file. */
export class GenerationJournal<T> {
  private value?: Promise<T>;
  private serial: Promise<unknown> = Promise.resolve();

  constructor(private readonly filename: string, private readonly parse: (value: unknown) => T,
    private readonly initial: () => T, private readonly needsMigration?: (stored: unknown) => boolean) {}

  read(): Promise<T> {
    return this.value ??= this.load().catch(error => { this.value = undefined; throw error; });
  }

  private async load(): Promise<T> {
    let text: string;
    try { text = await readFile(this.filename, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const fresh = this.initial();
      await this.save(fresh);
      return fresh;
    }
    const stored: unknown = JSON.parse(text);
    const parsed = this.parse(stored);
    if (this.needsMigration?.(stored)) await this.save(parsed);
    return parsed;
  }

  private async save(value: T) {
    await mkdir(dirname(this.filename), { recursive: true, mode: 0o700 });
    const tmp = this.filename + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true });
      await rename(tmp, this.filename);
    } finally { await rm(tmp, { force: true }); }
  }

  update<R>(fn: (next: T) => R): Promise<R> {
    const op = this.serial.then(async () => {
      const next = structuredClone(await this.read());
      const result = fn(next);
      await this.save(next);
      this.value = Promise.resolve(next);
      return result;
    });
    this.serial = op.catch(() => undefined);
    return op;
  }
}
