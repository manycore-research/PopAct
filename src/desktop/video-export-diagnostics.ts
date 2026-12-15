import type { VideoFormat, VideoPreparationStep, VideoResolution } from '../shared/video-export';

type Stage = 'prepare' | 'capture' | 'encode' | 'publish' | 'cleanup' | 'local-comparison' | 'cloud-prepare' | 'cloud-submit' | 'cloud-render' | 'cloud-save';
export interface VideoResponseIds {
  traceId?: string;
  serverRequestId?: string;
}

export interface VideoDiagnostic extends VideoResponseIds {
  jobId: string;
  stage: Stage;
  event: 'started' | 'finished' | 'failed' | 'cancelled' | 'warning';
  preparationStep?: VideoPreparationStep;
  failedModelName?: string;
  vasTaskId?: string;
  frames?: number;
  total?: number;
  frame?: number;
  elapsedMs?: number;
  reason?: string;
  startMs?: number;
  endMs?: number;
  state?: 'preparing' | 'rendering';
  httpStatus?: number;
  exitCode?: number;
  signal?: NodeJS.Signals;
  format?: VideoFormat;
  resolution?: VideoResolution;
  fps?: number;
}

// Capture and encoder errors may contain paths, URLs or raw stderr. Only export known diagnostics.
const failureReasons = new Map([
  ['INCOMPLETE_VIDEO_MP4', 'incomplete_video_mp4'],
  ['INVALID_VIDEO_MP4', 'invalid_video_mp4'],
  ['Unsupported rectified camera tilt', 'unsupported_camera_tilt'],
  ['Video USDA exceeds 4 MiB', 'usda_size_limit'],
  ['Video USDA exceeds 4096 prims', 'usda_prim_limit'],
  ['MODEL_IMPORT_TIMEOUT', 'model_import_timeout'],
  ['Invalid GLB', 'invalid_model_file'],
  ['Video USDA requires 1–256 mesh instances', 'invalid_mesh_count'],
  ['SIGN_IN_REQUIRED', 'sign_in_required'],
  ['FRAME_CHANGED', 'frame_changed'],
  ['RENDER_TIMEOUT', 'render_timeout'],
  ['REQUEST_CONFLICT', 'request_conflict'],
  ['Viewport has not rendered the requested revision.', 'viewport_not_ready'],
  ['Expected a binary PNG video frame.', 'invalid_frame_type'],
  ['Invalid viewport PNG.', 'invalid_png'],
  ['The shooting viewport has no drawable area.', 'empty_viewport'],
  ['Video export requires a WebGL viewport.', 'webgl_unavailable'],
  ['Video frame size changed during export.', 'dimensions_changed'],
  ['Video dimensions exceed the graphics device limit.', 'graphics_size_limit'],
  ['Could not create the video composition context.', 'composition_context_unavailable'],
  ['Incomplete video composition framebuffer.', 'incomplete_framebuffer'],
  ['Could not create the PNG encoding canvas.', 'png_canvas_unavailable'],
  ['The video render context was lost.', 'context_lost'],
  ['Video composition context was lost.', 'context_lost'],
  ['Viewport dimensions changed during capture.', 'dimensions_changed'],
  ['Captured frame does not match the requested video resolution.', 'resolution_mismatch']
]);

export function videoFailureReason(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  const code = (error as NodeJS.ErrnoException).code;
  if (code && ['ENOENT', 'ENOSPC', 'EACCES', 'EPERM', 'ENOTDIR', 'EROFS', 'EIO', 'EPIPE',
    'export_conflict', 'revision_conflict', 'invalid_input'].includes(code)) return code;
  if (error.message.startsWith('Unsupported particle animation:')) return 'unsupported_particle_animation';
  if (error.message.startsWith('Unsupported part animation:')) return 'unsupported_part_animation';
  return failureReasons.get(error.message) ?? fallback;
}

export type VideoDiagnosticEntry = VideoDiagnostic & { time: string };

export class VideoExportDiagnostics {
  constructor(private readonly print: (entry: VideoDiagnosticEntry) => void) {}

  record(event: VideoDiagnostic) {
    const entry = { time: new Date().toISOString(), ...event };
    try { this.print(entry); }
    catch { /* Console output may disappear with the renderer. */ }
  }
}
