import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Workspace } from '../../runtime/workspace';
import type { BlenderExportReceipt, BlenderExportState, StudioProject } from '../../shared/project';

async function prepare(scene: StudioProject, directory: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(join(__dirname, 'worker.js'), { workerData: { scene, directory } });
  const stop = () => { void worker.terminate(); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', code => code === 0 ? resolve() : reject(new Error('Blender snapshot worker exited: ' + code)));
    });
  } finally { signal.removeEventListener('abort', stop); }
}

async function writeBlend(executable: string, directory: string, output: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn(executable, ['--background', '--factory-startup', '--disable-autoexec',
    '--python-exit-code', '1', '--python', join(__dirname, 'write_project.py'), '--', directory, output],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let diagnostic = '';
  const collect = (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-4096); };
  for (const source of [child.stdout, child.stderr]) source.setEncoding('utf8').on('data', collect);
  const stop = () => { child.kill('SIGKILL'); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error('Blender exited: ' + code + '\n' + diagnostic)));
    });
  } finally { signal.removeEventListener('abort', stop); }
}

export class BlenderExport {
  private active?: { projectId: string; jobId: string; abort: AbortController; done: Promise<string | null> };
  private receipts = new Map<string, BlenderExportReceipt>();

  constructor(private readonly changed: () => void = () => {}) {}

  state(projectId: string): BlenderExportState {
    const active = this.active;
    return { active: active && { projectId: active.projectId, jobId: active.jobId }, receipt: this.receipts.get(projectId) };
  }

  dismiss(projectId: string, jobId: string) {
    if (this.receipts.get(projectId)?.jobId !== jobId) return;
    this.receipts.delete(projectId);
    this.changed();
  }

  start(workspace: Workspace, projectId: string, revision: number,
    select: (signal: AbortSignal) => Promise<{ executable: string; destination: string } | undefined>) {
    if (this.active) throw new Error('A Blender export is already running');
    const abort = new AbortController();
    const jobId = randomUUID();
    this.receipts.delete(projectId);
    const done = Promise.resolve().then(async () => {
      if (abort.signal.aborted) return null;
      const options = await select(abort.signal);
      if (!options || abort.signal.aborted) return null;
      const path = await this.run(workspace, projectId, revision, options.executable, options.destination, abort.signal);
      if (path) this.receipts.set(projectId, { jobId, path });
      return path;
    }).catch(error => {
      if (abort.signal.aborted) return null;
      this.receipts.set(projectId, { jobId, failed: String(error).includes('BLENDER_VERSION_UNSUPPORTED') ? 'version' : 'blender' });
      throw error;
    }).finally(() => { this.active = undefined; this.changed(); });
    this.active = { projectId, jobId, abort, done };
    this.changed();
    return done;
  }

  async cancel(jobId?: string) {
    const active = this.active;
    if (!active || (jobId !== undefined && jobId !== active.jobId)) return;
    active.abort.abort();
    await active.done.catch(() => {});
  }

  private async run(workspace: Workspace, projectId: string, revision: number, executable: string,
    destination: string, signal: AbortSignal) {
    const directory = await mkdtemp(join(tmpdir(), 'popact-blender-'));
    const temporary = join(dirname(destination), '.studio-' + randomUUID() + '.blend');
    try {
      const scene = await workspace.snapshotForBlender(projectId, revision, join(directory, 'project.json'), signal);
      await prepare(scene, directory, signal);
      await writeBlend(executable, directory, temporary, signal);
      if (!(await stat(temporary)).size) throw new Error('Blender produced an empty file');
      signal.throwIfAborted();
      await rename(temporary, destination);
      return destination;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      await Promise.all([rm(directory, { recursive: true, force: true, maxRetries: 3 }), rm(temporary, { force: true })]);
    }
  }
}
