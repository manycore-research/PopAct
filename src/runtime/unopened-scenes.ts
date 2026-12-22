import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomicText } from './project-library';

export class UnopenedScenes {
  private ids = new Set<string>();
  private path: string;

  constructor(directory: string) {
    this.path = join(directory, '.unopened-scenes');
  }

  async load() {
    try {
      const data: unknown = JSON.parse(await readFile(this.path, 'utf8'));
      if (Array.isArray(data)) this.ids = new Set(data.filter(id => typeof id === 'string'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Could not read unopened scenes', error);
    }
  }

  has(id: string) { return this.ids.has(id); }

  async set(id: string, unopened: boolean) {
    if (this.ids.has(id) === unopened) return;
    if (unopened) this.ids.add(id);
    else this.ids.delete(id);
    try {
      await writeAtomicText(this.path, JSON.stringify([...this.ids]));
    } catch (error) {
      console.warn('Could not save unopened scenes', error);
    }
  }
}
