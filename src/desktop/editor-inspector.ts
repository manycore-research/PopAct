import { randomUUID } from 'node:crypto';
import type { EditorSnapshot } from '../shared/project';
import { StudioError } from '../runtime/workspace-edit';

export class EditorInspector {
  private pending = new Map<string, (state?: EditorSnapshot) => void>();

  constructor(private readonly send: (id: string) => void) {}

  read(projectId: string, revision: number) {
    const id = randomUUID();
    return new Promise<EditorSnapshot>((resolve, reject) => {
      const timer = setTimeout(() => this.complete(id), 3000);
      this.pending.set(id, state => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (!state) reject(new StudioError('unavailable', 'The project editor is unavailable.'));
        else if (state.projectId !== projectId || state.revision !== revision)
          reject(new StudioError('revision_conflict', 'The displayed project changed.'));
        else resolve(state);
      });
      try { this.send(id); } catch { this.complete(id); }
    });
  }

  complete(id: string, state?: EditorSnapshot) { this.pending.get(id)?.(state); }
}
