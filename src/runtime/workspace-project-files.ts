import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import type { StudioProject } from '../shared/project';
import { loadProject } from './project';
import { saveProject } from './project-library';
import { ProjectEncoder } from './scene-file';

export class WorkspaceProjectFiles {
  private readonly encoder = new ProjectEncoder();
  private readonly legacyFiles = new Set<string>();

  async read(path: string) {
    let legacy = false;
    const project = await loadProject(path, () => { legacy = true; });
    if (legacy) this.legacyFiles.add(path);
    else this.legacyFiles.delete(path);
    return project;
  }

  async save(path: string, scene: StudioProject, modifiedTime?: Date) {
    if (this.legacyFiles.has(path)) {
      // Keep the original outside the project scan. Never replace an older backup.
      try {
        await copyFile(path, path + '.v1.bak', constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await copyFile(path, path + '.' + randomUUID() + '.v1.bak', constants.COPYFILE_EXCL);
      }
    }
    const saved = await saveProject(path, scene, modifiedTime, this.encoder);
    this.legacyFiles.delete(path);
    return saved;
  }

  forget(path: string) {
    this.legacyFiles.delete(path);
  }
}
