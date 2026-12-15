import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { mediaChanges, mediaModels, mediaPresets, mediaModelId, mediaRequest, mediaProfileFields, mediaSelection, type MediaProvider, type MediaKind, type MediaProfile, type MediaRequest } from '../shared/media-generation';
import { mediaCatalog, type CatalogModel } from './media-catalog';
import { GenerationJournal } from './generation-journal';
import { platformSecrets } from './generation-profiles';
import { pollMedia, saveMedia, submitMedia } from './media-provider';
import { ModelGenerationError } from '../shared/model-generation';
import { error } from './provider-transport';

const profile = mediaProfileFields.extend({ enabled: z.boolean(), imageOnlyModels: z.array(mediaModelId).optional(), sealedKey: z.string().optional() });
const job = mediaSelection.extend({
  requestId: z.uuid(), fingerprint: z.string(), model: z.string(), key: z.string().optional(),
  status: z.enum(['submitting', 'pending', 'downloading', 'completed', 'failed', 'submission_unknown']),
  remote: z.object({ id: z.string(), path: z.string() }).optional(),
  output: z.string().optional(), path: z.string().optional(), reason: z.string().optional()
});
type Job = z.infer<typeof job>;
const settings = z.array(profile);
const history = z.array(job);

export class MediaGeneration {
  private readonly settings: GenerationJournal<z.infer<typeof settings>>;
  private readonly history: GenerationJournal<Job[]>;
  private readonly catalogs = new Map<string, Map<string, CatalogModel>>();
  private readonly busy = new Set<string>();

  constructor(directory: string, private readonly folders: Record<MediaKind, string>, private readonly secrets = platformSecrets) {
    this.settings = new GenerationJournal(join(directory, 'profiles.json'), value => settings.parse(value), () => []);
    this.history = new GenerationJournal(join(directory, 'tasks.json'), value => history.parse(value), () => []);
  }

  async listModels(kind: MediaKind, provider: MediaProvider, key?: string, cursor?: string) {
    mediaSelection.parse({ kind, provider });
    if (provider === '火山方舟' && !key) {
      const profile = (await this.settings.read()).find(p => p.provider === provider && p.kind === kind);
      if (profile?.sealedKey) key = this.secrets.open(profile.sealedKey);
    }
    z.string().min(1).max(1024).optional().parse(cursor);
    const { models: entries, nextCursor } = await mediaCatalog(kind, provider, key, cursor);
    const valid = entries.filter(m => mediaModelId.safeParse(m.id).success);
    const cacheKey = provider + ':' + kind;
    const cache = this.catalogs.get(cacheKey) ?? new Map<string, CatalogModel>();
    for (const model of valid) cache.set(model.id, model);
    this.catalogs.set(cacheKey, cache);
    return { models: [...new Set(valid.map(m => m.id))].sort(), nextCursor };
  }

  async profiles(): Promise<MediaProfile[]> {
    return (await this.settings.read()).map(({ kind, provider, enabled, sealedKey, name, vendor, models }) => ({
      kind, provider, enabled, hasKey: !!sealedKey, name: name ?? provider, vendor: vendor ?? provider, models: models ?? [mediaModels[provider][kind]]
    }));
  }

  async saveProfiles(raw: unknown) {
    const changes = mediaChanges.parse(raw);
    await this.settings.update(profiles => {
      for (const change of changes) {
        const { kind, provider, enabled, key } = change;
        const existing = profiles.find(item => item.kind === kind && item.provider === provider);
        const sealedKey = key ? this.secrets.seal(key) : existing?.sealedKey;
        if (enabled && !sealedKey) throw error('API_KEY_REQUIRED');
        const name = change.name ?? existing?.name ?? provider;
        const vendor = change.vendor ?? existing?.vendor ?? provider;
        const models = [...new Set(change.models ?? existing?.models ?? [mediaModels[provider][kind]])];
        const catalog = this.catalogs.get(provider + ':' + kind);
        const known = new Set<string>([...mediaPresets[provider][kind], ...(existing?.models ?? [])]);
        if (models.some(id => !known.has(id) && !catalog?.has(id)) || (enabled && (!models.length || !name)))
          throw error('INVALID_PROVIDER_CONFIG');
        const imageOnlyModels = models.filter(id => catalog?.has(id) ? catalog.get(id)?.imageOnlyOutput : existing?.imageOnlyModels?.includes(id));
        const saved = { kind, provider, enabled, sealedKey, name, vendor, models, imageOnlyModels };
        if (existing) Object.assign(existing, saved);
        else profiles.push(saved);
      }
    });
    return this.profiles();
  }

  async listApis() {
    return (await this.profiles()).filter(p => p.enabled && p.hasKey).flatMap(({ kind, provider, name, models }) =>
      models.map(model => ({ kind, provider, model, ...(name !== provider ? { name } : {}) })));
  }

  private receipt(task: Job) {
    const { requestId, provider, model, kind, path, reason } = task;
    const status = task.status === 'submitting' && !this.busy.has(requestId) ? 'submission_unknown' : task.status;
    return { requestId, provider, model, kind, status, path, reason };
  }

  async start(raw: MediaRequest) {
    const input = mediaRequest.parse(raw);
    const { provider, kind, requestId } = input;
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const profiles = await this.settings.read();
    const reservation = await this.history.update(tasks => {
      const prior = tasks.find(t => t.requestId === requestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw error('REQUEST_CONFLICT');
        return { task: prior, created: false };
      }
      const config = profiles.find(p => p.provider === provider && p.kind === kind);
      if (!config?.enabled || !config.sealedKey || config.models?.length === 0) throw error('PROFILE_DISABLED');
      const selected = config.models ?? [mediaModels[provider][kind]];
      const model = input.model ?? selected[0];
      if (!selected.includes(model)) throw error('MODEL_NOT_ENABLED');
      const task: Job = { requestId, fingerprint, provider, kind, model, key: config.sealedKey, status: 'submitting' };
      tasks.push(task);
      return { task, created: true, imageOnly: config.imageOnlyModels?.includes(model) };
    });
    if (reservation.created) {
      this.busy.add(requestId);
      void this.submit(input, reservation.task, reservation.imageOnly).catch(() => undefined).finally(() => this.busy.delete(requestId));
    }
    return this.receipt(reservation.task);
  }

  private patch(id: string, changes: Partial<Job>) {
    return this.history.update(tasks => Object.assign(tasks.find(t => t.requestId === id)!, changes));
  }

  private async submit(input: MediaRequest, task: Job, imageOnly = false) {
    try {
      const result = await submitMedia({ ...input, model: task.model }, this.secrets.open(task.key!), imageOnly);
      if ('remote' in result) await this.patch(task.requestId, { remote: result.remote, status: 'pending' });
      else await this.patch(task.requestId, { output: this.secrets.seal(JSON.stringify(result.output)), status: 'downloading' });
    } catch (failure) {
      const reason = failure instanceof ModelGenerationError ? failure.code : 'SUBMISSION_UNKNOWN';
      await this.patch(task.requestId, { status: reason === 'SUBMISSION_UNKNOWN' ? 'submission_unknown' : 'failed', reason, key: undefined });
    }
  }

  async get(id: string) {
    const task = (await this.history.read()).find(t => t.requestId === id);
    if (!task) throw error('TASK_NOT_FOUND');
    if (this.busy.has(id) || !['pending', 'downloading'].includes(task.status)) return this.receipt(task);
    this.busy.add(id);
    try {
      const key = this.secrets.open(task.key!);
      const output = task.output ? JSON.parse(this.secrets.open(task.output)) : await pollMedia(task, key, task.remote!);
      if (!output) return this.receipt(task);
      const path = await saveMedia(this.folders[task.kind], task, output, key, task.remote);
      return this.receipt(await this.patch(id, { path, status: 'completed', output: undefined, key: undefined, reason: undefined }));
    } catch (failure) {
      const reason = failure instanceof ModelGenerationError ? failure.code : 'MEDIA_DELIVERY_UNAVAILABLE';
      if (['PROVIDER_TASK_FAILED', 'PROVIDER_TASK_NOT_FOUND', 'PROVIDER_INVALID_OUTPUT', 'FILE_TOO_LARGE'].includes(reason))
        return this.receipt(await this.patch(id, { status: 'failed', key: undefined, output: undefined, reason }));
      return { ...this.receipt(task), reason };
    } finally { this.busy.delete(id); }
  }
}
