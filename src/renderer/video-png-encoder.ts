import type { VideoPixels } from './video-png.worker';

// One worker per export. convertToBlob snapshots before the next frame is drawn.
type Reply = { id: number; png: ArrayBuffer } | { id: number; error: string };
type Pending = { resolve(bytes: ArrayBuffer): void; reject(error: Error): void };
const pending = new Map<number, Pending>();
let worker: Worker | undefined;
let unsubscribe: (() => void) | undefined;
let nextId = 0;

function dispose(error: Error) {
  worker?.terminate();
  worker = undefined;
  unsubscribe?.();
  unsubscribe = undefined;
  for (const request of pending.values()) request.reject(error);
  pending.clear();
}

function encoder() {
  if (worker) return worker;
  worker = new Worker(new URL('./video-png.worker.ts', import.meta.url));
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if ('error' in data) request.reject(new Error(data.error));
    else request.resolve(data.png);
  };
  worker.onerror = event => dispose(new Error(event.message || 'PNG worker failed.'));
  worker.onmessageerror = () => dispose(new Error('Could not read the PNG worker response.'));
  unsubscribe = window.studio.onVideoExport(status => {
    if (status.state !== 'rendering') dispose(new Error('Video export ended.'));
  });
  return worker;
}

export async function encodeVideoPng(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number, aspect?: number, transparent = false): Promise<ArrayBuffer> {
  const target = encoder();
  const id = nextId++;
  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      target.postMessage({ id, pixels, width, height, aspect, transparent } satisfies VideoPixels, [pixels.buffer]);
    });
  } finally {
    pending.delete(id);
  }
}
