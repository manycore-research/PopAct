import { constants } from 'node:fs';
import { access, lstat, rename, rm } from 'node:fs/promises';
import { z } from 'zod';
import { videoFormats, type GalleryVideo, type VideoExportStatus } from '../shared/video-export';
import { GenerationJournal } from './generation-journal';
import { availableVideoPath } from './video-filename';

const ownerSchema = z.object({ siteKey: z.string(), account: z.string() });
export type VideoOwner = z.infer<typeof ownerSchema>;
export interface VideoComparisonSource { renderId: string; createdAt: number; owner: VideoOwner }

function visible(owner?: VideoOwner, current?: VideoOwner) {
  return !owner || (owner.siteKey === current?.siteKey && owner.account === current.account);
}

const catalog = z.object({
  directory: z.string().optional(),
  pendingCloudPaths: z.record(z.uuid(), z.string()).optional(),
  videos: z.array(z.object({
    renderId: z.uuid().optional(),
    verification: z.literal(true).optional(),
    owner: ownerSchema.optional(), id: z.uuid(), projectId: z.string(), path: z.string(), createdAt: z.number().optional(), completedAt: z.number(),
    durationMs: z.number().optional(), resolution: z.number().int().positive().optional(), format: z.enum(videoFormats), fps: z.number().optional()
  }))
});

type Catalog = z.infer<typeof catalog>;

function nextPath(state: Catalog, preferred: string) {
  return availableVideoPath(preferred, [...state.videos.map(item => item.path), ...Object.values(state.pendingCloudPaths ?? {})]);
}

export class VideoGallery {
  private readonly journal: GenerationJournal<Catalog>;

  constructor(filename: string, private readonly defaultDirectory: string) {
    this.journal = new GenerationJournal<Catalog>(filename, value => catalog.parse(value), () => ({ videos: [] }));
  }

  async directory() {
    return (await this.journal.read()).directory ?? this.defaultDirectory;
  }

  async setDirectory(directory: string) {
    await access(directory, constants.W_OK);
    await this.journal.update(state => { state.directory = directory; });
    return directory;
  }

  async publish(job: VideoExportStatus & { verification?: true }, temporary: string, preferred: string, signal: AbortSignal, avoidOverwrite = false,
    comparison?: VideoComparisonSource) {
    const { id, projectId, fps, resolution, format } = job;
    const path = await this.journal.update(state => {
      const path = avoidOverwrite ? nextPath(state, preferred) : preferred;
      state.videos.push({ id, projectId, fps, resolution, format, path, createdAt: job.createdAt, ...comparison,
        ...(job.verification ? { verification: true } : {}),
        completedAt: Date.now(), durationMs: Math.round(job.total * 1000 / fps) });
      return path;
    });
    try {
      signal.throwIfAborted();
      await rename(temporary, path);
      return path;
    } catch (error) {
      await this.journal.update(state => { state.videos = state.videos.filter(item => item.id !== id); });
      throw error;
    }
  }

  async reserveCloudPath(id: string, preferred: string) {
    return this.journal.update(state => {
      const published = state.videos.find(item => item.id === id);
      if (published) return published.path;
      state.pendingCloudPaths ??= {};
      return state.pendingCloudPaths[id] ??= nextPath(state, preferred);
    });
  }

  async addCloudVideo(video: Omit<GalleryVideo, 'source'>, path: string, owner: VideoOwner) {
    await this.journal.update(state => {
      const previous = state.videos.find(item => item.id === video.id);
      if (previous) {
        if (!previous.owner || !visible(previous.owner, owner) || previous.projectId !== video.projectId || previous.path !== path)
          throw new Error('Conflicting gallery video');
        return;
      }
      state.videos.push({ ...video, path, owner });
      if (state.pendingCloudPaths) delete state.pendingCloudPaths[video.id];
    });
  }

  async list(projectId: string, owner?: VideoOwner): Promise<GalleryVideo[]> {
    const records = (await this.journal.read()).videos.filter(item => item.projectId === projectId && visible(item.owner, owner));
    // Only the final file makes an export visible, including after an interrupted rename.
    const videos = await Promise.all(records.map(async ({ path, owner, ...video }): Promise<GalleryVideo | undefined> => {
      if (!(await lstat(path).catch(() => undefined))?.isFile()) return undefined;
      return { ...video, source: owner && !video.renderId ? 'cloud' : 'local' };
    }));
    return videos.filter((video): video is GalleryVideo => !!video).sort((a, b) => b.completedAt - a.completedAt);
  }

  async remove(projectId: string, id: string, owner?: VideoOwner) {
    const record = (await this.journal.read()).videos.find(item => item.id === id && item.projectId === projectId && visible(item.owner, owner));
    if (!record) throw new Error('Video unavailable.');
    await rm(record.path, { force: true });
    await this.journal.update(state => { state.videos = state.videos.filter(item => item.id !== id); });
  }

  async file(id: string, projectId: string | undefined, owner?: VideoOwner) {
    const item = (await this.journal.read()).videos.find(video => video.id === id && video.projectId === projectId && visible(video.owner, owner));
    if (!item || !(await lstat(item.path)).isFile()) throw new Error('Video unavailable.');
    return item;
  }
}
