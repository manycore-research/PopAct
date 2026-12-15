import { ModelGenerationError } from '../shared/model-generation';

export type ProviderConfig = { endpoint: string; apiKey: string; model: string };
export type RemoteModelStatus = { busId?: string } & (
  | { state: 'pending' | 'running'; progress?: number }
  | { state: 'succeeded'; downloadUrl: string; archive?: 'zip'; progress?: number }
  | { state: 'failed'; errorCode: string; progress?: number });

type Operation = 'upload' | 'submit' | 'poll' | 'result' | 'list';
export type Fields = Record<string, unknown>;
const maxResponseBytes = 512 * 1024;

export function error(code: string) { return new ModelGenerationError(code, code); }

export function object(value: unknown): Fields | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Fields;
}

export function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-zA-Z_-]{1,256}$/.test(value);
}

// Provider response bodies can contain signed URLs, the original input or arbitrary proxy error pages.
// Keep them inside the transport and bound the body even when Content-Length is absent.
export async function responseText(response: Response, limit: number): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, length).toString('utf8');
  } catch { return; }
  finally { reader.releaseLock(); }
}

export async function responseJson(response: Response, limit = maxResponseBytes): Promise<Fields | undefined> {
  const body = await responseText(response, limit);
  if (body) {
    try {
      return object(JSON.parse(body, (_key, value, context?: { source?: string }) =>
        typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value) ? context?.source : value));
    } catch { /* Invalid provider response. */ }
  }
}

export async function providerRequest(config: Pick<ProviderConfig, 'endpoint' | 'apiKey'>, path: string, operation: Operation,
  body?: FormData | string, options: { timeoutMs?: number; maxResponseBytes?: number; auth?: 'Key' | 'raw' | 'upload-token'; errorCode?: (status: number, code: unknown) => string } = {}): Promise<Fields> {
  const key = config.apiKey?.trim();
  if (!key || /[^\x21-\x7E]/.test(key)) throw error('INVALID_PROVIDER_CONFIG');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.auth === 'upload-token') headers['ous-token-v2'] = key;
  else headers.Authorization = options.auth === 'raw' ? key : (options.auth ?? 'Bearer') + ' ' + key;
  if (typeof body === 'string') headers['Content-Type'] = 'application/json';
  const inconclusive = operation === 'submit' ? 'SUBMISSION_UNKNOWN' : 'PROVIDER_UNAVAILABLE';
  let response: Response;
  try {
    response = await fetch(config.endpoint + path, {
      method: body === undefined ? 'GET' : 'POST', body, headers,
      redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      signal: AbortSignal.timeout(options.timeoutMs ?? (operation === 'upload' ? 90_000 : 30_000))
    });
  } catch { throw error(inconclusive); }
  if ((response.status >= 300 && response.status < 400) || response.status === 408 || response.status >= 500) {
    await response.body?.cancel().catch(() => undefined);
    throw error(inconclusive);
  }
  const envelope = await responseJson(response, options.maxResponseBytes);
  if (!response.ok) {
    if (operation === 'submit' && ![400, 401, 402, 403, 404, 405, 413, 415, 422, 429].includes(response.status)) throw error(inconclusive);
    if (operation === 'result' && response.status === 422) throw error('PROVIDER_TASK_FAILED');
    if ((operation === 'poll' || operation === 'result') && response.status === 404 && !options.errorCode) throw error('PROVIDER_TASK_NOT_FOUND');
    if (options.errorCode) throw error(options.errorCode(response.status, envelope?.code));
    if (response.status === 401 || response.status === 403) throw error('PROVIDER_AUTH_FAILED');
    if (response.status === 402) throw error('PROVIDER_INSUFFICIENT_CREDIT');
    if (response.status === 429) throw error('PROVIDER_RATE_LIMITED');
    throw error('PROVIDER_REQUEST_REJECTED');
  }
  if (!envelope) throw error(inconclusive);
  return envelope;
}

export function modelUrl(raw: unknown) {
  let url: URL;
  try { url = new URL(typeof raw === 'string' ? raw : ''); } catch { throw error('PROVIDER_INVALID_OUTPUT'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw error('PROVIDER_INVALID_OUTPUT');
  return url.href;
}
