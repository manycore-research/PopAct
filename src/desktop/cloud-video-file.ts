import { lstat, mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';
import { modelUrl } from './provider-transport';

export class VideoDownloadError extends Error {
  constructor(readonly status: number) { super('MP4 download · HTTP ' + status); }
}

// Read ISO BMFF box headers and skip payloads, including large or fragmented media data.
async function* boxes(file: FileHandle, start: number, end: number) {
  const header = Buffer.alloc(16);
  while (start < end) {
    const { bytesRead } = await file.read(header, 0, 16, start);
    const size = header.readUInt32BE(0);
    const headerSize = size === 1 ? 16 : 8;
    if (bytesRead < headerSize) throw new Error('INVALID_VIDEO_MP4');
    const length = size === 1 ? Number(header.readBigUInt64BE(8)) : size || end - start;
    if (length < headerSize || length > end - start) throw new Error('INVALID_VIDEO_MP4');
    yield { type: header.toString('ascii', 4, 8), data: start + headerSize, end: start + length };
    start += length;
  }
}

async function hasVideoTrack(file: FileHandle, start: number, end: number) {
  for await (const track of boxes(file, start, end)) {
    if (track.type !== 'trak') continue;
    for await (const media of boxes(file, track.data, track.end)) {
      if (media.type !== 'mdia') continue;
      for await (const box of boxes(file, media.data, media.end)) {
        if (box.type !== 'hdlr' || box.end - box.data < 12) continue;
        const type = Buffer.alloc(4);
        await file.read(type, 0, 4, box.data + 8);
        if (type.toString('ascii') === 'vide') return true;
      }
    }
  }
  return false;
}

// Read only the track headers. Fragmented video can omit the duration and sample count.
export async function galleryVideoMetadata(path: string, verifyFrames?: number) {
  const file = await open(path, 'r');
  type Box = { data: number; end: number };
  async function child(parent: Box | undefined, type: string) {
    if (parent) for await (const box of boxes(file, parent.data, parent.end)) {
      if (box.type === type) return box;
    }
  }
  async function header(box: Box | undefined, length: number) {
    if (!box || box.end - box.data < length) return;
    const data = Buffer.alloc(length);
    if ((await file.read(data, 0, length, box.data)).bytesRead === length) return data;
  }
  try {
    const movie = await child({ data: 0, end: (await file.stat()).size }, 'moov');
    if (!movie) throw new Error('INVALID_VIDEO_MP4');
    for await (const track of boxes(file, movie.data, movie.end)) {
      if (track.type !== 'trak') continue;
      const media = await child(track, 'mdia');
      const handler = await header(await child(media, 'hdlr'), 12);
      if (handler?.toString('ascii', 8, 12) !== 'vide') continue;
      const tkhd = await child(track, 'tkhd');
      const dimensions = tkhd && await header({ data: tkhd.end - 8, end: tkhd.end }, 8);
      const resolution = dimensions && Math.min(dimensions.readUInt32BE(0), dimensions.readUInt32BE(4)) / 65536;
      const mdhd = await child(media, 'mdhd');
      const version = await header(mdhd, 1);
      const long = version?.[0] === 1;
      const time = await header(mdhd, long ? 32 : 20);
      const scale = time?.readUInt32BE(long ? 20 : 12);
      const ticks = time && (long ? Number(time.readBigUInt64BE(24)) : time.readUInt32BE(16));
      const seconds = ticks && scale && ticks / scale;
      const table = await child(await child(media, 'minf'), 'stbl');
      const sizes = await header(await child(table, 'stsz'), 12);
      const samples = sizes?.readUInt32BE(8);
      if (verifyFrames !== undefined && samples !== verifyFrames)
        throw new Error('Video frame count mismatch: ' + samples + ' / ' + verifyFrames);
      return { resolution: resolution ? Math.round(resolution) : undefined,
        durationMs: seconds ? Math.round(seconds * 1000) : undefined, fps: seconds && samples ? samples / seconds : undefined };
    }
    throw new Error('INVALID_VIDEO_MP4');
  } finally { await file.close(); }
}

async function validateMp4(path: string) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    let mp4 = false, video = false, media = false;
    for await (const box of boxes(file, 0, size)) {
      if (box.type === 'ftyp' && box.end - box.data >= 8) {
        const brand = Buffer.alloc(4);
        await file.read(brand, 0, 4, box.data);
        mp4 = brand.toString('ascii') !== 'qt  ';
      }
      if (box.type === 'moov') {
        video = await hasVideoTrack(file, box.data, box.end);
      }
      if (box.type === 'mdat' && box.end > box.data) media = true;
    }
    if (!mp4 || !video || !media) throw new Error('INVALID_VIDEO_MP4');
  } finally { await file.close(); }
}

export async function saveCloudMp4(url: string, path: string, session: AbortSignal, request = fetch, maxBytes = Infinity) {
  // An interrupted run may already have renamed the validated file before publishing the catalog.
  const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) {
    if (!existing.isFile()) throw new Error('INVALID_VIDEO_MP4');
    return validateMp4(path);
  }
  const temporary = path + '.part';
  const signal = session;
  await mkdir(dirname(path), { recursive: true });
  await rm(temporary, { force: true });
  const response = await request(modelUrl(url), {
    signal, credentials: 'omit', redirect: 'error', headers: { 'Accept-Encoding': 'identity' }
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new VideoDownloadError(response.status);
  }
  const reader = response.body.getReader();
  try {
    const file = await open(temporary, 'wx', 0o600);
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        signal.throwIfAborted();
        size += value.byteLength;
        if (size > maxBytes) throw new Error('FILE_TOO_LARGE');
        await file.writeFile(value);
      }
      const declared = response.headers.get('content-length');
      const encoding = response.headers.get('content-encoding');
      if (declared !== null && (!encoding || encoding === 'identity') && Number(declared) !== size)
        throw new Error('INCOMPLETE_VIDEO_MP4');
      await file.sync();
    } finally { await file.close(); }
    await validateMp4(temporary);
    signal.throwIfAborted();
    await rename(temporary, path);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    await rm(temporary, { force: true });
  }
}
