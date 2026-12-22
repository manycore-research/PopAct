import sharp from 'sharp';
import { imageDataUrl, type ModelSource } from './model-source';
import { error, identifier, modelUrl, object, providerRequest, type ProviderConfig, type RemoteModelStatus } from './provider-transport';

const tasksPath = '/contents/generations/tasks';

export async function submitArk(config: ProviderConfig, image: Extract<ModelSource, { mode: 'image' }>) {
  if (image.additional?.length) throw error('INVALID_IMAGE');
  const { width, height } = await sharp(image.bytes).metadata().catch(() => { throw error('INVALID_IMAGE'); });
  if (Math.min(width, height) < 300 || Math.max(width, height) > 6000 || width / height < 0.4 || width / height > 2.5)
    throw error('INVALID_IMAGE');
  const data = await providerRequest(config, tasksPath, 'submit', JSON.stringify({
    model: config.model, file_format: 'glb', content: [{ type: 'image_url', image_url: { url: imageDataUrl(image) } }]
  }));
  if (!identifier(data.id)) throw error('SUBMISSION_UNKNOWN');
  return { upstreamId: data.id };
}

export async function pollArk(config: ProviderConfig, id: string): Promise<RemoteModelStatus> {
  const task = await providerRequest(config, tasksPath + '/' + id, 'poll');
  if (task.id !== id) throw error('PROVIDER_INVALID_RESPONSE');
  switch (task.status) {
    case 'queued': return { state: 'pending' };
    case 'running': return { state: 'running' };
    case 'succeeded': return { state: 'succeeded', downloadUrl: modelUrl(object(task.content)?.file_url), archive: 'zip', progress: 100 };
    case 'cancelled':
    case 'failed': return { state: 'failed', errorCode: 'PROVIDER_TASK_FAILED' };
    default: throw error('PROVIDER_STATUS_UNKNOWN');
  }
}
