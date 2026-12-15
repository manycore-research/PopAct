import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { networkErrorCode } from './network-error';

// The 3D Studio GUID must be enabled separately in each OUS environment.
const glbGuid = 'luxreal-3d-studio';
// Matches the reference-image uploader in the LuxReal Studio 3D composer.
const imageGuid = 'yunrender-ai-style';
const sliceSize = 4 * 1024 * 1024;
// A successful part upload may return just { c: "0" }. Only operations with a payload validate d.
const envelope = z.object({ c: z.union([z.string(), z.number()]), d: z.unknown().optional(), m: z.string().nullish() });
const ticketSchema = z.object({ ousToken: z.string().min(1), globalDomain: z.string().nullish() });
const ruleSchema = z.object({ domain: z.string().nullish(), blockSize: z.number().int().positive().nullish() });
const taskSchema = z.object({
  obsTaskId: z.string().min(1), deduplicated: z.boolean().nullish(),
  lackBlocks: z.array(z.union([z.string(), z.number()])).nullish()
});
const statusSchema = z.object({
  status: z.number().int(), url: z.string().nullish(), errorCode: z.union([z.number(), z.string()]).nullish()
});

export type UploadFetch = (url: string, init: RequestInit) => Promise<Response>;

export class OusPartNetworkError extends Error {}

const transientPartErrors = new Set(['TimeoutError', 'ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_ABORTED', 'ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT', 'ERR_NETWORK_CHANGED',
  'ERR_EMPTY_RESPONSE', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT']);

async function sendPart(send: () => Promise<Response>, part: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      const code = networkErrorCode(error);
      if (attempt >= 3 || !code || !transientPartErrors.has(code))
        throw new OusPartNetworkError('OUS block/upload/part ' + part + ' · ' + (code ?? 'Network error'), { cause: error });
      await delay(250 * attempt);
    }
  }
}

export class OusError extends Error {
  constructor(readonly code: string, operation: string, readonly detail?: string, readonly frameOperation = operation) {
    super('OUS ' + code + ' (' + operation + ')' + (detail ? ': ' + detail.slice(0, 250) : ''));
  }
}
async function data(response: Response, operation: string, frameOperation = operation) {
  if (!response.ok) throw new OusError('HTTP ' + response.status, operation, undefined, frameOperation);
  const body = envelope.parse(await response.json());
  if (String(body.c) !== '0') throw new OusError(String(body.c).slice(0, 60), operation, body.m ?? undefined, frameOperation);
  return body.d;
}

function serviceOrigin(address: string) {
  const url = new URL(address.startsWith('//') ? 'https:' + address : address);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('Invalid OUS origin');
  return url.origin;
}

// QHS returns one-based block numbers or inclusive ranges for an interrupted upload.
function* missingBlocks(total: number, missing?: (string | number)[] | null) {
  if (!missing) {
    for (let block = 1; block <= total; block++) yield block;
    return;
  }
  const blocks = new Set<number>();
  for (const value of missing) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(String(value));
    const first = Number(range?.[1]);
    const last = Number(range?.[2] ?? first);
    if (!range || first < 1 || last < first || last > total) throw new Error('Invalid OUS block range');
    for (let block = first; block <= last; block++) blocks.add(block);
  }
  yield* blocks;
}

export async function uploadGlb(name: string, size: number,
  readSlice: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>,
  requestToken: () => Promise<Response>, external: UploadFetch): Promise<string> {
  const result = await uploadOusFile(name, size, readSlice, requestToken, external);
  if (!result.url) throw new Error('Missing OUS file URL');
  return result.url;
}

export async function uploadOusImage(image: { name: string; mime: string; bytes: Uint8Array<ArrayBuffer> },
  requestToken: () => Promise<Response>, external: UploadFetch, signal: AbortSignal) {
  const extension = image.mime === 'image/jpeg' ? 'jpg' : image.mime.slice('image/'.length);
  const name = image.name.match(/\.(png|jpe?g|webp)$/i) ? image.name : image.name + '.' + extension;
  try {
    const result = await uploadOusFile(name, image.bytes.length, (start, end) => image.bytes.subarray(start, end),
      requestToken, external, { guid: imageGuid, mime: image.mime }, signal);
    if (!result.url) throw new Error('Missing OUS file URL');
    return result.url;
  } catch (error) {
    if (!signal.aborted) {
      console.warn('[Open 3D Studio] [G1] Image upload failed', {
        operation: error instanceof OusError ? error.frameOperation : 'upload',
        code: error instanceof OusError ? error.code : networkErrorCode(error) ?? (error instanceof Error ? error.name : 'UNKNOWN')
      });
    }
    throw error;
  }
}

export async function uploadOusFile(name: string, size: number,
  readSlice: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>,
  requestToken: () => Promise<Response>, external: UploadFetch,
  media?: { guid: string; customPrefix?: string; mime: string }, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const guid = media?.guid ?? glbGuid;
  const ticket = ticketSchema.parse(await data(await requestToken(), 'token'));
  const headers = { 'ous-token': ticket.ousToken };
  async function request(url: string, body?: FormData, options: { signal?: AbortSignal; part?: string } = {}) {
    const { host, pathname } = new URL(url);
    const timeout = options.signal ?? AbortSignal.timeout(90_000);
    const send = () => external(url, {
      method: body ? 'POST' : 'GET', headers: body ? headers : { ...headers, 'Content-Type': 'application/json' },
      body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error', credentials: 'omit', cache: 'no-store'
    });
    const response = options.part ? await sendPart(send, options.part) : await send();
    return data(response, host + pathname + ', guid=' + guid, pathname + (options.part ? ' ' + options.part : ''));
  }
  // QHS can upload without custom splitting rules. Only the rule lookup may fall back.
  if (!ticket.globalDomain) throw new Error('OUS MISSING_UPLOAD_DOMAIN');
  const ruleOrigin = serviceOrigin(ticket.globalDomain);
  const defaultRule = { domain: ruleOrigin, blockSize: 1024 * 1024 };
  const ruleUrl = ruleOrigin + '/ous/api/block/upload/spilt/rule?guid=' + guid;
  let rule = defaultRule;
  try {
    const value = ruleSchema.parse((await request(ruleUrl)) ?? {});
    rule = { domain: value.domain || defaultRule.domain, blockSize: value.blockSize ?? defaultRule.blockSize };
  } catch (error) {
    if (!(error instanceof OusError) || !/^(?:HTTP )?5\d\d$/.test(error.code)) throw error;
    console.warn('[PopAct] [MeshImport] OUS split rule unavailable; using the ticket domain and 1 MiB blocks', error.code);
  }
  const base = serviceOrigin(rule.domain) + '/ous/api/';
  const hash = createHash('md5');
  for (let start = 0; start < size; start += sliceSize) {
    const bytes = await readSlice(start, Math.min(start + sliceSize, size));
    if (!media && start === 0) {
      const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      if (header.getUint32(0) !== 0x676c5446 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== size)
        throw new Error('Invalid GLB');
    }
    hash.update(bytes);
  }
  async function blob(start: number, end: number) {
    const slices: Uint8Array<ArrayBuffer>[] = [];
    for (let offset = start; offset < end; offset += sliceSize)
      slices.push(await readSlice(offset, Math.min(end, offset + sliceSize)));
    return new Blob(slices, { type: media?.mime ?? 'model/gltf-binary' });
  }

  const form = new FormData();
  form.set('guid', guid);
  if (media?.customPrefix !== undefined) form.set('customPrefix', media.customPrefix);
  form.set('md5', hash.digest('hex'));
  let taskId: string;
  if (size <= rule.blockSize) {
    form.set('file', await blob(0, size), name);
    taskId = taskSchema.parse(await request(base + 'single/upload', form)).obsTaskId;
  } else {
    const total = Math.ceil(size / rule.blockSize);
    form.set('name', name);
    form.set('size', String(size));
    form.set('blocks', String(total));
    const task = taskSchema.parse(await request(base + 'block/upload/init', form));
    taskId = task.obsTaskId;
    if (!task.deduplicated) {
      for (const block of missingBlocks(total, task.lackBlocks)) {
        const part = new FormData();
        part.set('guid', guid);
        part.set('obstaskid', taskId);
        part.set('block', String(block));
        const start = (block - 1) * rule.blockSize;
        part.set('file', await blob(start, Math.min(start + rule.blockSize, size)), name + '-' + block);
        await request(base + 'block/upload/part', part, { part: block + '/' + total });
      }
    }
  }
  const statusUrl = base + 'upload/status?obstaskid=' + encodeURIComponent(taskId);
  for (;;) {
    signal?.throwIfAborted();
    const result = statusSchema.parse(await request(statusUrl));
    if (result.status === 5) {
      if (media?.customPrefix !== undefined) return { obsTaskId: taskId };
      if (!result.url) throw new Error('Missing OUS file URL');
      const url = new URL(result.url.startsWith('//') ? 'https:' + result.url : result.url);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid OUS file URL');
      return { url: url.href, obsTaskId: taskId };
    }
    if (result.status >= 6) throw new OusError(String(result.errorCode ?? result.status), 'upload/status');
    await delay(1000, undefined, signal ? { signal } : undefined);
  }
}
