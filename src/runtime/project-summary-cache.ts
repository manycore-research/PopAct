import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ProjectSummary } from '../shared/project';
import { webRenderer, webRendererList } from '../shared/web-scene';
import { writeAtomicText } from './project-library';
import { scanProjects } from './scan-projects';

const summarySchema = z.object({
  projectId: z.string().regex(/^[a-zA-Z0-9_-]+$/), name: z.string(), revision: z.int().nonnegative(),
  objectCount: z.int().nonnegative(), updatedAt: z.int(),
  webRenderer: webRenderer.optional(), webRenderers: webRendererList.optional()
});

function fingerprint(file: Stats) {
  return [file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs].join('/');
}

// This directory contains only summaries of validated projects. Bump the version
// when changing validation or summary semantics. Projects are authoritative.
export class ProjectSummaryCache {
  private directory: string;
  constructor(library: string) {
    this.directory = join(library, '.project-summaries-v3');
  }

  private entry(path: string) {
    return join(this.directory, createHash('sha256').update(path).digest('hex'));
  }

  private async get(path: string, file: Stats): Promise<ProjectSummary | undefined> {
    try {
      const record = JSON.parse(await readFile(this.entry(path), 'utf8'));
      if (record.fingerprint === fingerprint(file)) {
        const result = summarySchema.safeParse(record.summary);
        if (result.success && result.data.updatedAt === Math.trunc(file.mtimeMs)) return result.data;
      }
    } catch { /* Missing, unreadable and damaged cache entries are rebuilt on discovery. */ }
  }

  async discover(paths: string[]) {
    const results = new Map<string, ProjectSummary | Error>();
    const missing = new Map<string, Stats>();
    for (const path of paths) {
      try {
        const file = await stat(path);
        const summary = await this.get(path, file);
        if (summary) results.set(path, summary);
        else missing.set(path, file);
      } catch (error) {
        results.set(path, error instanceof Error ? error : new Error(String(error)));
      }
    }
    const scanned = await scanProjects(Array.from(missing, ([path, file]) => ({
      path, size: file.size, updatedAt: Math.trunc(file.mtimeMs)
    })));
    for (const item of scanned) {
      if ('error' in item) results.set(item.path, new Error(item.error));
      else {
        await this.put(item.path, missing.get(item.path)!, item.summary);
        results.set(item.path, item.summary);
      }
    }
    return results;
  }

  async put(path: string, file: Stats, summary: ProjectSummary) {
    try {
      await mkdir(this.directory, { recursive: true });
      await writeAtomicText(this.entry(path), JSON.stringify({ fingerprint: fingerprint(file), summary }));
    } catch { /* The cache is optional, even for a successful project save. */ }
  }

  async remove(path: string) {
    await rm(this.entry(path), { force: true }).catch(() => {});
  }
}
