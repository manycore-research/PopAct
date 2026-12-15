import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import type { FrameInput, GalleryItem } from '../shared/frame-render';
import type { LuxRealRegion } from '../shared/session';
import type { StudioProject } from '../shared/project';
import { cameraView, sampledOptics } from '../runtime/edit';
import { GenerationJournal } from './generation-journal';

const size = z.number().int().positive().max(4500);
const outputSide = z.number().int().positive().max(8192);
const vector = z.tuple([z.number(), z.number(), z.number()]);
export const frameInput = z.object({ projectId: z.string().min(1), revision: z.number().int().nonnegative(),
  cameraId: z.string().min(1), cameraName: z.string(), sampleTime: z.number().nonnegative(),
  width: size, height: size, objects: z.array(z.object({
    id: z.string(), part: z.string().optional(), position: vector, rotation: vector
  })).optional(), view: cameraView.safeExtend({ depthOfField: sampledOptics.optional() }) });
const jobSchema = z.object({
  renderId: z.uuid().optional(),
  particleLayerId: z.uuid().optional(),
  fingerprint: z.string().optional(), id: z.string().uuid(), projectId: z.string(), account: z.string(), cameraName: z.string(), sampleTime: z.number(),
  width: outputSide, height: outputSide, createdAt: z.number(), completedAt: z.number(), operationId: z.string().optional(),
  failedModelName: z.string().optional(), vasTaskId: z.uuid().optional(),
  reasonCode: z.string().optional(),
  failureStage: z.enum(['preparing', 'uploading', 'importing', 'submitting', 'rendering', 'saving']).optional(),
  downloadRetries: z.number().int().nonnegative().optional(),
  throttledPolls: z.number().optional(), retryable: z.boolean().optional(), failedAt: z.number().optional(), traceId: z.string().optional(), serverRequestId: z.string().optional(),
  state: z.enum(['preparing','uploading','importing','submitting','rendering','saving','ready','failed','unknown','savePending','pollPaused']),
  format: z.enum(['png','jpeg','webp']).optional(), message: z.string().optional()
});
type Job = z.infer<typeof jobSchema>;
export type FrameSnapshot = { frame: FrameInput };
const maxImageBytes = 100 * 1024 * 1024;
export class FrameRenders {
  private readonly journal: GenerationJournal<Job[]>;
  private account?: string;

  constructor(private readonly dir: string, private readonly changed: () => void,
    private readonly snapshots = new Map<string, FrameSnapshot>(),
    private readonly region: LuxRealRegion = 'global') {
    this.journal = new GenerationJournal(join(dir, 'jobs.json'), value => jobSchema.array().parse(value), () => []);
  }

  setAccount(account?: string) { this.account = account; }

  freeze(input: FrameInput, scene: StudioProject) {
    const frame = frameInput.parse(input);
    if (frame.projectId !== scene.projectId || frame.revision !== scene.revision) throw new Error('FRAME_CHANGED');
    const id = randomUUID();
    this.snapshots.set(id, { frame });
    return id;
  }
  release(id: string) { this.snapshots.delete(id); }

  async storeScreenshot(token: string, png: ArrayBuffer) {
    const snapshot = this.snapshots.get(token);
    if (!snapshot || !(png instanceof ArrayBuffer) || png.byteLength > maxImageBytes) throw new Error('INVALID_SCREENSHOT');
    await this.saveScreenshot(snapshot.frame, Buffer.from(png));
    this.release(token);
    this.changed();
  }

  private async saveScreenshot(frame: FrameInput, bytes: Buffer) {
    if (bytes.byteLength > maxImageBytes) throw new Error('INVALID_SCREENSHOT');
    const image = sharp(bytes, { limitInputPixels: 4500 * 4500 });
    const metadata = await image.metadata();
    if (metadata.format !== 'png' || metadata.width !== frame.width || metadata.height !== frame.height)
      throw new Error('INVALID_SCREENSHOT');
    const thumbnail = await image.resize(320, 220, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
    const id = randomUUID();
    const path = join(this.dir, id + '.image');
    const thumb = join(this.dir, id + '.thumb');
    const completedAt = Date.now();
    await mkdir(this.dir, { recursive: true });
    let inserted = false;
    try {
      await this.writeImage(path, bytes);
      await this.writeImage(thumb, thumbnail);
      inserted = await this.journal.update(jobs => {
        jobs.push({ id, projectId: frame.projectId, account: '',
          cameraName: frame.cameraName, sampleTime: frame.sampleTime, width: frame.width, height: frame.height,
          createdAt: completedAt, completedAt, state: 'ready', format: 'png' });
        return true;
      });
      return inserted;
    } finally {
      if (!inserted) await Promise.all([rm(path, { force: true }), rm(thumb, { force: true })]);
    }
  }

  private async owned(id: string) {
    const job = (await this.journal.read()).find(j => j.id === id && (!j.account || j.account === this.account));
    if (!job) throw new Error('FRAME_NOT_FOUND');
    return job;
  }
  async list(projectId: string): Promise<GalleryItem[]> {
    const jobs = (await this.journal.read()).filter(j => j.projectId === projectId && (!j.account || j.account === this.account));
    return jobs.sort((a,b) => (b.completedAt || b.createdAt) - (a.completedAt || a.createdAt)).map(job => {
      const { account, format, fingerprint, retryable, throttledPolls, downloadRetries, particleLayerId, ...fields } = job;
      const item: GalleryItem = { ...fields, region: this.region, source: account && !fields.renderId ? 'cloud' : 'local' };
      if (item.state === 'failed') return { ...item, retryable };
      return item;
    });
  }
  async remove(projectId: string, id: string) {
    const job = await this.owned(id);
    if (job.projectId !== projectId || !['ready', 'failed'].includes(job.state)) throw new Error('FRAME_UNAVAILABLE');
    await rm(join(this.dir, job.id + '.image'), { force: true });
    await rm(join(this.dir, job.id + '.thumb'), { force: true });
    if (job.particleLayerId) await rm(join(this.dir, job.particleLayerId + '.particles.png'), { force: true });
    await this.journal.update(jobs => {
      const index = jobs.findIndex(entry => entry.id === job.id && entry.account === job.account);
      if (index >= 0) jobs.splice(index, 1);
    });
    this.changed();
  }

  private async writeImage(path: string, data: Buffer) {
    const temp = path + '.tmp';
    try { await writeFile(temp, data, { mode: 0o600 }); await rename(temp, path); }
    finally { await rm(temp, { force: true }); }
  }
  async importGeneratedImage(account: string, projectId: string, id: string, path: string) {
    if (this.account !== account) throw new Error('SIGN_IN_REQUIRED');
    const previous = (await this.journal.read()).find(job => job.id === id);
    if (previous) {
      if (previous.account !== account || previous.projectId !== projectId) throw new Error('REQUEST_CONFLICT');
      return;
    }
    const image = sharp(path);
    const { width, height, format } = await image.metadata();
    if (!outputSide.safeParse(width).success || !outputSide.safeParse(height).success ||
      (format !== 'png' && format !== 'webp' && format !== 'jpeg')) throw new Error('INVALID_IMAGE');
    await mkdir(this.dir, { recursive: true });
    await this.writeImage(join(this.dir, id + '.thumb'), await image.resize(320, 220, { fit: 'inside' }).webp().toBuffer());
    await this.writeImage(join(this.dir, id + '.image'), await readFile(path));
    const now = Date.now();
    if (this.account !== account) throw new Error('SIGN_IN_REQUIRED');
    await this.journal.update(jobs => jobs.push({ id, projectId, account, cameraName: 'LuxReal', sampleTime: 0,
      width: width!, height: height!, createdAt: now, completedAt: now, state: 'ready', format }));
    this.changed();
  }

  async image(id: string, thumbnail: boolean, projectId?: string) {
    const job = await this.owned(id);
    if ((projectId !== undefined && job.projectId !== projectId) || job.state !== 'ready' || !job.format) throw new Error('FRAME_NOT_READY');
    const bytes = await readFile(join(this.dir, job.id + (thumbnail ? '.thumb' : '.image')));
    if (job.account && job.account !== this.account) throw new Error('SIGN_IN_REQUIRED');
    return { bytes, format: thumbnail ? 'webp' : job.format, name: job.cameraName };
  }
}
