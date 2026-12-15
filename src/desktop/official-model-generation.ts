import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import type { OfficialGenerationSettings } from '../shared/official-generation';
import type { GeneratingAsset } from '../shared/model-library';
import { ModelGenerationError, maxModelImageBytes, maxOfficialModelImages, modelBusId, officialModelImageUrl,
  type ModelGenerateInput, type ModelQuoteInput, type ModelGenerationTask, type ModelGenerationProvider, type ModelStartResult,
  type QuoteRouting } from '../shared/model-generation';
import type { LuxRealSession } from '../shared/session';
import { OfficialGenerationStore, type OfficialGenerationIntent } from './official-generation-store';
import { clearInterruptedDownloads, downloadModelGlb } from './model-download';
import type { PickedModelImage } from './model-image-input';
import type { DesktopModelLibrary } from './model-library';
import { validateModelImage } from './model-source';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const amount = z.number().int().nonnegative().safe();
const optionalPrice = amount.nullish().transform(value => value ?? null);
const settingsSchema = z.object({ available: z.boolean(), textPrice: optionalPrice, imagePrice: optionalPrice,
  availableCredit: optionalPrice, downloadHosts: z.array(z.string()).default([]) });
const quoteSchema = z.object({ quoteId: id, amount, availableCredit: amount, mode: z.enum(['text', 'image']), expiresAt: z.number().int().positive() });
const statusSchema = z.object({ taskId: id, generationState: z.enum(['PENDING','RUNNING','SUCCEEDED','FAILED','SUBMISSION_UNKNOWN']).optional(),
  busId: modelBusId.optional().catch(undefined),
  settlementState: z.enum(['NONE','PENDING','FROZEN','COMMITTED','RELEASED','REVIEW']).optional(),
  deliveryState: z.enum(['PENDING','AVAILABLE','EXPIRED','FAILED']).optional(), artifactId: z.string().regex(/^[0-9a-f]{64}$/i).optional(),
  downloadUrl: z.string().optional(),
  byteLength: amount.optional(), errorCode: z.string().regex(/^[A-Z0-9_]{1,64}$/).optional(),
  terminal: z.boolean().optional(), pollAfterMs: z.number().int().positive().optional() });
type Status = z.infer<typeof statusSchema>;
const errors: Record<string, string> = {
  SIGN_IN_REQUIRED: 'Sign in to PopAct with LuxReal.',
  CUSTOM_SOURCE: 'Enable the official 3D generation service in PopAct.', QUOTE_EXPIRED: 'Request a new quote.',
  INSUFFICIENT_CREDIT: 'There are insufficient personal credits.', REQUEST_CONFLICT: 'The request identifier was used for different input.',
  SUBMISSION_UNKNOWN: 'Recover this request using its original request identifier.', TASK_NOT_FOUND: 'The requested task was not found.',
  PRICE_UNAVAILABLE: 'The selected G1 price is unavailable.', DOWNLOAD_EXPIRED: 'The download address expired.',
  SERVICE_UNAVAILABLE: 'The official G1 service is unavailable.', INVALID_INPUT: 'The G1 input is invalid.',
  UNSUPPORTED_INPUT_MODE: 'Official image-to-3D is unavailable on this site.',
  IMAGE_EXPIRED: 'Upload the reference images again and request a new quote.', INPUT_EXPIRED: 'Request a new quote.',
  INVALID_IMAGE: 'Choose 1–32 supported reference images up to 20 MB in total.',
  INVALID_IMAGE_REFERENCE: 'Select reference images for LuxReal or pass them as attachments.',
  IMAGE_UPLOAD_FAILED: 'The reference images could not be uploaded. Try again.',
  ACCOUNT_ISSUE: 'Verify your personal wallet in LuxReal.'
};
function failure(code: string) { return new ModelGenerationError(code, errors[code] ?? 'The G1 operation could not be completed.'); }
const expirationCodes = ['QUOTE_EXPIRED', 'IMAGE_EXPIRED', 'INPUT_EXPIRED'];
function requote(code: string, requestId: string) {
  return new ModelGenerationError(code, 'Request a new quote with a new request ID.', { requestId, requote: true });
}
function submissionUnknown(requestId: string) {
  return new ModelGenerationError('SUBMISSION_UNKNOWN', errors.SUBMISSION_UNKNOWN, { requestId });
}
type Login = { read(signal?: AbortSignal): Promise<LuxRealSession | undefined>; modelGenerationRequest(path: string, init: RequestInit): Promise<Response> };
type Context = { user: string; epoch: number };
const imageUploadConcurrency = 4;

function prepareText(value: string) {
  const prompt = z.string().trim().min(1).max(4000).parse(value);
  return { name: prompt.slice(0, 100), body: { mode: 'text' as const, prompt } };
}

function shouldPoll(task: OfficialGenerationIntent) {
  if (task.report) return true;
  if (task.generationState === 'REJECTED') return false;
  if (task.remoteTerminal !== undefined) {
    if (!task.remoteTerminal) return true;
    // A finished order can still have a local download or a temporary delivery failure to recover.
    return task.localState !== 'STORED' && (task.deliveryState === 'AVAILABLE' ||
      task.deliveryState === 'PENDING' && task.settlementState === 'COMMITTED');
  }
  // Journals and status responses written before VAS exposed its terminal state.
  if (task.localState === 'EXPIRED' ||
      task.generationState === 'FAILED' && ['NONE', 'RELEASED', 'REVIEW'].includes(task.settlementState ?? '')) return false;
  return !(task.localState === 'STORED' && task.settlementState === 'COMMITTED');
}

function remoteStatus(status: Status) {
  return { ...(status.busId && { busId: status.busId }), remoteTerminal: status.terminal, settlementState: status.settlementState,
    deliveryState: status.deliveryState, reason: status.errorCode };
}
const recommendedModel = { source: 'official', provider: 'luxreal', billing: 'luxreal_credits', model: 'lux3d-g1' } as const;
function visible(task: OfficialGenerationIntent): ModelGenerationTask {
  const { taskId, requestId, targetProjectId, generationState, settlementState, deliveryState, localState, localAssetId, reason } = task;
  const pollAfterMs = shouldPoll(task) ? Math.max(1000, task.nextPoll - Date.now()) : undefined;
  return { ...recommendedModel, busId: task.busId, taskId, requestId, targetProjectId, generationState, settlementState, deliveryState, localState, localAssetId, reason, pollAfterMs };
}

export class OfficialModelGenerationProvider implements ModelGenerationProvider {
  private readonly store: OfficialGenerationStore;
  private readonly work = new Map<string, Promise<ModelGenerationTask>>();
  private readonly submitting = new Map<string, { fingerprint: string; result: Promise<ModelGenerationTask> }>();
  private timer?: NodeJS.Timeout;
  private downloadsReady?: Promise<void>;
  private running = false;
  private polling = false;
  private epoch = 0;
  private switchingAccount = false;

  constructor(private readonly directory: string, private readonly environment: string,
    private readonly login: Login, private readonly refreshCredit: (session: LuxRealSession) => void,
    private readonly activeProject: () => Promise<string | undefined>, private readonly library: DesktopModelLibrary,
    private readonly isEnabled: () => Promise<boolean>, private readonly assetsChanged?: () => void,
    private readonly pickImages?: (signal: AbortSignal) => Promise<PickedModelImage[]>,
    private readonly uploadImage?: (image: PickedModelImage, account: string, signal: AbortSignal) => Promise<string>) {
    this.store = new OfficialGenerationStore(join(directory, 'journal-' + environment + '.json'));
  }
  async start() {
    this.running = true;
    this.downloadsReady ??= clearInterruptedDownloads(join(this.directory, 'downloads', this.environment));
    await this.downloadsReady;
    if (!this.running) return;
    this.timer ??= setInterval(() => void this.poll(), 5000);
    void this.poll();
  }
  async changeAccount<T>(operation: () => Promise<T>): Promise<T> {
    this.epoch++;
    this.switchingAccount = true;
    try { return await operation(); }
    finally { this.switchingAccount = false; }
  }
  stop() {
    this.running = false;
    this.epoch++;
    clearInterval(this.timer);
    this.timer = undefined;
  }
  private assetGeneration(task: OfficialGenerationIntent) {
    const key = JSON.stringify([this.environment, task.user, task.requestId]);
    return { id: 'g1-task-' + createHash('sha256').update(key).digest('hex'), startedAt: task.startedAt, provider: 'Lux3D',
      ...(task.busId && { busId: task.busId }) };
  }
  async listTasks(user: string) {
    const { intents } = await this.store.read();
    return intents.filter(task => task.user === user).map(task => ({
      ...visible(task), name: task.name, startedAt: task.startedAt
    }));
  }
  async listGeneratingAssets(user: string): Promise<GeneratingAsset[]> {
    const { intents } = await this.store.read();
    return intents.filter(task => task.user === user && task.localState !== 'STORED').map(task => {
      let phase: GeneratingAsset['phase'];
      if (task.generationState === 'FAILED' || task.generationState === 'REJECTED') phase = 'failed';
      else if (task.localState === 'EXPIRED' || task.deliveryState === 'EXPIRED') phase = 'expired';
      else if (task.deliveryState === 'FAILED' || !shouldPoll(task)) phase = 'importFailed';
      else if (task.localState === 'RETRY' && task.reason) phase = 'retrying';
      else if (task.deliveryState === 'AVAILABLE') phase = 'importing';
      else if (task.generationState === 'SUCCEEDED') phase = 'awaitingDownload';
      else if (task.generationState === 'SUBMISSION_UNKNOWN') phase = this.submitting.has(user + '/' + task.requestId) ? 'submitting' : 'unconfirmed';
      else phase = task.generationState === 'PENDING' ? 'queued' : 'generating';
      return { ...this.assetGeneration(task), name: task.name, byteLength: task.byteLength,
        expectedAssetId: task.artifactId ? this.assetId(user, task, task.artifactId) : undefined, phase };
    });
  }
  private async context(signal?: AbortSignal): Promise<Context> {
    signal?.throwIfAborted();
    if (this.switchingAccount) throw failure('SIGN_IN_REQUIRED');
    const epoch = this.epoch;
    const account = await this.login.read(signal);
    signal?.throwIfAborted();
    if (!account) throw failure('SIGN_IN_REQUIRED');
    if (this.switchingAccount || this.epoch !== epoch) throw failure('SIGN_IN_REQUIRED');
    return { user: account.id, epoch };
  }
  private checkAccount(ctx: Context) {
    if (this.switchingAccount || this.epoch !== ctx.epoch) throw failure('SIGN_IN_REQUIRED');
  }
  private async request(path: string, method: string, ctx: Context, body?: string,
    signal?: AbortSignal): Promise<unknown> {
    this.checkAccount(ctx);
    signal?.throwIfAborted();
    const headers: Record<string, string> = { Accept: 'application/json', 'X-Studio-Expected-User': ctx.user };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await this.login.modelGenerationRequest(path, { method, headers,
        body, signal });
    } catch {
      signal?.throwIfAborted();
      throw failure('SERVICE_UNAVAILABLE');
    }
    const envelope = await response.json().catch(() => null);
    signal?.throwIfAborted();
    this.checkAccount(ctx);
    if (response.ok && String(envelope?.c) === '0') return envelope.d;
    const codes = [envelope?.d?.errorCode,envelope?.m,envelope?.c];
    const code = codes.find(value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value))
      ?? (response.status === 401 ? 'SIGN_IN_REQUIRED' : 'SERVICE_UNAVAILABLE');
    const details = code === 'INSUFFICIENT_CREDIT' ? {
      amount: amount.safeParse(envelope?.d?.amount).data, availableCredit: amount.safeParse(envelope?.d?.availableCredit).data }
      : envelope?.d?.requote === true ? { requote: true } : undefined;
    throw new ModelGenerationError(code, errors[code] ?? 'The G1 request was declined.', details);
  }
  private async remoteSettings(ctx: Context, signal?: AbortSignal) {
    return settingsSchema.parse(await this.request('/settings', 'GET', ctx, undefined, signal));
  }
  async settings(): Promise<OfficialGenerationSettings> {
    const ctx = await this.context();
    const { downloadHosts: _hosts, ...value } = await this.remoteSettings(ctx);
    return value;
  }
  private async official() {
    if (!await this.isEnabled()) throw failure('CUSTOM_SOURCE');
  }
  async quote(input: ModelQuoteInput, _routing?: QuoteRouting, caller?: AbortSignal) {
    if (input.mode === 'text') {
      await this.official();
      return this.createQuote(await this.context(), prepareText(input.prompt));
    }
    const signal = caller ?? new AbortController().signal;
    await this.official();
    const ctx = await this.context(signal);
    return this.createQuote(ctx, await this.prepareImages(ctx, input, signal), signal);
  }
  private async createQuote(ctx: Context, { name, body }: { name: string; body: { mode: 'text' | 'image' } },
    signal?: AbortSignal) {
    const quote = quoteSchema.parse(await this.request('/quotes', 'POST', ctx, JSON.stringify(body), signal));
    if (quote.mode !== body.mode) throw failure('SERVICE_UNAVAILABLE');
    await this.store.update(state => {
      signal?.throwIfAborted();
      state.quotes = state.quotes.filter(q => q.expiresAt > Date.now() && q.quoteId !== quote.quoteId);
      state.quotes.push({ ...quote, user: ctx.user, name });
    });
    return { ...quote, ...recommendedModel };
  }
  private async prepareImages(ctx: Context, input: Extract<ModelQuoteInput, { mode: 'image' }>, signal: AbortSignal) {
    if (input.imageRef || input.expectedProvider && input.expectedProvider !== 'luxreal' ||
        input.imageRecipe && input.imageRecipe.provider !== 'luxreal') throw failure('INVALID_IMAGE_REFERENCE');
    const settings = await this.remoteSettings(ctx, signal).catch(error => {
      if (error instanceof ModelGenerationError && error.code === 'SERVICE_UNAVAILABLE') return undefined;
      throw error;
    });
    if (!settings?.available || settings.imagePrice === null) throw failure('UNSUPPORTED_INPUT_MODE');
    const links = input.imageUrls ?? (input.imageLink && [input.imageLink.url]);
    const pbr = input.imageRecipe?.enablePbr ?? true;
    if (links) {
      if (input.imageAttachment || input.additionalImages || (input.imageUrls && input.imageLink)
          || !links.length || links.length > maxOfficialModelImages || links.some(url => !officialModelImageUrl.safeParse(url).success))
        throw failure('INVALID_IMAGE_REFERENCE');
      const name = input.imageLink?.name ?? (new URL(links[0]).pathname.split('/').pop() || 'Lux3D G1').slice(0, 100);
      return { name, body: { mode: 'image' as const, imageUrls: links, pbr } };
    }
    const upload = this.uploadImage;
    if (!upload) throw failure('IMAGE_UPLOAD_FAILED');
    if (input.additionalImages?.length && !input.imageAttachment) throw failure('INVALID_IMAGE');
    const images = input.imageAttachment
      ? [input.imageAttachment, ...(input.additionalImages ?? [])].map(({ name, mime, data }) => ({ name, mime, bytes: Buffer.from(data, 'base64') }))
      : await this.pickImages?.(signal);
    signal.throwIfAborted();
    if (!images) throw failure('UNSUPPORTED_INPUT_MODE');
    if (!images.length || images.length > maxOfficialModelImages ||
        images.reduce((total, image) => total + image.bytes.length, 0) > maxModelImageBytes) throw failure('INVALID_IMAGE');
    for (const image of images) validateModelImage(image.bytes, image.mime);

    const imageUrls: string[] = [];
    for (let offset = 0; offset < images.length; offset += imageUploadConcurrency) {
      await this.official();
      const batch = images.slice(offset, offset + imageUploadConcurrency);
      const controller = new AbortController();
      const batchSignal = AbortSignal.any([signal, controller.signal]);
      try {
        this.checkAccount(ctx);
        const urls = await Promise.all(batch.map(image => upload(image, ctx.user, batchSignal)));
        this.checkAccount(ctx);
        if (urls.some(url => !officialModelImageUrl.safeParse(url).success)) throw failure('IMAGE_UPLOAD_FAILED');
        imageUrls.push(...urls);
      } catch (error) {
        controller.abort();
        signal.throwIfAborted();
        if (error instanceof ModelGenerationError && error.code !== 'SERVICE_UNAVAILABLE') throw error;
        throw failure('IMAGE_UPLOAD_FAILED');
      }
    }
    await this.official();
    return { name: images[0].name, body: { mode: 'image' as const, imageUrls, pbr } };
  }
  async resumeStart(requestId: string, quoteId: string): Promise<ModelStartResult> {
    const ctx = await this.context();
    const journal = await this.store.read();
    const task = journal.intents.find(t => t.user === ctx.user && t.requestId === requestId && t.quoteId === quoteId);
    if (task?.taskId) return { status: 'submitted', task: visible(task) };
    if (task?.requote) throw requote(task.reason ?? 'QUOTE_EXPIRED', requestId);
    if (task?.generationState === 'REJECTED' && !expirationCodes.includes(task.reason ?? '')) {
      throw failure(task.reason ?? 'SERVICE_UNAVAILABLE');
    }
    const quote = journal.quotes.find(q => q.user === ctx.user && q.quoteId === quoteId);
    if (task) {
      try {
        const recovered = await this.unique(ctx.user + '/' + requestId, async () => visible(await this.submit(ctx, task, true)));
        return { status: 'submitted', task: recovered };
      } catch (error) {
        if (!(error instanceof ModelGenerationError && error.code === 'TASK_NOT_FOUND')) throw error;
        if (!quote || quote.expiresAt <= Date.now()) throw submissionUnknown(requestId);
      }
    }
    if (!quote || quote.expiresAt <= Date.now()) throw requote('QUOTE_EXPIRED', requestId);
    return { status: 'quoted', quote: { ...recommendedModel, quoteId, profileName: 'LuxReal', mode: quote.mode,
      amount: quote.amount, availableCredit: quote.availableCredit, expiresAt: quote.expiresAt } };
  }
  private async patch(task: OfficialGenerationIntent, update: Partial<OfficialGenerationIntent>) {
    await this.store.update(state => {
      const record = state.intents.find(r => r.user === task.user && r.requestId === task.requestId);
      if (record) Object.assign(record, update);
    });
    this.assetsChanged?.();
    return { ...task, ...update };
  }
  private unique(key: string, action: () => Promise<ModelGenerationTask>) {
    const pending = this.work.get(key);
    if (pending) return pending;
    const op = action().finally(() => this.work.delete(key));
    this.work.set(key, op);
    return op;
  }
  async generate(input: ModelGenerateInput) {
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(input.requestId)) throw failure('INVALID_INPUT');
    const ctx = await this.context();
    const key = ctx.user + '/' + input.requestId;
    const fingerprint = JSON.stringify([input.quoteId, input.targetProjectId ?? null]);
    const duplicate = this.submitting.get(key);
    if (duplicate) {
      if (duplicate.fingerprint !== fingerprint) throw failure('REQUEST_CONFLICT');
      return duplicate.result;
    }
    const result = this.unique(key, async () => {
      const journal = await this.store.read();
      let record = journal.intents.find(i => i.user === ctx.user && i.requestId === input.requestId);
      if (record && (record.quoteId !== input.quoteId || input.targetProjectId && record.targetProjectId !== input.targetProjectId)) throw failure('REQUEST_CONFLICT');
      if (record?.taskId) return visible(record);
      if (record?.requote) throw requote(record.reason ?? 'QUOTE_EXPIRED', input.requestId);
      if (record) {
        try { return visible(await this.submit(ctx, record, true)); }
        catch (error) { if (!(error instanceof ModelGenerationError && error.code === 'TASK_NOT_FOUND')) throw error; }
      }
      await this.official();
      const quote = journal.quotes.find(q => q.quoteId === input.quoteId && q.user === ctx.user);
      if (!quote || quote.expiresAt <= Date.now()) {
        if (record) throw submissionUnknown(input.requestId);
        if (quote) throw requote('QUOTE_EXPIRED', input.requestId);
        throw failure('QUOTE_EXPIRED');
      }
      if (!record) {
        record = { user: ctx.user, ...input, quoteExpiresAt: quote.expiresAt, startedAt: Date.now(),
          targetProjectId: input.targetProjectId ?? await this.activeProject(), name: quote.name,
          generationState: 'SUBMISSION_UNKNOWN', localState: 'PENDING', nextPoll: Date.now() + 10_000 };
        const initial = record;
        await this.store.update(s => { s.intents.push(initial); });
        this.assetsChanged?.();
      }
      return visible(await this.submit(ctx, record, false));
    });
    this.submitting.set(key, { fingerprint, result });
    try { return await result; }
    finally { this.submitting.delete(key); this.assetsChanged?.(); }
  }
  private async submit(ctx: Context, task: OfficialGenerationIntent, recoverOnly: boolean): Promise<OfficialGenerationIntent> {
    // Selection can change while the new intent is being persisted. Recoveries stay bound to the original provider.
    if (!recoverOnly) await this.official();
    try {
      const status = statusSchema.parse(await this.request('/tasks', 'POST', ctx,
        JSON.stringify({ requestId: task.requestId, quoteId: task.quoteId, recoverOnly })));
      return await this.patch(task, { ...remoteStatus(status), taskId: status.taskId,
        generationState: status.generationState ?? 'PENDING',
        localState: status.deliveryState === 'EXPIRED' ? 'EXPIRED' : task.localState, nextPoll: Date.now() });
    } catch (error) {
      if (error instanceof ModelGenerationError && expirationCodes.includes(error.code)) {
        if (error.details?.requote) {
          await this.patch(task, { reason: error.code, generationState: 'REJECTED', settlementState: 'NONE', requote: true });
          throw requote(error.code, task.requestId);
        }
        if (!recoverOnly) {
          try {
            return await this.submit(ctx, task, true);
          } catch (recovery) {
            if (!(recovery instanceof ModelGenerationError && recovery.code === 'TASK_NOT_FOUND')) throw recovery;
          }
        }
        throw submissionUnknown(task.requestId);
      }
      if (error instanceof ModelGenerationError && ['INSUFFICIENT_CREDIT','ACCOUNT_ISSUE','PRICE_UNAVAILABLE',
        'INVALID_INPUT','TASK_NOT_FOUND','REQUEST_CONFLICT'].includes(error.code)) {
        if (error.code !== 'TASK_NOT_FOUND') await this.patch(task,{ reason: error.code, generationState: 'REJECTED', settlementState: 'NONE' });
        if (error.code === 'INSUFFICIENT_CREDIT') {
          const quote = (await this.store.read()).quotes.find(q => q.user === task.user && q.quoteId === task.quoteId);
          throw new ModelGenerationError(error.code, error.message, { amount: error.details?.amount ?? quote?.amount, availableCredit: error.details?.availableCredit ?? quote?.availableCredit });
        }
        throw error;
      }
      throw submissionUnknown(task.requestId);
    }
  }
  async bindPlacement({ taskId, localAssetId, projectId }: { taskId: string; localAssetId: string; projectId: string }) {
    const ctx = await this.context();
    await this.store.update(state => {
      const task = state.intents.find(i => i.user === ctx.user && i.taskId === taskId);
      if (!task || task.localState !== 'STORED' || task.localAssetId !== localAssetId)
        throw new ModelGenerationError('LOCAL_ASSET_UNAVAILABLE', 'The model has not been imported for this task.');
      if (task.targetProjectId && task.targetProjectId !== projectId)
        throw new ModelGenerationError('PROJECT_CONFLICT', 'Switch back to the original target project before placing this model.');
      task.targetProjectId = projectId;
    });
  }
  async get({ taskId }: { taskId: string }) {
    const ctx = await this.context();
    const task = (await this.store.read()).intents.find(i => i.user === ctx.user && i.taskId === taskId);
    if (task) {
      const refreshReview = task.settlementState === 'REVIEW' && !shouldPoll(task);
      const refreshExpired = task.localState === 'EXPIRED' && task.nextPoll <= Date.now();
      if (refreshReview || refreshExpired) return this.refresh(ctx, task);
      void this.poll();
      return visible(task);
    }
    const result = statusSchema.parse(await this.request('/tasks/' + id.parse(taskId),'GET',ctx));
    return this.unique(ctx.user + '/remote/' + taskId, async () => {
      let record: OfficialGenerationIntent | undefined;
      await this.store.update(state => {
        record = state.intents.find(i => i.user === ctx.user && i.taskId === taskId);
        if (!record) {
          record = { ...remoteStatus(result), user: ctx.user, taskId, requestId: 'restored-' + randomUUID(), quoteId: '', name: 'Lux3D G1', startedAt: Date.now(),
            generationState: result.generationState ?? 'PENDING',
            localState: result.deliveryState === 'EXPIRED' ? 'EXPIRED' : 'PENDING', nextPoll: Date.now() };
          state.intents.push(record);
        }
      });
      this.assetsChanged?.();
      void this.poll();
      return visible(record!);
    });
  }
  private async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const journal = await this.store.read();
      const pending = journal.intents.filter(i => i.nextPoll <= Date.now() && shouldPoll(i));
      if (!pending.length) return;
      const ctx = await this.context();
      const due = pending.filter(i => i.user === ctx.user).sort((a, b) => a.nextPoll - b.nextPoll);
      for (const task of due.slice(0, 4)) {
        if (this.work.has(ctx.user + '/' + task.requestId)) continue;
        try {
          if (task.taskId) await this.refresh(ctx, task);
          else await this.submit(ctx,task,true);
        } catch (error) {
          if (!(error instanceof ModelGenerationError && error.details?.requote)) {
            await this.patch(task, { nextPoll: Date.now() + 60_000 });
          }
        }
      }
    } catch { /* Resume the persisted queue when the original account and network are available. */ }
    finally { this.polling = false; }
  }
  private refresh(ctx: Context, task: OfficialGenerationIntent) {
    return this.unique(ctx.user + '/task/' + task.taskId, async () => visible(await this.sync(ctx, task)));
  }
  private async sync(ctx: Context, task: OfficialGenerationIntent) {
    const path = '/tasks/' + id.parse(task.taskId);
    if (task.artifactId && task.localState !== 'STORED') {
      const localAssetId = this.assetId(ctx.user, task, task.artifactId);
      if (await this.library.exists(localAssetId))
        task = await this.patch(task, { localState: 'STORED', localAssetId, report: 'IMPORTED', reason: undefined });
    }
    if (task.report && task.artifactId) {
      try {
        await this.request(path + '/delivery-reports', 'POST', ctx,
          JSON.stringify({ artifactId: task.artifactId, result: task.report, byteLength: task.byteLength }));
      } catch (error) {
        if (!(error instanceof ModelGenerationError && error.code === 'INVALID_ARTIFACT')) throw error;
      }
      task = await this.patch(task, { report: undefined });
    }
    const s = statusSchema.parse(await this.request(path,'GET',ctx));
    const settled = s.settlementState === 'COMMITTED' && task.settlementState !== 'COMMITTED';
    const delay = Math.min(300_000,Math.max(3000,s.pollAfterMs ?? 10_000));
    task = await this.patch(task,{ ...remoteStatus(s), generationState: s.generationState ?? task.generationState,
      nextPoll: Date.now() + delay,
      localState: task.localState === 'STORED' ? 'STORED' : s.deliveryState === 'EXPIRED' ? 'EXPIRED'
        : task.localState === 'EXPIRED' ? 'RETRY' : task.localState });
    if (settled) { const session = await this.login.read(); if (session?.id === ctx.user) this.refreshCredit(session); }
    if (task.localState === 'STORED' || s.deliveryState !== 'AVAILABLE' || !s.artifactId || !s.downloadUrl) return task;
    return this.receive(ctx, task, s);
  }
  private assetId(user: string, task: OfficialGenerationIntent, artifactId: string) {
    return 'g1-' + createHash('sha256').update(JSON.stringify([this.environment,user,task.taskId,artifactId])).digest('hex');
  }
  private async receive(ctx: Context, task: OfficialGenerationIntent, status: Status) {
    const artifactId = status.artifactId!;
    try {
      const settings = await this.remoteSettings(ctx);
      const { bytes } = await downloadModelGlb({ address: status.downloadUrl!, directory: join(this.directory, 'downloads', this.environment),
        expectedBytes: status.byteLength,
        policy: { kind: 'allowlist', hosts: settings.downloadHosts, sha256: artifactId } });
      if ((await this.context()).user !== ctx.user) return task;
      const localAssetId = this.assetId(ctx.user, task, artifactId);
      // Persist the expected asset before the renderer commits it, so a lost IPC reply survives URL expiry.
      await this.patch(task, { artifactId, byteLength: bytes.byteLength });
      await this.library.importAsset(localAssetId, task.name, bytes, this.assetGeneration(task));
      return await this.patch(task,{ artifactId, localState: 'STORED', localAssetId, report: 'IMPORTED', byteLength: bytes.byteLength, reason: undefined, nextPoll: Date.now() });
    } catch (error) {
      const reason = error instanceof ModelGenerationError ? error.code : 'DOWNLOAD_UNAVAILABLE';
      const report = reason === 'FILE_TOO_LARGE' ? 'TOO_LARGE' : ['IMPORT_FAILED','INVALID_GLB'].includes(reason) ? 'INVALID_GLB'
        : reason === 'STORAGE_FAILED' ? 'DISK_ERROR' : reason === 'DOWNLOAD_EXPIRED' ? 'DOWNLOAD_EXPIRED' : 'NETWORK_ERROR';
      return this.patch(task,{ artifactId, localState: 'RETRY', report, reason, nextPoll: Date.now() + 60_000 });
    }
  }
}
