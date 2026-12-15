import { net } from 'electron';
import { z } from 'zod';
import { presetGenerationModels, type GatewayModel, type ModelInputSupport, type NativeGenerationProvider } from '../shared/generation-profiles';
import { falReturnsModelMesh } from './custom-model-provider';
import { error, object, responseText } from './provider-transport';

// These public catalogs describe the provider, including when the generation endpoint is a proxy.
// Generation credentials belong only to the configured endpoint.
export async function readCatalog(url: string | URL, signal: AbortSignal, limit = 2 * 1024 * 1024) {
  const response = await net.fetch(url.toString(), { signal, redirect: 'error', credentials: 'omit', cache: 'no-cache' });
  if (!response.ok) {
    await response.body?.cancel();
    throw error('PROVIDER_UNAVAILABLE');
  }
  const body = await responseText(response, limit);
  if (!body) throw error('PROVIDER_INVALID_RESPONSE');
  return body;
}

type InputMode = Exclude<ModelInputSupport, 'both'>;
type Entry = { id: string; input: ModelInputSupport };

async function tripoCatalog(signal: AbortSignal): Promise<Entry[]> {
  const doc = await readCatalog('https://developers.tripo3d.ai/en/docs/models-and-versions.md', signal);
  const section = doc.split(/^##\s+/m).find(part => part.split('\n', 1)[0].trim() === '3D Generation Models');
  // Only the first column of the 3D table contains selectable IDs. Retirements are footnotes.
  return Array.from((section ?? '').matchAll(/^\|\s*`([a-z\d][\w.-]*)`\s*\|/gim),
    match => ({ id: match[1], input: 'both' }));
}

const meshyRequest = z.object({ properties: z.object({ ai_model: z.object({
  enum: z.array(z.string().min(1).max(256))
}) }) });
const meshySpec = z.object({ components: z.object({ schemas: z.object({
  TextTo3DRequest: meshyRequest, ImageTo3DRequest: meshyRequest
}) }) });

async function meshyCatalog(signal: AbortSignal): Promise<Entry[]> {
  const doc = await readCatalog('https://docs.meshy.ai/openapi.json', signal);
  const { schemas } = meshySpec.parse(JSON.parse(doc)).components;
  return [
    ...schemas.TextTo3DRequest.properties.ai_model.enum.map(id => ({ id, input: 'text' as const })),
    ...schemas.ImageTo3DRequest.properties.ai_model.enum.map(id => ({ id, input: 'image' as const }))
  ];
}

function field(value: unknown, ...keys: string[]) {
  for (const key of keys) value = object(value)?.[key];
  return value;
}

// Some categories include editing and multiview endpoints. Match the submitted input and the output the adapter reads.
function acceptsFalModel(id: string, spec: unknown, mode: InputMode, outputKind: string) {
  const paths = object(field(spec, 'paths'));
  if (!paths) return false;
  const route = paths['/' + id] ? '/' + id : '/fal-ai/' + id;
  const schemas = object(field(spec, 'components', 'schemas'));
  function resolve(schema: unknown) {
    const ref = field(schema, '$ref');
    return typeof ref === 'string' && ref.startsWith('#/components/schemas/')
      ? schemas?.[ref.slice('#/components/schemas/'.length)] : schema;
  }
  const input = resolve(field(paths[route], 'post', 'requestBody', 'content', 'application/json', 'schema'));
  const key = mode === 'text' ? 'prompt' : 'image_url';
  const required = field(input, 'required') ?? [];
  if (!field(input, 'properties', key) || !Array.isArray(required) || required.some(name => name !== key)) return false;
  const output = resolve(field(paths[route + '/requests/{request_id}'], 'get', 'responses', '200', 'content', 'application/json', 'schema'));
  const props = object(field(output, 'properties'));
  if (outputKind !== '3d') {
    if (field(resolve(field(input, 'properties', key)), 'type') !== 'string') return false;
    const file = outputKind === 'image' ? field(resolve(props?.images), 'items') : props?.video;
    return !!field(resolve(file), 'properties', 'url');
  }
  return !!(props?.model_glb || field(resolve(props?.model_urls), 'properties', 'glb') ||
    (falReturnsModelMesh(id) && props?.model_mesh));
}

const falPage = z.object({ models: z.array(z.object({ endpoint_id: z.string(), openapi: z.unknown() })),
  has_more: z.boolean(), next_cursor: z.string().nullable() });

export async function falCatalogPage(mode: InputMode, signal: AbortSignal, outputKind: '3d' | 'image' | 'video', cursor?: string) {
  const url = new URL('https://api.fal.ai/v1/models');
  url.search = new URLSearchParams({ category: mode + '-to-' + outputKind, status: 'active', limit: '10', expand: 'openapi-3.0' }).toString();
  if (cursor) url.searchParams.set('cursor', cursor);
  const page = falPage.parse(JSON.parse(await readCatalog(url, signal)));
  if (page.has_more && (!page.next_cursor || page.next_cursor === cursor)) throw error('PROVIDER_INVALID_RESPONSE');
  const models = page.models.filter(model => acceptsFalModel(model.endpoint_id, model.openapi, mode, outputKind))
    .map(model => ({ id: model.endpoint_id, input: mode }));
  return { models, nextCursor: page.has_more ? page.next_cursor : null };
}

async function falCatalog(mode: InputMode, signal: AbortSignal): Promise<Entry[]> {
  const models: Entry[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await falCatalogPage(mode, signal, '3d', cursor);
    models.push(...page.models);
    if (!page.nextCursor) return models;
    cursor = page.nextCursor;
    if (cursors.has(cursor)) throw error('PROVIDER_INVALID_RESPONSE');
    cursors.add(cursor);
  }
}

export async function listNativeGenerationModels(provider: NativeGenerationProvider): Promise<GatewayModel[]> {
  const signal = AbortSignal.timeout(provider === 'Fal.ai' ? 60_000 : 20_000);
  let entries: Entry[];
  switch (provider) {
    case '火山方舟': return presetGenerationModels(provider);
    case 'Tripo': entries = await tripoCatalog(signal); break;
    case 'Meshy': entries = await meshyCatalog(signal); break;
    case 'Fal.ai': entries = (await Promise.all([falCatalog('text', signal), falCatalog('image', signal)])).flat(); break;
    default: throw error('INVALID_PROVIDER_CONFIG');
  }
  if (!entries.length) throw error('PROVIDER_INVALID_RESPONSE');
  const models = new Map<string, GatewayModel>();
  for (const { id, input } of entries) {
    const previous = models.get(id);
    models.set(id, { id, output: '3d', input: previous && previous.input !== input ? 'both' : input });
  }
  return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
}
