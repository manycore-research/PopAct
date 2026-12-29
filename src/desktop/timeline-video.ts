import { galleryVideoMetadata } from './cloud-video-file';
import { planFrames } from '../runtime/video-frame-plan';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHistogram, type RecordableHistogram } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { pipeline } from 'node:stream/promises';
import type { FrameRegion } from '../shared/frame-render';
import type { StudioProject } from '../shared/project';
import { defaultVideoFormat, defaultVideoResolution, videoExportConflictMessage, videoFrameSize } from '../shared/video-export';
import type { ActiveVideoExport, VideoExports, VideoExportRequest, VideoExportStatus, VideoFrameRequest, VideoTimingSummary, VideoFormat, VideoResolution } from '../shared/video-export';
import { EncoderExit, encoderFailure, videoEncoder } from './video-encoder';
import { VideoExportDiagnostics, videoFailureReason, type VideoDiagnostic } from './video-export-diagnostics';
import type { VideoGallery } from './video-gallery';
import { availableVideoPath, videoFilename } from './video-filename';
import { StudioError } from '../runtime/workspace';
import type { CapturedViewportFrame } from './viewport-export';

type CapturePlan = ReturnType<typeof planFrames> & { size?: VideoFrameRequest['size'] };
type FrameTiming = NonNullable<CapturedViewportFrame['timing']>;
type Capture = (id: string, revision: number, frame: VideoFrameRequest) =>
  Promise<Pick<CapturedViewportFrame, 'width' | 'height' | 'timing'> & ({ png: Buffer } | { bitmap: Buffer })>;

export type SnapshotCapture = { capture: Capture; captureBitmap?: Capture; close(): void };
type VideoSnapshot = { scene: StudioProject; open(signal: AbortSignal): Promise<SnapshotCapture> };

class CaptureFailure extends Error {
  constructor(readonly frame: number, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

type StopReason = 'app_quit' | 'renderer_reload' | `renderer_${Electron.RenderProcessGoneDetails['reason']}`;

class ExportTiming {
  private readonly started = performance.now();
  private readonly histograms = new Map<keyof FrameTiming | 'captureMs', RecordableHistogram>();
  private frames = 0;
  private pngBytes = 0;
  private bitmapBytes = 0;
  encoderPipelineMs = 0;
  encoderTailMs?: number;

  record(captureMs: number | undefined, bytes: number, bitmap: boolean, timing?: FrameTiming) {
    const sample = { ...timing, captureMs };
    for (const key of ['sampleMs', 'renderMs', 'readbackMs', 'resizeMs', 'pngSubmitMs', 'pngReadyMs', 'bitmapReadyMs', 'restoreMs',
      'syncMs', 'captureMs', 'unpackMs'] as const) {
      const value = sample[key];
      if (value === undefined) continue;
      let histogram = this.histograms.get(key);
      if (!histogram) {
        histogram = createHistogram({ figures: 3 });
        this.histograms.set(key, histogram);
      }
      // Positive microsecond buckets also represent a zero-duration measurement.
      histogram.record(1 + Math.round(value * 1000));
    }
    this.frames++;
    if (bitmap) this.bitmapBytes += bytes;
    else this.pngBytes += bytes;
  }

  summary(): VideoTimingSummary {
    const totalMs = performance.now() - this.started;
    const perFrame: VideoTimingSummary['perFrame'] = {};
    for (const [key, histogram] of this.histograms) {
      perFrame[key] = { p50: (histogram.percentile(50) - 1) / 1000, p95: (histogram.percentile(95) - 1) / 1000 };
    }
    return { totalMs, frames: this.frames, pngBytes: this.pngBytes, ...(this.bitmapBytes && { bitmapBytes: this.bitmapBytes }), perFrame,
      encoderPipelineMs: this.encoderPipelineMs, encoderTailMs: this.encoderTailMs };
  }
}

async function encodeVideo(file: string, format: VideoFormat, fps: number, resolution: VideoResolution, frames: AsyncIterable<Buffer>, signal: AbortSignal, timing: ExportTiming, rawSize?: VideoFrameRequest['size']) {
  const ffmpeg = videoEncoder(resolution);
  signal.throwIfAborted();
  const started = performance.now();
  const input = rawSize
    ? ['-f', 'rawvideo', '-pixel_format', 'bgra', '-video_size', rawSize.width + 'x' + rawSize.height]
    : ['-f', 'image2pipe', '-vcodec', 'png'];
  const child = spawn(ffmpeg.path, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', ...input, '-framerate', String(fps),
    '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-i', 'pipe:0',
    '-an', ...ffmpeg.args, '-movflags', '+faststart+write_colr', '-f', format, file
  ], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-2048); });
  const exit = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(encoderFailure(diagnostic, process.platform, code, signal));
    });
  });
  const stop = () => { child.kill('SIGKILL'); };
  signal.addEventListener('abort', stop, { once: true });
  const feed = pipeline(Readable.from(frames, { objectMode: false }), child.stdin, { signal })
    .then(() => performance.now());
  try {
    const [, fedAt] = await Promise.all([exit, feed]);
    timing.encoderTailMs = performance.now() - fedAt;
  } catch (error) {
    // An early encoder exit may close stdin before its diagnostic reaches stderr.
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'EPIPE' || code === 'ERR_STREAM_PREMATURE_CLOSE') await exit;
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    await Promise.allSettled([exit, feed]);
    timing.encoderPipelineMs = performance.now() - started;
  }
}

export class VideoExportConflict extends StudioError {
  constructor(readonly activeExport: ActiveVideoExport) {
    super('export_conflict', videoExportConflictMessage);
  }
}

export class TimelineVideoExporter implements VideoExports {
  private jobs = new Map<string, VideoExportStatus>();
  private active?: { snapshot: boolean; projectName: string; job: VideoExportStatus; abort: AbortController; done: Promise<void> };

  constructor(private output: string | VideoGallery, private scene: () => Promise<StudioProject | null>, private capture: Capture,
    private changed: (job: VideoExportStatus) => void, private diagnostics?: VideoExportDiagnostics,
    private region: () => FrameRegion = () => 'global') {}

  get isExporting() {
    return this.active !== undefined;
  }

  get activeExport(): ActiveVideoExport | undefined {
    if (!this.active) return;
    const { job: { id, projectId, renderId }, projectName } = this.active;
    return { id, projectId, renderId, projectName };
  }

  assertIdle() {
    const activeExport = this.activeExport;
    if (activeExport) throw new VideoExportConflict(activeExport);
  }

  startSnapshot(request: VideoExportRequest, snapshot: VideoSnapshot, verification = true) {
    return this.startExport(request, undefined, snapshot, verification);
  }

  start(request: VideoExportRequest, destination?: string) {
    return this.startExport(request, destination);
  }

  private async startExport(request: VideoExportRequest, destination?: string, snapshot?: VideoSnapshot, verification = false) {
    const { projectId, revision, fps, format = defaultVideoFormat(process.platform), resolution = defaultVideoResolution } = request;
    const id = randomUUID();
    const createdAt = Date.now();
    this.diagnostics?.record({ jobId: id, stage: 'prepare', event: 'started', fps, format, resolution });
    let file: string;
    let plan: CapturePlan;
    let projectName: string;
    const region = this.region();
    try {
      const directory = typeof this.output === 'string' ? this.output : await this.output.directory();
      const scene = snapshot?.scene ?? await this.scene();
      plan = planFrames(scene, request);
      if (region === 'cn') plan.aspect ??= 16 / 9;
      if (region === 'cn') plan.size = videoFrameSize({ resolution, aspect: plan.aspect }, 1, 1, region);
      this.assertIdle();
      projectName = scene?.name ?? 'Project';
      file = destination ?? join(directory, videoFilename(projectName, createdAt, format));
    } catch (error) {
      this.diagnostics?.record({ jobId: id, stage: 'prepare', event: 'failed', elapsedMs: Date.now() - createdAt,
        reason: videoFailureReason(error, 'preparation_failed') });
      throw error;
    }
    const job: VideoExportStatus & { createdAt: number; verification?: true } = { id, createdAt, projectId, revision, fps, format, resolution,
      ...(verification ? { verification: true } : {}), frames: 0, total: plan.total, state: 'rendering' };
    if (this.jobs.size >= 32) this.jobs.delete(this.jobs.keys().next().value!);
    this.jobs.set(id, job);
    const abort = new AbortController();
    this.active = { job, abort, projectName, snapshot: !!snapshot,
      done: this.run(job, file, plan, abort.signal, destination === undefined, snapshot) };
    return { ...job };
  }

  status(id: string) {
    const job = this.jobs.get(id);
    if (!job) throw new StudioError('unknown_export', 'Unknown video export.');
    return { ...job };
  }

  cancel(id: string) {
    if (this.active?.job.id === id) this.active.abort.abort({ reason: 'user_cancelled' });
    return this.status(id);
  }

  sceneChanged(scene: StudioProject | null) {
    if (this.active?.snapshot) return;
    const job = this.active?.job;
    if (job && (job.projectId !== scene?.projectId || job.revision !== scene.revision)) this.active?.abort.abort({ reason: 'scene_changed' });
  }

  async stop(reason: StopReason = 'app_quit', exitCode?: number) {
    if (this.active?.snapshot && reason !== 'app_quit') return;
    this.active?.abort.abort({ reason, exitCode });
    await this.active?.done;
  }

  private async *frames(job: VideoExportStatus, plan: CapturePlan, signal: AbortSignal, timing: ExportTiming, readFrame: Capture, bitmap: boolean) {
    this.diagnostics?.record({ jobId: job.id, stage: 'capture', event: 'started', total: plan.total });
    let size = plan.size;
    let lastUpdate = 0;
    let nextIndex = 0;
    let captureFailed = false;
    type Sample = ReturnType<typeof plan.frameAt>['frame'];
    let previous: { sample: Sample; capture: ReturnType<Capture> } | undefined;
    const captureFrame = async (index: number) => {
      try {
        const { frame: sample } = plan.frameAt(index);
        if (previous && isDeepStrictEqual(sample, previous.sample)) {
          return { ok: true as const, frame: await previous.capture, captureMs: undefined };
        }
        const request = { ...sample, aspect: plan.aspect, resolution: job.resolution, size };
        const start = performance.now();
        const capture = readFrame(job.projectId, job.revision, request);
        if (plan.staticEnvironment) previous = { sample, capture };
        const frame = await capture;
        return { ok: true as const, frame, captureMs: performance.now() - start };
      } catch (error) {
        // A later capture can reject while an earlier one is still encoding.
        captureFailed = true;
        return { ok: false as const, error };
      }
    };
    const pending: ReturnType<typeof captureFrame>[] = [];
    try {
      for (let index = 0; index < plan.total; index++) {
        signal.throwIfAborted();
        // Only the first capture can establish the dimensions of the shooting viewport.
        const capacity = size && !plan.serial ? 2 : 1;
        while (!captureFailed && pending.length < capacity && nextIndex < plan.total) {
          pending.push(captureFrame(nextIndex++));
        }
        if (index === 0) this.changed({ ...job });
        const result = await pending.shift()!;
        signal.throwIfAborted();
        if (!result.ok) throw new CaptureFailure(index + 1, result.error);
        const { frame, captureMs } = result;
        if (!size) {
          if (Math.min(frame.width, frame.height) !== job.resolution || frame.width % 2 || frame.height % 2)
            throw new CaptureFailure(index + 1, new Error('Captured frame does not match the requested video resolution.'));
          size = { width: frame.width, height: frame.height };
        }
        if (frame.width !== size.width || frame.height !== size.height) throw new CaptureFailure(index + 1, new Error('Viewport dimensions changed during capture.'));
        const bytes = 'bitmap' in frame ? frame.bitmap : frame.png;
        if (bitmap !== ('bitmap' in frame) || (bitmap && bytes.length !== size.width * size.height * 4))
          throw new CaptureFailure(index + 1, new Error('Unexpected video frame format.'));
        timing.record(captureMs, bytes.length, bitmap, captureMs === undefined ? undefined : frame.timing);
        yield bytes;
        job.frames = index + 1;
        if (Date.now() - lastUpdate >= 150) {
          this.changed({ ...job });
          lastUpdate = Date.now();
        }
      }
      this.diagnostics?.record({ jobId: job.id, stage: 'capture', event: 'finished', frames: job.frames });
    } finally {
      await Promise.all(pending);
    }
  }

  private async run(job: VideoExportStatus & { createdAt: number; verification?: true }, destination: string, plan: CapturePlan,
    signal: AbortSignal, avoidOverwrite: boolean, snapshot?: VideoSnapshot) {
    let viewport: SnapshotCapture | undefined;
    const timing = new ExportTiming();
    let staging: string | undefined;
    let stage: VideoDiagnostic['stage'] = 'prepare';
    let result: Pick<VideoExportStatus, 'state' | 'path' | 'error'> = { state: 'failed' };
    try {
      await mkdir(dirname(destination), { recursive: true });
      staging = await mkdtemp(join(dirname(destination), '.studio-video-'));
      const temporary = join(staging, 'video.' + job.format);
      viewport = await snapshot?.open(signal);
      stage = 'encode';
      this.diagnostics?.record({ jobId: job.id, stage, event: 'started', total: job.total });
      const bitmapCapture = viewport?.captureBitmap;
      if (bitmapCapture) plan.size ??= videoFrameSize({ resolution: job.resolution, aspect: plan.aspect }, 1, 1);
      const frames = this.frames(job, plan, signal, timing, bitmapCapture ?? viewport?.capture ?? this.capture, !!bitmapCapture);
      try {
        await encodeVideo(temporary, job.format, job.fps, job.resolution, frames, signal, timing, bitmapCapture ? plan.size : undefined);
      } finally {
        // A destroyed stdin can settle before the pending IPC captures finish.
        await frames.return();
      }
      signal.throwIfAborted();
      this.diagnostics?.record({ jobId: job.id, stage, event: 'finished', elapsedMs: Math.round(timing.encoderPipelineMs) });
      if (plan.serial) await galleryVideoMetadata(temporary, plan.total);
      signal.throwIfAborted();
      stage = 'publish';
      this.diagnostics?.record({ jobId: job.id, stage, event: 'started' });
      if (typeof this.output === 'string') {
        if (avoidOverwrite) destination = availableVideoPath(destination);
        await rename(temporary, destination);
      } else {
        destination = await this.output.publish(job, temporary, destination, signal, avoidOverwrite);
      }
      result = { state: 'completed', path: destination };
      this.diagnostics?.record({ jobId: job.id, stage, event: 'finished', frames: job.frames, elapsedMs: Date.now() - job.createdAt });
    } catch (error) {
      const state = signal.aborted ? 'cancelled' : 'failed';
      result = { state, ...(state === 'failed' && { error: error instanceof Error ? error.message : String(error) }) };
      const capture = error instanceof CaptureFailure ? error : undefined;
      const failureStage = capture ? 'capture' : stage;
      const details = signal.aborted ? signal.reason : error instanceof EncoderExit
        ? { reason: error.reason, exitCode: error.exitCode, signal: error.signal }
        : { reason: videoFailureReason(capture?.cause ?? error, failureStage + '_failed') };
      this.diagnostics?.record({ jobId: job.id, stage: failureStage, event: state,
        frames: job.frames, frame: capture?.frame, elapsedMs: Date.now() - job.createdAt,
        ...details });
    } finally {
      viewport?.close();
      try {
        if (staging) await rm(staging, { recursive: true, force: true });
      } catch (error) {
        this.diagnostics?.record({ jobId: job.id, stage: 'cleanup', event: 'failed',
          reason: videoFailureReason(error, 'cleanup_failed') });
      }
      Object.assign(job, result, { timing: timing.summary() });
      this.active = undefined;
      this.changed({ ...job });
    }
  }
}
