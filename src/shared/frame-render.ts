import type { LuxRealRegion } from './session';
import type { ObjectFrame } from './object-animation';
import type { ShootingView } from './camera-focus';

export const frameQualityLongEdge = {
  '1K': 1024,
  '2K': 2048,
  '3K': 3072,
  '4K': 4096,
  '8K': 8192,
} as const;

export type FrameQuality = keyof typeof frameQualityLongEdge;

export const domesticFrameQualities = [
  { value: '2K', label: '1K FHD', longEdge: 1920 },
  { value: '4K', label: '4K UHD', longEdge: 3840 },
] as const satisfies readonly { value: FrameQuality; label: string; longEdge: number }[];

export function isFrameQuality(value: unknown): value is FrameQuality {
  return typeof value === 'string' && Object.hasOwn(frameQualityLongEdge, value);
}

export function enhancedFrameSize(frame: Pick<FrameInput, 'width' | 'height'>, quality: FrameQuality, region: LuxRealRegion = 'global') {
  if (region === 'cn') {
    const tier = domesticFrameQualities.find(option => option.value === quality);
    if (!tier) throw new Error('INVALID_FRAME_QUALITY');
    const short = Math.min(frame.width, frame.height);
    const long = Math.max(frame.width, frame.height);
    const shortEdge = Math.max(2, 2 * Math.round(tier.longEdge * short / (2 * long)));
    return frame.width >= frame.height ? { width: tier.longEdge, height: shortEdge } : { width: shortEdge, height: tier.longEdge };
  }
  const longEdge = frameQualityLongEdge[quality];
  const scale = longEdge / Math.max(frame.width, frame.height);
  return {
    width: Math.max(1, Math.round(frame.width * scale)),
    height: Math.max(1, Math.round(frame.height * scale)),
  };
}

export interface FrameFailureLog {
  jobId: string;
  stage: 'preparing' | 'uploading' | 'importing' | 'submitting' | 'rendering' | 'saving';
  reason: string;
}

export interface FrameSubmissionLog {
  jobId: string;
  cameraId: string;
  sampleTimeMs: number;
  width: number;
  height: number;
  usda: string;
}

export interface FrameInput {
  projectId: string;
  revision: number;
  cameraId: string;
  cameraName: string;
  sampleTime: number;
  width: number;
  height: number;
  view: ShootingView;
  objects?: ObjectFrame[];
}

export type FrameState = 'preparing' | 'uploading' | 'importing' | 'submitting' | 'unknown' | 'rendering' | 'pollPaused' | 'saving' | 'savePending' | 'ready' | 'failed';

export type FrameUploadProgress = { completed: number; total: number };

export interface GalleryItem {
  region?: LuxRealRegion;
  source: 'local' | 'cloud';
  /** KE render produced from the same frozen frame as this screenshot. */
  renderId?: string;
  operationId?: string;
  reasonCode?: string;
  retryable?: boolean;
  failureStage?: FrameFailureLog['stage'];
  failedAt?: number;
  traceId?: string;
  serverRequestId?: string;
  failedModelName?: string;
  vasTaskId?: string;
  uploadProgress?: FrameUploadProgress;
  id: string;
  projectId: string;
  cameraName: string;
  sampleTime: number;
  width: number;
  height: number;
  state: FrameState;
  completedAt: number;
  createdAt: number;
  message?: string;
}

export function galleryFrameResolution({ state, source, width, height, region }: Pick<GalleryItem, 'state' | 'source' | 'width' | 'height' | 'region'>) {
  if (state !== 'ready') return undefined;
  if (source === 'cloud') {
    const longEdge = Math.max(width, height);
    const domestic = region === 'cn' && domesticFrameQualities.find(tier => tier.longEdge === longEdge);
    if (domestic) return domestic.label;
    const tier = Object.entries(frameQualityLongEdge).find(([, pixels]) => pixels === longEdge);
    return tier?.[0];
  }
  const shortEdge = Math.min(width, height);
  return [480, 720, 1080, 1440, 2160, 4320].includes(shortEdge) ? `${shortEdge}p` : undefined;
}

export type SceneUploadStatus = { phase: 'uploading' | 'importing' | 'failed' } | { phase: 'imported'; meshId: string };

export interface FrameRenderBridge {
  freezeFrame(input: FrameInput): Promise<string>;
  storeScreenshot(token: string, png: ArrayBuffer): Promise<void>;
  releaseFrame(id: string): Promise<void>;
  listFrames(projectId: string): Promise<GalleryItem[]>;
  readFrameImage(id: string, thumbnail: boolean, projectId?: string): Promise<string>;
  saveFrameImage(id: string, projectId?: string): Promise<void>;
  onFramesChanged(listener: () => void): () => void;
}

/** Classify only sanitized diagnostics. Older gallery entries have only the message. */
export function frameReasonCode(message = '') {
  if (!message || message.endsWith('UNEXPECTED_ERROR')) return 'UNEXPECTED_ERROR';
  if (message === 'SIGN_IN_REQUIRED' || /\bHTTP 401\b/.test(message)) return 'SIGN_IN_REQUIRED';
  if (message.includes('文件内容异常')) return 'INVALID_MODEL_FILE';
  if (message === 'VAS FAILED') return 'MODEL_IMPORT_FAILED';
  if (message === 'VAS UNKNOWN' || message === 'VAS EXPIRED') return 'MODEL_IMPORT_UNAVAILABLE';
  if (message === 'TimeoutError' || /(?:ERR_.*TIMEOUT|TIMED_OUT|ETIMEDOUT)\b/.test(message)) return 'REQUEST_TIMEOUT';
  if (/(?:Network error|ERR_CONNECTION_\w+|ECONNRESET|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED|EPIPE|UND_ERR_SOCKET)\b/.test(message)) return 'NETWORK_ERROR';
  if (/^[A-Z][A-Z_0-9]*$/.test(message)) return message;
  return 'SERVICE_ERROR';
}
