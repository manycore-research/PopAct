import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { ProjectSummary } from '../shared/project';
import { summarizeProject } from './project-summary';
import { loadProject } from './project';

export interface ProjectFile { path: string; updatedAt: number; size: number }
type Result = { path: string; summary: ProjectSummary } | { path: string; error: string };

async function scan(files: ProjectFile[]) {
  const results: Result[] = [];
  for (const file of files) {
    try {
      results.push({ path: file.path, summary: summarizeProject(await loadProject(file.path), file.updatedAt) });
    } catch (error) {
      results.push({ path: file.path, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}

function scanInWorker(files: ProjectFile[]) {
  return new Promise<Result[]>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'scan-projects.js'), { workerData: files });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Project scan ended without results (' + code + ')')));
  });
}

export async function scanProjects(files: ProjectFile[]) {
  // Spin up workers only when there is enough uncached JSON to amortize loading the schema.
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  const count = Math.min(3, availableParallelism(), files.length, Math.floor(bytes / (16 * 1024 ** 2)));
  if (count < 2) return scan(files);
  const batches = Array.from({ length: count }, () => ({ bytes: 0, files: [] as ProjectFile[] }));
  for (const file of [...files].sort((a, b) => b.size - a.size)) {
    const batch = batches.reduce((a, b) => a.bytes <= b.bytes ? a : b);
    batch.files.push(file);
    batch.bytes += file.size;
  }
  return (await Promise.all(batches.map(({ files }, i) =>
    i === 0 ? scan(files) : scanInWorker(files).catch(() => scan(files))))).flat();
}

if (!isMainThread && require.main === module) {
  void scan(workerData as ProjectFile[]).then(results => parentPort!.postMessage(results));
}
