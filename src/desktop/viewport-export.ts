import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ViewportCapture } from '../shared/project';

import type { VideoFrameRequest, VideoRenderTiming } from '../shared/video-export';

export interface CapturedViewportFrame {
  png: Buffer;
  width: number;
  height: number;
  renderedAt: number;
  particleLayer?: Buffer;
  timing?: Partial<VideoRenderTiming> & { unpackMs?: number };
}

export class ViewportExporter {
  private pending = new Map<string, (result?: ViewportCapture, failure?: string) => void>();
  constructor(private directory: string, private request: (id: string, projectId: string, revision: number, shot?: VideoFrameRequest) => void) {}

  complete(id: string, result?: ViewportCapture, failure?: string) { this.pending.get(id)?.(result, failure); }

  failPending(failure: string) {
    for (const id of [...this.pending.keys()]) this.complete(id, undefined, failure);
  }

  async capture(projectId: string, revision: number, shot?: VideoFrameRequest): Promise<CapturedViewportFrame> {
    const id = randomUUID();
    const frame = await new Promise<ViewportCapture>((resolve, reject) => {
      this.pending.set(id, (result, failure) => {
        this.pending.delete(id);
        if (!result) reject(new Error(failure || 'Viewport has not rendered the requested revision.'));
        else resolve(result);
      });
      try {
        this.request(id, projectId, revision, shot);
      } catch (error) {
        this.complete(id, undefined, error instanceof Error ? error.message : 'Viewport has not rendered the requested revision.');
      }
    });
    const unpackStart = performance.now();
    if (shot && !(frame.png instanceof ArrayBuffer)) throw new Error('Expected a binary PNG video frame.');
    const png = typeof frame.png === 'string'
      ? Buffer.from(frame.png.replace(/^data:image\/png;base64,/, ''), 'base64')
      : Buffer.from(frame.png);
    if (png.length < 24 || png.subarray(0,8).toString('hex') !== '89504e470d0a1a0a')
      throw new Error('Invalid viewport PNG.');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    const timing = 'timing' in frame ? { ...frame.timing, unpackMs: performance.now() - unpackStart } : undefined;
    const particleLayer = 'particleLayer' in frame && frame.particleLayer instanceof ArrayBuffer ? Buffer.from(frame.particleLayer) : undefined;
    return { png, particleLayer, renderedAt: frame.renderedAt, width, height, timing };
  }

  async export(projectId: string, revision: number) {
    return this.save(projectId, revision, await this.capture(projectId, revision));
  }

  async save(projectId: string, revision: number, frame: CapturedViewportFrame) {
    const { png, renderedAt, width, height } = frame;
    const id = randomUUID();
    await mkdir(this.directory,{recursive:true});
    const path = join(this.directory, projectId + '-r' + revision + '-' + id + '.png');
    await writeFile(path,png,{flag:'wx'});
    return {projectId, revision, path, renderedAt, width, height};
  }
}
