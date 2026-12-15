import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { mediaKind, type MediaKind } from '../shared/media-generation';
import { officialCatalog, officialSettingChange, officialSettings, type OfficialInput } from '../shared/official-media';
import { GenerationJournal } from './generation-journal';

const quoteSchema = z.object({
  quote_id: z.string().min(1), expires_at: z.iso.datetime({ offset: true }), resolved: z.record(z.string(), z.unknown()),
  charge: z.object({ unit: z.literal('ARC'), amount: z.union([z.string().regex(/^\d+(?:\.\d+)?$/), z.number().nonnegative()]), price_type: z.string() })
});
export type MediaQuote = z.infer<typeof quoteSchema>;
const taskSchema = z.looseObject({
  task_id: z.string().regex(/^[a-zA-Z0-9_-]+$/), status: z.string(), poll_after_ms: z.number().nonnegative().optional(),
  charge: z.looseObject({ status: z.string() }).optional(),
  outputs: z.array(z.object({ kind: mediaKind, download_url: z.url() })).optional()
});
const mediaReference = z.object({ media_id: z.string() });
const registeredMaterials = z.object({ source_video: mediaReference.optional(), assets: z.array(mediaReference.extend({ role: z.string() })) });
const recordSchema = z.object({
  requestId: z.uuid(), outputId: z.uuid(), fingerprint: z.string(), prompt: z.string(), kind: mediaKind, projectId: z.string().optional(),
  quote: quoteSchema, materials: registeredMaterials, modelId: z.string(), needsQuote: z.boolean().optional(), approved: z.boolean(), task: taskSchema.optional(), nextPoll: z.number().optional(), path: z.string().optional()
});
type MediaJob = z.infer<typeof recordSchema>;
type Account = { account: string; siteKey: string };
export type MediaFiles = z.infer<typeof registeredMaterials>;
export interface OfficialMediaDependencies {
  owner(): Account | undefined;
  request(scope: Account, path: string, body?: unknown): Promise<Response>;
  materials(scope: Account, input: OfficialInput, model: z.infer<typeof officialCatalog>['items'][number]): Promise<MediaFiles>;
  approve(scope: Account, prompt: string, quote: MediaQuote): Promise<boolean>;
  deliver(scope: Account, job: MediaJob, url: string): Promise<string>;
}

export class OfficialMediaError extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: unknown) {
    super(code + ' (HTTP ' + status + ') ' + JSON.stringify(details ?? {}));
  }
}
export async function mediaResponse(response: Response) {
  const body = await response.json().catch(() => undefined);
  if (response.ok && !body) throw new Error('INVALID_OFFICIAL_MEDIA_RESPONSE');
  if (!response.ok) throw new OfficialMediaError(response.status, body?.error?.code ?? 'OFFICIAL_MEDIA_FAILED', body?.error?.details);
  return body;
}
export class OfficialMediaGeneration {
  private readonly settings;
  private readonly journals = new Map<string, GenerationJournal<MediaJob[]>>();
  private readonly busy = new Map<string, { operation: string; promise: Promise<unknown> }>();

  constructor(private readonly directory: string, private readonly io: OfficialMediaDependencies) {
    this.settings = new GenerationJournal(join(directory, 'settings.json'), value => officialSettings.parse(value),
      () => ({ image: { enabled: false, model: null }, video: { enabled: false, model: null } }));
  }
  preferences() { return this.settings.read(); }
  save(raw: unknown) {
    const { kind, enabled, model } = officialSettingChange.parse(raw);
    return this.settings.update(settings => { settings[kind] = { enabled, model }; return settings; });
  }
  private scope() {
    const owner = this.io.owner();
    if (!owner) throw new Error('SIGN_IN_REQUIRED');
    return owner;
  }
  private journal(scope: Account) {
    const key = createHash('sha256').update(JSON.stringify(scope)).digest('hex');
    let journal = this.journals.get(key);
    if (!journal) {
      journal = new GenerationJournal<MediaJob[]>(join(this.directory, key + '.json'), value => recordSchema.array().parse(value), () => []);
      this.journals.set(key, journal);
    }
    return journal;
  }
  private async call(scope: Account, path: string, body?: unknown) {
    const result = await mediaResponse(await this.io.request(scope, path, body));
    const current = this.io.owner();
    if (!current || current.siteKey !== scope.siteKey || current.account !== scope.account) throw new Error('SIGN_IN_REQUIRED');
    return result;
  }
  async catalog(kind: MediaKind, scope = this.scope()) {
    return officialCatalog.parse(await this.call(scope, 'models?kind=' + mediaKind.parse(kind)));
  }
  async list() {
    const scope = this.io.owner();
    if (!scope) return [];
    const settings = await this.preferences();
    const groups = await Promise.all(mediaKind.options.filter(kind => settings[kind].enabled).map(async kind => {
      let catalog;
      try { catalog = await this.catalog(kind, scope); }
      catch (error) {
        return [{ kind, provider: 'LuxReal', available: false,
          error: error instanceof OfficialMediaError ? error.code : 'CATALOG_UNAVAILABLE' }];
      }
      return catalog.items.map(item => ({ ...item, kind, provider: 'LuxReal', available: true, model: item.model_id,
        default: item.model_id === (settings[kind].model ?? catalog.default_model_id) }));
    }));
    return groups.flat<unknown[]>();
  }
  async has(id: string) {
    const scope = this.io.owner();
    return !!scope && (await this.journal(scope).read()).some(job => job.requestId === id);
  }
  private run(scope: Account, id: string, operation: string, work: () => Promise<unknown>): Promise<unknown> {
    const key = JSON.stringify([scope, id]);
    const active = this.busy.get(key);
    if (active) {
      if (active.operation === operation) return active.promise;
      return active.promise.catch(() => undefined).then(() => this.run(scope, id, operation, work));
    }
    const promise = work().then(result => {
      const current = this.scope();
      if (scope.account !== current.account || scope.siteKey !== current.siteKey) throw new Error('SIGN_IN_REQUIRED');
      return result;
    }).finally(() => this.busy.delete(key));
    this.busy.set(key, { operation, promise });
    return promise;
  }
  start(input: OfficialInput) {
    const scope = this.scope();
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return this.run(scope, input.requestId, fingerprint, async () => {
      const journal = this.journal(scope);
      const previous = (await journal.read()).find(job => job.requestId === input.requestId);
      if (previous && previous.fingerprint !== fingerprint) throw new Error('REQUEST_CONFLICT');
      if (previous?.approved) return this.advance(scope, previous);
      const setting = (await this.preferences())[input.kind];
      if (!setting.enabled) throw new Error('PROFILE_DISABLED');
      let job = previous;
      if (!job || job.needsQuote || Date.parse(job.quote.expires_at) <= Date.now()) {
        const catalog = await this.catalog(input.kind, scope);
        const model = catalog.items.find(item => item.model_id === (job?.modelId ?? input.model ?? setting.model ?? catalog.default_model_id));
        if (!model) throw new Error('MODEL_NOT_AVAILABLE');
        const materials = job?.materials ?? await this.io.materials(scope, input, model);
        const { kind, prompt, aspect_ratio, resolution, duration, quality } = input;
        const quote = quoteSchema.parse(await this.call(scope, 'quotes', { kind, prompt, model_id: model.model_id, aspect_ratio, resolution,
          duration, quality, ...materials }));
        job = { requestId: input.requestId, outputId: randomUUID(), kind, prompt, fingerprint, quote, materials, modelId: model.model_id, approved: false, projectId: input.importToProject };
        const reserved = job;
        await journal.update(jobs => {
          const index = jobs.findIndex(j => j.requestId === reserved.requestId);
          if (index < 0) jobs.push(reserved);
          else jobs[index] = reserved;
        });
      }
      return { requestId: input.requestId, provider: 'LuxReal', status: 'quoted', quote: job.quote };
    });
  }
  submit(id: string, quoteId: string) {
    const scope = this.scope();
    return this.run(scope, id, 'submit:' + quoteId, async () => {
      const job = (await this.journal(scope).read()).find(item => item.requestId === id);
      if (!job || job.needsQuote || job.quote.quote_id !== quoteId) throw new Error('QUOTE_NOT_FOUND');
      if (job.approved) return this.advance(scope, job);
      const canSubmit = async () => {
        if (Date.parse(job.quote.expires_at) <= Date.now()) throw new Error('QUOTE_EXPIRED');
        if (!(await this.preferences())[job.kind].enabled) throw new Error('PROFILE_DISABLED');
      };
      await canSubmit();
      if (!await this.io.approve(scope, job.prompt, job.quote)) return { requestId: id, status: 'cancelled' };
      await canSubmit();
      await this.patch(scope, job, { approved: true });
      return this.advance(scope, { ...job, approved: true });
    });
  }
  get(id: string) {
    const scope = this.scope();
    return this.run(scope, id, 'get', async () => {
      const job = (await this.journal(scope).read()).find(j => j.requestId === id);
      if (!job) throw new Error('TASK_NOT_FOUND');
      if (job.needsQuote) return { requestId: id, status: 'requote_required' };
      if (!job.approved) return { requestId: id, status: 'awaiting_confirmation', quote: job.quote };
      return this.advance(scope, job);
    });
  }
  private patch(scope: Account, job: MediaJob, changes: Partial<MediaJob>) {
    return this.journal(scope).update(jobs => Object.assign(jobs.find(j => j.requestId === job.requestId)!, changes));
  }
  private async advance(scope: Account, job: MediaJob) {
    let task = job.task;
    if (!task) {
      try {
        task = taskSchema.parse(await this.call(scope, 'tasks', { quote_id: job.quote.quote_id }));
      } catch (error) {
        if (error instanceof OfficialMediaError && ['PRICE_CHANGED', 'QUOTE_EXPIRED'].includes(error.code))
          await this.patch(scope, job, { approved: false, needsQuote: true });
        throw error;
      }
    } else if (Date.now() >= (job.nextPoll ?? 0) && (!['failed', 'cancelled', 'succeeded', 'timed_out'].includes(task.status) ||
      task.charge?.status === 'settling')) {
      const updated = taskSchema.parse(await this.call(scope, 'tasks/' + task.task_id));
      if (updated.task_id !== task.task_id) throw new Error('INVALID_MEDIA_TASK');
      task = updated;
    }
    if (task !== job.task) await this.patch(scope, job, { task, nextPoll: Date.now() + (task.poll_after_ms ?? 3000) });
    let path = job.path;
    if (task.status === 'succeeded' && !path) {
      const output = task.outputs?.find(item => item.kind === job.kind);
      if (!output) throw new Error('MISSING_MEDIA_OUTPUT');
      try { path = await this.io.deliver(scope, job, output.download_url); }
      catch (error) {
        if (error instanceof Error && error.message === 'SIGN_IN_REQUIRED') throw error;
        return { ...task, requestId: job.requestId, provider: 'LuxReal', delivery_status: 'retryable',
          delivery_error: error instanceof Error ? error.message : 'MEDIA_DELIVERY_UNAVAILABLE' };
      }
      await this.patch(scope, job, { path });
    }
    return { requestId: job.requestId, provider: 'LuxReal', ...task, path };
  }
}
