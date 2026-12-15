import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { validateModelImage, type ModelSource } from './model-source';
import { error, modelUrl, object, providerRequest, type ProviderConfig, type RemoteModelStatus } from './provider-transport';

async function upload(config: ProviderConfig, image: Extract<ModelSource, { mode: 'image' }>) {
  validateModelImage(image.bytes, image.mime);
  const ticket = await providerRequest(config, '/asset/v1/token', 'upload', undefined, { auth: 'raw' });
  if (typeof ticket.ousToken !== 'string' || typeof ticket.blockSize !== 'number' || !Number.isSafeInteger(ticket.blockSize)
      || ticket.blockSize <= 0) throw error('PROVIDER_INVALID_RESPONSE');
  const storage = new URL(modelUrl(ticket.globalDomain));
  if (storage.pathname !== '/' || storage.search) throw error('PROVIDER_INVALID_RESPONSE');
  if (image.bytes.length > ticket.blockSize) throw error('FILE_TOO_LARGE');
  const target = { endpoint: storage.origin, model: config.model, apiKey: ticket.ousToken };
  const auth = { auth: 'upload-token' } as const;
  const form = new FormData();
  form.append('md5', createHash('md5').update(image.bytes).digest('hex'));
  form.append('file', new Blob([Uint8Array.from(image.bytes)], { type: image.mime }),
    image.mime === 'image/png' ? 'reference.png' : 'reference.jpg');
  const result = await providerRequest(target, '/ous/api/v2/single/upload', 'upload', form, auth);
  if (String(result.c) !== '0') throw error('PROVIDER_INPUT_REJECTED');
  for (let attempt = 0; attempt < 20; attempt++) {
    const status = await providerRequest(target, '/ous/api/v2/upload/status', 'upload', undefined, auth);
    if (String(status.c) !== '0') throw error('PROVIDER_INPUT_REJECTED');
    const data = object(status.d);
    if (data?.status === 5) return modelUrl(data.url);
    await delay(300);
  }
  throw error('PROVIDER_UNAVAILABLE');
}

export async function submitLux3d(config: ProviderConfig, image: Extract<ModelSource, { mode: 'image' }>, faceCount?: number) {
  const imgs = [await upload(config, image)];
  for (const view of image.additional ?? []) imgs.push(await upload(config, { mode: 'image', ...view }));
  const images = imgs.length === 1 ? { img: imgs[0] } : { imgs };
  const result = await providerRequest(config, '/lux3d/v1/generate/img-to-3d/task/create', 'submit',
    JSON.stringify({ ...images, version: config.model, faceCount, outputFormat: ['glb'], enablePbr: true }), { auth: 'raw' });
  const taskId = String(result.d);
  if (String(result.c) !== '0' || !/^\d{1,64}$/.test(taskId)) throw error('SUBMISSION_UNKNOWN');
  return taskId;
}

export async function pollLux3d(config: ProviderConfig, id: string): Promise<RemoteModelStatus> {
  if (!/^\d{1,64}$/.test(id)) throw error('INVALID_INPUT');
  const result = await providerRequest(config, '/lux3d/v1/generate/task/get?taskid=' + id, 'poll', undefined, { auth: 'raw' });
  if (String(result.c) !== '0') throw error('PROVIDER_UNAVAILABLE');
  const data = object(result.d);
  switch (data?.status) {
    case 0: return { state: 'pending' };
    case 1: return { state: 'running' };
    case 4: case 6: return { state: 'failed', errorCode: 'PROVIDER_TASK_FAILED' };
    case 3: {
      const urls = Array.isArray(data.outputs) ? data.outputs.map(item => object(item)?.content)
        .filter(value => typeof value === 'string' && value.startsWith('https://')) : [];
      if (urls.length !== 1) throw error('PROVIDER_INVALID_OUTPUT');
      return { state: 'succeeded', downloadUrl: modelUrl(urls[0]), progress: 100 };
    }
    default: throw error('PROVIDER_STATUS_UNKNOWN');
  }
}
