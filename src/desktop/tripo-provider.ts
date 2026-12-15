import type { ImageRecipe } from '../shared/model-generation';
import { jpegPngModelImageTypes, validateModelImage, type ModelSource } from './model-source';
import { providerRequest, error, identifier, object, modelUrl, type Fields, type RemoteModelStatus } from './provider-transport';
import { submitResponse, pollResponse, type ModelContent } from './model-responses';
import { normalizeGenerationEndpoint, generationProtocol } from '../shared/generation-profiles';

export { TRIPO_DEFAULT_ENDPOINT, TRIPO_DEFAULT_MODEL } from '../shared/generation-profiles';
export const TRIPO_MAX_PROMPT_LENGTH = 1024;
export interface TripoConfig {
  endpoint: string;
  model: string;
  apiKey: string;
  protocol?: TripoProtocol;
}

export type TripoProtocol = 'native' | 'responses';
export type TripoInput = ModelSource | { mode: 'image'; imageUrl: string } | { mode: 'image'; fileToken: string; mime: string };

export function normalizeTripoEndpoint(endpoint: string) {
  try { return normalizeGenerationEndpoint(endpoint, 'Tripo'); } catch { throw error('INVALID_PROVIDER_CONFIG'); }
}

export function tripoProtocol(endpoint: string): TripoProtocol {
  return generationProtocol(normalizeTripoEndpoint(endpoint));
}

export function tripoModel(model: string, protocol: TripoProtocol) {
  const name = model.trim();
  return protocol === 'responses' && name === 'v3.1-20260211' ? 'tripo-v3.1' : name;
}

function requestError(status: number, code: unknown) {
  if (code === 2010) return 'PROVIDER_INSUFFICIENT_CREDIT';
  if (code === 2 || code === 1002 || status === 401 || status === 403) return 'PROVIDER_AUTH_FAILED';
  if (code === 1007 || code === 2000 || status === 429) return 'PROVIDER_RATE_LIMITED';
  if (code === 2001) return 'PROVIDER_TASK_NOT_FOUND';
  if (code === 2015) return 'PROVIDER_MODEL_UNAVAILABLE';
  if (code === 2008) return 'PROVIDER_INPUT_REJECTED';
  return 'PROVIDER_REQUEST_REJECTED';
}

async function request(config: TripoConfig, path: string, operation: 'upload' | 'submit' | 'poll', body?: FormData | string) {
  const endpoint = normalizeTripoEndpoint(config.endpoint);
  const envelope = await providerRequest({ ...config, endpoint }, path, operation, body, { errorCode: requestError });
  const inconclusive = operation === 'submit' ? 'SUBMISSION_UNKNOWN' : 'PROVIDER_UNAVAILABLE';
  if (typeof envelope.code !== 'number') throw error(inconclusive);
  if (envelope.code !== 0) {
    if (operation === 'submit' && ![2, 1002, 1003, 1004, 1007, 2000, 2001, 2002, 2003, 2004, 2008, 2010, 2015, 2018, 4001].includes(envelope.code)) {
      throw error(inconclusive);
    }
    if (envelope.code === 1000 || envelope.code === 1001) throw error(inconclusive);
    throw error(requestError(200, envelope.code));
  }
  const data = object(envelope.data);
  if (!data) throw error(inconclusive);
  return data;
}

function validateTripoImage(bytes: Uint8Array, mime: string) {
  if (!jpegPngModelImageTypes.some(type => type === mime)) throw error('INVALID_IMAGE');
  validateModelImage(bytes, mime);
}

export async function uploadTripoImage(config: TripoConfig, bytes: Uint8Array, mime: string): Promise<string> {
  validateTripoImage(bytes, mime);
  const form = new FormData();
  form.append('file', new Blob([Uint8Array.from(bytes)], { type: mime }), mime === 'image/png' ? 'reference.png' : 'reference.jpg');
  const data = await request(config, '/files', 'upload', form);
  if (!identifier(data.file_token)) throw error('PROVIDER_INVALID_RESPONSE');
  return data.file_token;
}

export async function submitTripoTask(config: TripoConfig, input: TripoInput, recipe?: Extract<ImageRecipe, { provider: 'tripo' }>): Promise<string> {
  const options = recipe ? { texture: true, pbr: recipe.enablePbr, texture_quality: recipe.textureQuality, geometry_quality: recipe.geometryQuality } : {};
  const protocol = config.protocol ?? tripoProtocol(config.endpoint);
  const model = tripoModel(config.model, protocol);
  if (!model || model.length > 256) throw error('INVALID_PROVIDER_CONFIG');
  let content: ModelContent;
  if (input.mode === 'text') {
    const prompt = input.prompt.trim();
    if (!prompt || Array.from(prompt).length > TRIPO_MAX_PROMPT_LENGTH) throw error('INVALID_INPUT');
    if (protocol === 'native') return submitNative(config, '/generation/text-to-model', { model, prompt });
    content = { type: 'input_text', text: prompt };
  } else if (protocol === 'native' && 'fileToken' in input) {
    if (!identifier(input.fileToken) || !jpegPngModelImageTypes.some(type => type === input.mime)) throw error('INVALID_IMAGE');
    return submitNative(config, '/generation/image-to-model', { model, input: input.fileToken, ...options });
  } else if (protocol === 'responses' && 'imageUrl' in input) {
    content = { type: 'input_image', image_url: input.imageUrl };
  } else if (protocol === 'responses' && 'bytes' in input) {
    validateTripoImage(input.bytes, input.mime);
    content = { type: 'input_image', image_url: 'data:' + input.mime + ';base64,' + Buffer.from(input.bytes).toString('base64') };
  } else {
    throw error('INVALID_IMAGE_REFERENCE');
  }
  const task = await submitResponse({ ...config, endpoint: normalizeTripoEndpoint(config.endpoint), model }, content, options);
  return task.upstreamId;
}

async function submitNative(config: TripoConfig, path: string, payload: Fields) {
  const data = await request(config, path, 'submit', JSON.stringify(payload));
  if (!identifier(data.task_id)) throw error('SUBMISSION_UNKNOWN');
  return data.task_id;
}

export async function pollTripoTask(config: TripoConfig, taskId: string): Promise<RemoteModelStatus> {
  if (!identifier(taskId)) throw error('INVALID_INPUT');
  if ((config.protocol ?? tripoProtocol(config.endpoint)) === 'responses') {
    return pollResponse({ ...config, endpoint: normalizeTripoEndpoint(config.endpoint) }, taskId);
  }
  const data = await request(config, '/tasks/' + taskId, 'poll');
  if (data.task_id !== taskId || (data.type !== 'text_to_model' && data.type !== 'image_to_model')) {
    throw error('PROVIDER_INVALID_RESPONSE');
  }
  const progress = typeof data.progress === 'number' && Number.isInteger(data.progress) && data.progress >= 0 && data.progress <= 100
    ? data.progress : undefined;
  switch (data.status) {
    case 'queued': return { state: 'pending', progress };
    case 'running': return { state: 'running', progress };
    case 'failed':
    case 'cancelled':
    case 'banned':
    case 'expired':
      return { state: 'failed', errorCode: 'PROVIDER_TASK_FAILED', progress };
    case 'success': return { state: 'succeeded', downloadUrl: modelUrl(object(data.output)?.model_url), progress };
    default: throw error('PROVIDER_STATUS_UNKNOWN');
  }
}
