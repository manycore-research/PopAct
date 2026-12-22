import { join } from 'node:path';
import type { VideoResolution } from '../shared/video-export';

export function videoEncoder(resolution: VideoResolution, platform = process.platform, arch = process.arch) {
  const color = ['-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'bt709', '-color_range', 'tv'];
  const scale = 'scale=out_color_matrix=bt709:out_range=tv,pad=ceil(iw/2)*2:ceil(ih/2)*2';
  // Linux development and CI use a full FFmpeg from PATH. The desktop installers
  // always use the target binary from the app, regardless of the user's PATH.
  if (platform === 'linux') {
    return { path: 'ffmpeg', args: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
      ...color, '-vf', scale, '-pix_fmt', 'yuv420p'] };
  }
  const windows = platform === 'win32' && arch === 'x64';
  const mac = platform === 'darwin' && (arch === 'arm64' || arch === 'x64');
  if (!windows && !mac) throw new Error('Unsupported video export platform: ' + platform + '/' + arch);
  const bitrate = { 480: '3M', 720: '6M', 1080: '12M' }[resolution];
  const codec = windows ? ['-c:v', 'h264_mf', '-hw_encoding', '0'] : ['-c:v', 'h264_videotoolbox'];
  if (mac && arch === 'x64') codec.push('-allow_sw', '1');
  return {
    path: join(__dirname, 'ffmpeg', windows ? 'ffmpeg.exe' : 'ffmpeg'),
    args: [...codec, '-b:v', bitrate, ...color, '-vf', scale,
      '-pix_fmt', arch === 'arm64' ? 'yuv420p' : 'nv12']
  };
}

export class EncoderExit extends Error {
  constructor(message: string, readonly reason: string, readonly exitCode?: number, readonly signal?: NodeJS.Signals) {
    super(message);
  }
}

export function encoderFailure(diagnostic: string, platform = process.platform, code?: number | null, signal?: NodeJS.Signals | null) {
  const missingMedia = platform === 'win32' && diagnostic.includes('DLL mfplat.dll failed to open');
  const message = missingMedia
    ? 'Windows Media Foundation is unavailable. On Windows N, install the Media Feature Pack, restart Windows, and retry.'
    : diagnostic.trim() || 'Video encoder stopped.';
  return new EncoderExit(message, missingMedia ? 'media_foundation_unavailable' : 'encoder_exit', code ?? undefined, signal ?? undefined);
}
