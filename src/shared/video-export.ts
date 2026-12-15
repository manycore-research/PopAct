import type { LuxRealRegion } from './session';
import { timelineDuration, type Cinematography, type ShotRange } from './cinematography';
import { activeObjectTracks, objectTimelineEnd } from './object-animation';
import type { ShootingView } from './camera-focus';

export const videoFormats = ['mp4', 'mov'] as const;
export type VideoExportMode = 'local' | 'cloud';
export const videoExportConflictMessage = 'A video export is already running.';
export type VideoFormat = typeof videoFormats[number];
export function defaultVideoFormat(platform: string): VideoFormat {
  return platform === 'darwin' || platform.startsWith('Mac') ? 'mov' : 'mp4';
}

export const studioVideoFps = 30;
export const videoResolutions = [480, 720, 1080] as const;
export type VideoResolution = typeof videoResolutions[number];
const domesticVideoPixels: Record<VideoResolution, number> = { 480: 409920, 720: 921600, 1080: 2073600 };
export const defaultVideoResolution: VideoResolution = 1080;

export interface ExportRange { startMs: number; endMs: number }
export function outputTimeRange(sequence: Cinematography, visibleShots: ShotRange[], lightRange?: ExportRange): ExportRange {
  if (!sequence.cameras.some(c => !c.hidden)) return { startMs: 0, endMs: 0 };
  const objects = activeObjectTracks(sequence.objects);
  const shotEnd = Math.max(timelineDuration(visibleShots), lightRange?.endMs ?? 0);
  const first = Math.min(visibleShots[0]?.start ?? Infinity, lightRange?.startMs ?? Infinity);
  let start = first;
  for (const track of objects) {
    start = Math.min(start, track.keys[0]?.time ?? Infinity, track.segments?.[0]?.startMs ?? Infinity, track.clips?.[0]?.startMs ?? Infinity);
  }
  return { startMs: Number.isFinite(start) ? start : 0, endMs: Math.max(shotEnd, objectTimelineEnd(objects)) };
}

export type RangeHandle = 'start' | 'end' | 'move';

const frameMs = (index: number) => Math.round(index * 1000 / 30);
const frameIndex = (ms: number) => Math.round(ms * 30 / 1000);
export const minSelectionMs = 500;

export function frameBounds(start:number,end:number): ExportRange {
  const first=frameIndex(start), last=frameIndex(end);
  return {startMs:frameMs(first + Number(frameMs(first)<start)), endMs:frameMs(last - Number(frameMs(last)>end))};
}

export function dragExportRange(range: ExportRange, bounds: ExportRange, handle: RangeHandle, deltaMs: number): ExportRange {
  const limits=frameBounds(bounds.startMs,bounds.endMs);
  const min=frameIndex(limits.startMs), max=frameIndex(limits.endMs);
  const start=Math.max(min,frameIndex(range.startMs)), end=Math.min(max,frameIndex(range.endMs));
  const delta=frameIndex(deltaMs);
  if(max-min<15) return limits;
  if(handle==='start') return {startMs:frameMs(Math.max(min,Math.min(end-15,start+delta))),endMs:frameMs(end)};
  if(handle==='end') return {startMs:frameMs(start),endMs:frameMs(Math.min(max,Math.max(start+15,end+delta)))};
  const shift=Math.max(min-start,Math.min(max-end,delta));
  return {startMs:frameMs(start+shift),endMs:frameMs(end+shift)};
}

export function exportFrameCount(range: ExportRange, fps: number) {
  if (fps === 30 && [range.startMs,range.endMs].every(ms => frameMs(frameIndex(ms)) === ms))
    return frameIndex(range.endMs)-frameIndex(range.startMs);
  return Math.ceil((range.endMs - range.startMs) * fps / 1000);
}

export function exportFrameTime(range: ExportRange, fps: number, index: number) {
  if (fps===30 && frameMs(frameIndex(range.startMs))===range.startMs && frameMs(frameIndex(range.endMs))===range.endMs)
    return frameMs(frameIndex(range.startMs)+index);
  return range.startMs + index * 1000 / fps;
}

export function previewFrameTime(range: ExportRange, fps: number, cursor: number) {
  let index = Math.max(0, Math.floor((cursor - range.startMs) * fps / 1000));
  if (exportFrameTime(range,fps,index+1)<=cursor) index++;
  else if (index>0 && exportFrameTime(range,fps,index)>cursor) index--;
  return exportFrameTime(range, fps, Math.min(index, exportFrameCount(range, fps) - 1));
}

export interface VideoQuoteInput {
  width: number;
  height: number;
  fps: 24 | 30;
  frameCount: number;
}

export interface VideoQuote {
  quoteId: string;
  billableSeconds: number;
  estimatedCredits: number;
  sufficientBalance: boolean;
}

export interface VideoExportRequest {
  projectId: string;
  revision: number;
  fps: 24 | 30;
  format?: VideoFormat;
  showExterior?: boolean;
  resolution?: VideoResolution;
  startMs?: number;
  endMs?: number;
}

export interface VideoFrameRequest {
  includeParticleLayer?: boolean;
  sceneTimeMs?: number;
  showExterior?: boolean;
  objects?:import('./object-animation').ObjectFrame[];
  view: ShootingView;
  aspect?: number;
  shotAspect?: number;
  resolution: VideoResolution;
  size?: { width: number; height: number };
}

// The first shooting frame establishes the aspect ratio. Subsequent frames use its
// exact raster dimensions even when the editor window or split view changes.
export function videoFrameSize(frame: Pick<VideoFrameRequest, 'resolution' | 'aspect' | 'size'>, width: number, height: number, region: LuxRealRegion = 'global') {
  if (frame.size) return frame.size;
  if (width <= 0 || height <= 0) throw new Error('The shooting viewport has no drawable area.');
  if (frame.aspect) { width = frame.aspect; height = 1; }
  if (region === 'cn') {
    const pixels = domesticVideoPixels[frame.resolution];
    const aspect = width / height;
    return {
      width: Math.max(2, 2 * Math.round(Math.sqrt(pixels * aspect) / 2)),
      height: Math.max(2, 2 * Math.round(Math.sqrt(pixels / aspect) / 2)),
    };
  }
  const scale = frame.resolution / Math.min(width, height);
  return { width: 2 * Math.round(width * scale / 2), height: 2 * Math.round(height * scale / 2) };
}

export function cloudVideoOutput(range: ExportRange, fps: 24 | 30, resolution: VideoResolution, aspect: number, region: LuxRealRegion = 'global') {
  const frames = exportFrameCount(range, fps);
  const { width, height } = videoFrameSize({ resolution }, aspect, 1, region);
  let error: 'video.minimumFrames' | 'video.maximumDuration' | 'video.maximumDimension' | undefined;
  if (frames < 15) error = 'video.minimumFrames';
  else if (frames > 24 * 60 * 60 * fps) error = 'video.maximumDuration';
  else if (Math.max(width, height) > 4500) error = 'video.maximumDimension';
  return { frames, width, height, error };
}

export interface VideoRenderTiming {
  renderMs: number;
  readbackMs?: number;
  pngSubmitMs: number;
  // Snapshot submission to PNG bytes ready, including time concurrent with restoration.
  pngReadyMs: number;
  restoreMs: number;
  syncMs: number;
}

export interface VideoFramePng {
  particleLayer?: ArrayBuffer;
  png: ArrayBuffer;
  renderedAt: number;
  timing: VideoRenderTiming;
}

export interface VideoTimingSummary {
  frames: number;
  pngBytes: number;
  totalMs: number;
  // Includes capture and encoding, which overlap. The tail starts when stdin finishes.
  encoderPipelineMs: number;
  encoderTailMs?: number;
  perFrame: Partial<Record<keyof VideoRenderTiming | 'captureMs' | 'unpackMs', {
    p50: number; p95: number;
  }>>;
}

export interface VideoExportStatus {
  renderId?: string;
  createdAt?: number;
  id: string;
  projectId: string;
  revision: number;
  state: 'rendering' | 'completed' | 'failed' | 'cancelled';
  frames: number;
  total: number;
  fps: number;
  format: VideoFormat;
  resolution: VideoResolution;
  timing?: VideoTimingSummary;
  path?: string;
  error?: string;
}

export interface VideoExports {
  start(request: VideoExportRequest): Promise<VideoExportStatus>;
  startBuild?(request: VideoExportRequest, taskId: string): Promise<VideoExportStatus>;
  status(id: string): VideoExportStatus;
  cancel(id: string): VideoExportStatus;
}

export interface GalleryVideo {
  source: VideoExportMode;
  /** Local timeline export used to review a scene build. Shown on the gallery cover. */
  verification?: true;
  /** KE render submitted with this local timeline export. */
  renderId?: string;
  createdAt?: number;
  id: string;
  projectId: string;
  completedAt: number;
  durationMs?: number;
  resolution?: number;
  format: VideoFormat;
  fps?: number;
}

export type ActiveVideoExport = Pick<VideoExportStatus, 'id' | 'projectId' | 'renderId'> & { projectName: string };

export type CloudVideoSubmission =
  | { requestId: string; state: 'accepted' }
  | { requestId: string; state: 'failed'; message: string };

export const videoPreparationSteps = [
  'check-session', 'read-scene', 'plan-frames', 'resolve-resources', 'validate-video',
  'resolve-meshes', 'upload-mesh', 'import-mesh', 'write-usda', 'recheck-session'
] as const;
export type VideoPreparationStep = typeof videoPreparationSteps[number];
export type ReportVideoPreparation = (step: VideoPreparationStep, modelName?: string, vasTaskId?: string) => void;

export interface CloudVideoTask {
  requestId: string;
  operationId?: string;
  projectId: string;
  createdAt: number;
  completedAt?: number;
  state: 'submitting' | 'unknown' | 'preparing' | 'rendering' | 'saving' | 'savePending' | 'pollPaused' | 'ready' | 'failed';
  message?: string;
  reason?: string;
  failureDetails?: {
    stage?: 'preparing' | 'submitting';
    preparationStep?: VideoPreparationStep;
    failedModelName?: string;
    vasTaskId?: string;
    failedAt?: number;
    httpStatus?: number;
    cloudStatus?: string;
    traceId?: string;
    serverRequestId?: string;
  };
}
