import { z } from 'zod';
import { mediaEndpoints, type MediaKind, type MediaProvider } from '../shared/media-generation';
import { falCatalogPage, readCatalog } from './native-model-catalog';
import { error, providerRequest } from './provider-transport';

const modalities = z.object({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()) });
const arkModel = z.object({ id: z.string(), domain: z.string(), modalities: modalities.nullish() });
const imageModel = z.object({ id: z.string(), architecture: modalities });
const videoModel = z.object({
  id: z.string(), input_modalities: z.array(z.object({ type: z.string() })), required_input_modalities: z.array(z.string()).nullish(),
  supported_tasks: z.array(z.string()).nullish()
});

export type CatalogModel = { id: string; imageOnlyOutput?: boolean };
export async function mediaCatalog(kind: MediaKind, provider: MediaProvider, key?: string, cursor?: string): Promise<{ models: CatalogModel[]; nextCursor: string | null }> {
  const signal = AbortSignal.timeout(120000);
  if (provider === 'Fal.ai') return falCatalogPage('text', signal, kind, cursor);
  const models = await listProviderModels(kind, provider, signal, key);
  return { models, nextCursor: null };
}

async function listProviderModels(kind: MediaKind, provider: MediaProvider, signal: AbortSignal, key?: string): Promise<CatalogModel[]> {
  if (provider === '火山方舟') {
    if (!key) throw error('API_KEY_REQUIRED');
    const data = await providerRequest({ endpoint: mediaEndpoints[provider], apiKey: key }, '/models', 'list', undefined,
      { maxResponseBytes: 8 * 1024 * 1024 });
    const domain = kind === 'image' ? 'ImageGeneration' : 'VideoGeneration';
    return z.array(arkModel).parse(data.data).filter(m => m.domain === domain && m.modalities?.input_modalities.includes('text')
      && m.modalities.output_modalities.includes(kind) && !/(?:^|-)(?:i2v|edit)(?:-|$)/i.test(m.id)).map(({ id }) => ({ id }));
  }
  const path = kind === 'image' ? '/models?output_modalities=image' : '/videos/models';
  const json = JSON.parse(await readCatalog(mediaEndpoints.OpenRouter + path, signal, 16 * 1024 * 1024));
  if (kind === 'image') return z.array(imageModel).parse(json.data)
    .filter(m => m.architecture.input_modalities.includes('text') && m.architecture.output_modalities.includes('image'))
    .map(m => ({ id: m.id, imageOnlyOutput: !m.architecture.output_modalities.includes('text') }));
  return z.array(videoModel).parse(json.data).filter(m => m.input_modalities.some(v => v.type === 'text')
    && !m.required_input_modalities?.some(v => v !== 'text') && (!m.supported_tasks?.length || m.supported_tasks.includes('generate')))
    .map(({ id }) => ({ id }));
}
