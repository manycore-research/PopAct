import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ViewportSnapshot } from '../shared/project';

const prefix = 'data:image/webp;base64,';
const cameraView = z.object({
  target: z.tuple([z.number(), z.number(), z.number()]),
  distance: z.number().positive(), yaw: z.number(), pitch: z.number().min(-90).max(90),
  fov: z.number().positive().lt(180).optional(),
  near: z.number().positive().optional(),
  far: z.number().positive().optional()
});

export class ProjectCoverStore {
  constructor(private readonly directory: string) {}

  private basename(projectId: string) {
    return join(this.directory, createHash('sha256').update(projectId).digest('hex'));
  }

  private async readRecord<T>(file: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async readCamera(projectId: string) {
    const result = cameraView.safeParse((await this.readRecord<ViewportSnapshot>(this.basename(projectId) + '.json'))?.camera);
    return result.success ? result.data : null;
  }

  async remove(projectId: string) {
    const base = this.basename(projectId);
    await Promise.all(['.json', '.webp', '.preview'].map(ext => rm(base + ext, { force: true })));
  }

  async read(projectId: string) {
    const base = this.basename(projectId);
    const snapshot = await this.readRecord<ViewportSnapshot>(base + '.json');
    if (typeof snapshot?.image === 'string' && snapshot.image.startsWith(prefix)) return snapshot.image;
    try {
      // Earlier versions stored only the WebP frame.
      return prefix + await readFile(base + '.webp', 'base64');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  private validateImage(image: string) {
    if (typeof image !== 'string' || image.length > 2_000_000 || !image.startsWith(prefix))
      throw new Error('Invalid cover image.');
    const bytes = Buffer.from(image.slice(prefix.length), 'base64');
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
      throw new Error('Invalid WebP cover.');
  }

  async save(projectId: string, { image, camera }: ViewportSnapshot) {
    this.validateImage(image);
    const base = this.basename(projectId);
    await this.writeRecord(base + '.json', { image, camera: cameraView.nullable().parse(camera) });
    // Remove older layouts only after the new image and camera are committed together.
    await Promise.all(['.webp', '.preview'].map(ext => rm(base + ext, { force: true })));
  }

  private async writeRecord(file: string, record: object) {
    await mkdir(this.directory, { recursive: true });
    const temp = file + '.' + randomUUID();
    try {
      await writeFile(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  }
}
