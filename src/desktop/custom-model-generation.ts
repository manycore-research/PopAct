import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import type { GeneratingAsset } from '../shared/model-library';
import { z } from 'zod';
import { imageRecipe, modelBusId, modelImageLink, ModelGenerationError, type ModelGenerateInput, type ModelGenerationProvider, type ModelGenerationQuote,
  type ModelGenerationTask, type ModelPlacement, type ModelQuoteInput } from '../shared/model-generation';
import { generationProtocol, generationProviders, providerIds, normalizeGenerationEndpoint, type GenerationProvider, type GenerationSource as SelectedSource } from '../shared/generation-profiles';
import { platformSecrets, type GenerationProfiles } from './generation-profiles';
import { GenerationJournal } from './generation-journal';
import type { DesktopModelLibrary } from './model-library';
import { clearInterruptedDownloads, downloadModelGlb } from './model-download';
import { DownloadHostError } from './model-download-host';
import { pickModelImage } from './model-image-input';
import { uploadTripoImage } from './tripo-provider';
import { MAX_MODEL_IMAGE_BYTES, modelImageTypes, jpegPngModelImageTypes, validateModelImage } from './model-source';
import { pollModel, refineMeshy, submitModel, usesMeshyPreview, validateModelInput, wireModel, type RemoteTask } from './custom-model-provider';

const binding = z.object({ profileId: z.string(), profileName: z.string().optional(), revision: z.number().int().positive(), endpoint: z.string(), model: z.string(),
  provider: z.enum(generationProviders).default('Tripo'), protocol: z.enum(['native', 'responses']).default('native') });
const sourceInput = z.union([
  z.object({ mode: z.literal('text'), prompt: z.string() }),
  z.object({ mode: z.literal('image'), sealedImageUrl: z.string() }),
  z.object({ mode: z.literal('image'), sealedToken: z.string(), mime: z.string() }),
  z.object({ mode: z.literal('image'), localImage: z.literal(true), mime: z.string(), parts: z.array(z.object({ mime: z.string(), length: z.number().int().positive() })).optional() })
]);
const quoteSchema = z.object({ id: z.string(), binding, recipe: imageRecipe.optional(), input: sourceInput, name: z.string(), expiresAt: z.number() });
const taskSchema = z.object({
  id: z.string(), quoteId: z.string(), requestId: z.string(), upstreamId: z.string().optional(), binding,
  busId: modelBusId.optional(),
  mode: z.enum(['text', 'image']).default('text'), resultPath: z.string().optional(), previewId: z.string().optional(),
  name: z.string(), targetProjectId: z.string().optional(), progress: z.number().optional(), nextPoll: z.number(), startedAt: z.number().optional(),
  generationState: z.enum(['SUBMISSION_UNKNOWN', 'PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED']),
  localState: z.enum(['PENDING', 'RETRY', 'STORED', 'FAILED']), reason: z.string().optional(),
  downloadIssue: z.object({ check: z.string(), host: z.string().optional() }).optional()
});
const schema = z.object({ version: z.literal(2), quotes: z.array(quoteSchema), tasks: z.array(taskSchema) });
const legacyQuote = quoteSchema.extend({ input: z.union([sourceInput,
  z.object({ mode: z.literal('image'), fileToken: z.string(), mime: z.string() })]) });
const legacyJournal = schema.extend({ version: z.literal(1), quotes: z.array(legacyQuote) });
function migrateJournal(raw: unknown, secrets: typeof platformSecrets): Stored {
  if (!isLegacy(raw)) return schema.parse(raw);
  const old = legacyJournal.parse(raw);
  const quotes: Stored['quotes'] = [];
  for (const quote of old.quotes) {
    if (quote.expiresAt <= Date.now()) continue;
    const input = quote.input;
    if ('fileToken' in input) {
      try { quotes.push({ ...quote, input: { mode: 'image', mime: input.mime, sealedToken: secrets.seal(input.fileToken) } }); }
      catch { /* An unsealable preparation must be quoted again; accepted tasks remain recoverable. */ }
    } else quotes.push({ ...quote, input });
  }
  return { version: 2, quotes, tasks: old.tasks };
}
function isLegacy(raw: unknown) {
  return !!raw && typeof raw === 'object' && 'version' in raw && raw.version === 1;
}
type Binding = z.infer<typeof binding>;
type Task = z.infer<typeof taskSchema>;
type Stored = z.infer<typeof schema>;
type Selected = Extract<SelectedSource, { kind: 'custom' }>;
type Profiles = Pick<GenerationProfiles, 'isEnabled' | 'credentials'>;
type Library = Pick<DesktopModelLibrary, 'exists' | 'importAsset'>;

function error(code: string, message: string) { return new ModelGenerationError(code, message); }

function assetId(task: Task) { return 'model-' + task.id; }

function generationBusId(task: Task) {
  if (task.binding.provider === 'Lux3D' && task.binding.protocol === 'native') return modelBusId.safeParse(task.upstreamId).data;
  return task.busId;
}

function assetGeneration(task: Task) {
  const { provider, model } = task.binding;
  const busId = generationBusId(task);
  return { id: task.id, startedAt: task.startedAt, provider: provider === 'Custom' ? model : provider,
    ...(busId && { busId }) };
}

function availableForPolling(task: Task) {
  return !!task.upstreamId && task.generationState !== 'FAILED' && task.localState !== 'FAILED' && task.localState !== 'STORED';
}

function view(task: Task): ModelGenerationTask {
  return {
    source: 'custom', provider: providerIds[task.binding.provider], route: task.binding.protocol, billing: 'provider', model: wireModel(task.binding, task.mode),
    profileId: task.binding.profileId, profileName: task.binding.profileName,
    taskId: task.id, busId: generationBusId(task), requestId: task.requestId, targetProjectId: task.targetProjectId,
    generationState: task.generationState, localState: task.localState, reason: task.reason, progress: task.progress,
    downloadIssue: task.downloadIssue,
    localAssetId: task.localState === 'STORED' ? assetId(task) : undefined,
    pollAfterMs: availableForPolling(task) ? Math.max(1000, task.nextPoll - Date.now()) : undefined
  };
}

export class CustomModelGeneration implements Omit<ModelGenerationProvider, 'quote'> {
  private readonly journal: GenerationJournal<Stored>;
  private readonly submitting = new Set<string>();
  private timer?: NodeJS.Timeout;
  private polling = false;
  private nextImageCleanup = 0;

  constructor(private readonly directory: string, private readonly profiles: Profiles, private readonly library: Library,
    private readonly window: BrowserWindow, private readonly activeProject: () => Promise<string | undefined>,
    private readonly provider: GenerationProvider, private readonly assetsChanged?: () => void, private readonly secrets = platformSecrets) {
    this.journal = new GenerationJournal<Stored>(join(directory, 'tasks.json'), value => migrateJournal(value, this.secrets),
      () => ({ version: 2, quotes: [], tasks: [] }), isLegacy);
  }

  async start() {
    await clearInterruptedDownloads(join(this.directory, 'downloads'));
    this.timer = setInterval(() => void this.poll(), 5000);
    void this.poll();
  }

  stop() { clearInterval(this.timer); }

  async listTasks() {
    const { tasks } = await this.journal.read();
    return tasks.map(task => ({ ...view(task), name: task.name, startedAt: task.startedAt }));
  }

  async listGeneratingAssets(): Promise<GeneratingAsset[]> {
    const { tasks } = await this.journal.read();
    return tasks.filter(task => task.localState !== 'STORED').map(task => {
      let phase: GeneratingAsset['phase'];
      if (task.generationState === 'FAILED') phase = 'failed';
      else if (task.localState === 'FAILED') phase = 'importFailed';
      else if (task.localState === 'RETRY' && task.reason) phase = 'retrying';
      else if (task.generationState === 'SUCCEEDED') phase = 'importing';
      else if (task.generationState === 'SUBMISSION_UNKNOWN') phase = this.submitting.has(task.id) ? 'submitting' : 'unconfirmed';
      else phase = task.generationState === 'PENDING' ? 'queued' : 'generating';
      return { ...assetGeneration(task), name: task.name, expectedAssetId: assetId(task), phase,
        progress: phase === 'generating' ? task.progress : undefined,
        retryTaskId: phase === 'importFailed' && task.generationState === 'SUCCEEDED' && task.upstreamId ? task.id : undefined };
    });
  }

  private imagePath(quote: { id: string; expiresAt: number }) {
    if (!/^(?:tripo|meshy|fal|ark|lux3d|custom)-q-[\da-f-]{36}$/.test(quote.id)) throw error('INVALID_IMAGE_REFERENCE', 'Unknown image reference.');
    return join(this.directory, 'references', quote.id + '.' + quote.expiresAt);
  }

  private async readImage(quote: { id: string; expiresAt: number }) {
    return readFile(this.imagePath(quote)).catch(() => {
      throw error('INVALID_IMAGE_REFERENCE', 'Choose the reference image again.');
    });
  }

  private async localSource(quote: Stored['quotes'][number], input: Extract<Stored['quotes'][number]['input'], { localImage: true }>) {
    const bytes = await this.readImage(quote);
    if (!input.parts) return { mode: 'image' as const, mime: input.mime, bytes };
    let offset = 0;
    const images = input.parts.map(({ length, mime }) => {
      const view = bytes.subarray(offset, offset + length);
      offset += length;
      if (view.length !== length) throw error('INVALID_IMAGE', 'Incomplete snapshot.');
      validateModelImage(view, mime);
      return { bytes: view, mime };
    });
    if (!images.length || offset !== bytes.length) throw error('INVALID_IMAGE', 'Invalid snapshot.');
    const [primary, ...additional] = images;
    return { mode: 'image' as const, ...primary, additional };
  }

  private async clearExpiredImages(now: number) {
    const dir = join(this.directory, 'references');
    for (const file of await readdir(dir, { withFileTypes: true })) {
      const match = /^(?:tripo|meshy|fal|ark|lux3d|custom)-q-[\da-f-]{36}\.(\d+)$/.exec(file.name);
      if (file.isFile() && match && Number(match[1]) <= now) await rm(join(dir, file.name), { force: true });
    }
  }

  private async credentials(original: Binding) {
    let config;
    try { config = await this.profiles.credentials(original.profileId, original.revision, original.model); }
    catch { throw error('API_KEY_UNAVAILABLE', 'The saved provider credential for this task is unavailable.'); }
    if (config.provider !== original.provider || config.endpoint !== original.endpoint || config.model !== original.model)
      throw error('PROFILE_CHANGED', 'The original generation configuration is unavailable.');
    return { ...config, endpoint: normalizeGenerationEndpoint(config.endpoint, original.provider), provider: original.provider, protocol: original.protocol };
  }

  private async requireEnabled(original: Binding) {
    if (!await this.profiles.isEnabled(original.profileId, original))
      throw error('PROFILE_DISABLED', 'The quoted API configuration has been disabled.');
  }

  async imageBinding(imageRef: string) {
    const quote = (await this.journal.read()).quotes.find(q => q.id === imageRef);
    if (!quote || quote.input.mode !== 'image' || quote.expiresAt <= Date.now())
      throw error('INVALID_IMAGE_REFERENCE', 'Choose the reference image again.');
    return quote.binding;
  }

  async quote(input: ModelQuoteInput, profile: Selected): Promise<ModelGenerationQuote> {
    if (profile.provider !== this.provider) throw error('UNSUPPORTED_PROVIDER', 'Invalid 3D adapter.');
    if (!profile.hasKey) throw error('API_KEY_REQUIRED', 'Save your provider API key in PopAct API settings.');
    const snapshot = binding.parse({ ...profile, protocol: generationProtocol(profile.endpoint, profile.provider) });
    validateModelInput(snapshot, input.mode, input.mode === 'text' ? input.prompt : undefined);
    await this.credentials(snapshot);
    let prepared: z.infer<typeof sourceInput>;
    let referenceBytes: Uint8Array | undefined;
    let name: string;
    if (input.mode === 'text') {
      const prompt = input.prompt.trim();
      prepared = { mode: 'text', prompt };
      name = prompt.slice(0, 100);
    } else if (input.imageLink) {
      if (snapshot.provider !== 'Tripo' || snapshot.protocol !== 'responses' || input.expectedProvider !== 'tripo' ||
          input.imageRef || input.imageAttachment || input.additionalImages)
        throw error('INVALID_IMAGE_REFERENCE', 'Use a single image link with the Tripo Responses profile.');
      const link = modelImageLink.safeParse(input.imageLink);
      if (!link.success) throw error('INVALID_IMAGE_REFERENCE', 'Invalid image storage link.');
      prepared = { mode: 'image', sealedImageUrl: this.secrets.seal(link.data.url) };
      name = link.data.name;
    } else if (input.imageRef) {
      const prior = (await this.journal.read()).quotes.find(q => q.id === input.imageRef);
      if (!prior || prior.input.mode !== 'image' || prior.expiresAt <= Date.now() || profile.profileId !== prior.binding.profileId
        || profile.revision !== prior.binding.revision || profile.model !== prior.binding.model
        || prior.binding.protocol !== snapshot.protocol)
        throw error('INVALID_IMAGE_REFERENCE', 'Choose an image for the selected provider profile.');
      prepared = prior.input;
      if ('localImage' in prepared) referenceBytes = await this.readImage(prior);
      name = prior.name;
    } else {
      const mimeTypes = this.provider === 'Tripo' || this.provider === 'Lux3D' ? jpegPngModelImageTypes : modelImageTypes;
      const attachment = input.imageAttachment;
      if (attachment && (!input.expectedProvider || !(mimeTypes as readonly string[]).includes(attachment.mime)))
        throw error('INVALID_IMAGE', 'The chosen provider must support the attached image format.');
      const image = attachment
        ? { bytes: Buffer.from(attachment.data, 'base64'), name: attachment.name, mime: attachment.mime }
        : await pickModelImage(this.window, { mimeTypes, maxBytes: MAX_MODEL_IMAGE_BYTES, providerName: this.provider });
      await this.requireEnabled(snapshot);
      validateModelImage(image.bytes, image.mime);
      referenceBytes = image.bytes;
      prepared = { mode: 'image', localImage: true, mime: image.mime };
      if (input.additionalImages?.length) {
        if (this.provider !== 'Lux3D' || !attachment) throw error('INVALID_IMAGE', 'Multiple views require Lux3D.');
        const images = [image, ...input.additionalImages.map(a => ({ bytes: Buffer.from(a.data, 'base64'), mime: a.mime }))];
        for (const view of images) {
          if (!(mimeTypes as readonly string[]).includes(view.mime)) throw error('INVALID_IMAGE', 'Unsupported image format.');
          validateModelImage(view.bytes, view.mime);
        }
        referenceBytes = Buffer.concat(images.map(view => view.bytes));
        if (referenceBytes.length > MAX_MODEL_IMAGE_BYTES) throw error('INVALID_IMAGE', 'Combined images exceed the input limit.');
        prepared.parts = images.map(view => ({ mime: view.mime, length: view.bytes.length }));
      }
      name = image.name;
    }
    await this.requireEnabled(snapshot);
    const id = providerIds[this.provider] + '-q-' + randomUUID();
    const expiresAt = Date.now() + 10 * 60_000;
    try {
      if (referenceBytes) {
        await mkdir(join(this.directory, 'references'), { recursive: true, mode: 0o700 });
        await writeFile(this.imagePath({ id, expiresAt }), referenceBytes, { flag: 'wx', mode: 0o600, flush: true });
      }
      await this.journal.update(state => {
        state.quotes = state.quotes.filter(q => q.expiresAt > Date.now());
        state.quotes.push({ id, binding: snapshot, recipe: input.mode === 'image' ? input.imageRecipe : undefined, name, input: prepared, expiresAt });
      });
    } catch (failure) {
      if (referenceBytes) await rm(this.imagePath({ id, expiresAt }), { force: true });
      throw failure;
    }
    return { quoteId: id, source: 'custom', profileId: profile.profileId, profileName: profile.profileName,
      provider: providerIds[this.provider], route: snapshot.protocol, model: wireModel(snapshot, input.mode), billing: 'provider',
      stages: usesMeshyPreview(snapshot, input.mode) ? ['preview', 'refine'] : undefined,
      mode: prepared.mode, amount: null, availableCredit: null, expiresAt, imageRef: prepared.mode === 'image' ? id : undefined };
  }

  private replay(task: Task, input: ModelGenerateInput) {
    if (task.quoteId !== input.quoteId || (input.targetProjectId && task.targetProjectId !== input.targetProjectId))
      throw error('REQUEST_CONFLICT', 'The request ID already belongs to another generation intent.');
    return view(task);
  }

  async generate(input: ModelGenerateInput): Promise<ModelGenerationTask> {
    const current = await this.journal.read();
    const previous = current.tasks.find(t => t.requestId === input.requestId);
    if (previous) return this.replay(previous, input);
    const quote = current.quotes.find(q => q.id === input.quoteId);
    if (!quote || quote.expiresAt <= Date.now() || quote.binding.protocol !== generationProtocol(quote.binding.endpoint, quote.binding.provider))
      throw error('QUOTE_EXPIRED', 'Prepare a fresh model quote.');
    const target = input.targetProjectId ?? await this.activeProject();
    await this.requireEnabled(quote.binding);
    const config = await this.credentials(quote.binding);
    const prepared = quote.input;
    const source = 'localImage' in prepared
      ? await this.localSource(quote, prepared) : prepared;
    let legacyToken: string | undefined;
    if ('sealedToken' in source) {
      try { legacyToken = this.secrets.open(source.sealedToken); }
      catch { throw error('INVALID_IMAGE_REFERENCE', 'Choose the reference image again.'); }
    }
    const reservation = await this.journal.update(state => {
      const existing = state.tasks.find(t => t.requestId === input.requestId || t.quoteId === input.quoteId);
      if (existing) {
        if (existing.requestId !== input.requestId) throw error('REQUEST_CONFLICT', 'This quote already has a generation task.');
        return { created: false, task: existing };
      }
      if (quote.expiresAt <= Date.now()) throw error('QUOTE_EXPIRED', 'Prepare a fresh model quote.');
      // A crash after POST may lose its reply. Persist the local task first and never replay that POST.
      const task: Task = { id: providerIds[this.provider] + '-t-' + randomUUID(), requestId: input.requestId, quoteId: quote.id,
        binding: quote.binding, mode: quote.input.mode, name: quote.name, targetProjectId: target, generationState: 'SUBMISSION_UNKNOWN',
        localState: 'PENDING', startedAt: Date.now(), nextPoll: Date.now(), reason: 'SUBMISSION_UNKNOWN' };
      state.tasks.push(task);
      return { created: true, task };
    });
    if (!reservation.created) return this.replay(reservation.task, input);
    const task = reservation.task;
    const accepted = await this.submitRemote(task.id, async () => {
      await this.requireEnabled(quote.binding);
      if ('sealedImageUrl' in source) {
        let imageUrl: string;
        try { imageUrl = this.secrets.open(source.sealedImageUrl); }
        catch { throw error('INVALID_IMAGE_REFERENCE', 'Prepare a fresh image link quote.'); }
        return submitModel(config, { mode: 'image', imageUrl }, quote.recipe);
      } else if ('sealedToken' in source) {
        return submitModel(config, { mode: 'image', mime: source.mime, fileToken: legacyToken! });
      } else if (this.provider === 'Tripo' && config.protocol === 'native' && source.mode === 'image') {
        const fileToken = await uploadTripoImage(config, source.bytes, source.mime);
        await this.requireEnabled(quote.binding);
        return submitModel(config, { mode: 'image', mime: source.mime, fileToken }, quote.recipe);
      } else return submitModel(config, source, quote.recipe);
    });
    if (accepted.upstreamId) void this.poll();
    return view(accepted);
  }

  private async submitRemote(id: string, submit: () => Promise<RemoteTask>, refining = false) {
    this.submitting.add(id);
    this.assetsChanged?.();
    let remote: RemoteTask;
    try { remote = await submit(); }
    catch (failure) {
      const code = failure instanceof ModelGenerationError ? failure.code : 'SUBMISSION_UNKNOWN';
      return this.patch(id, { reason: code, generationState: code === 'SUBMISSION_UNKNOWN' ? 'SUBMISSION_UNKNOWN' : 'FAILED' });
    } finally { this.submitting.delete(id); }
    return this.patch(id, { ...remote, generationState: 'PENDING', reason: undefined,
      ...(refining ? { progress: undefined, nextPoll: Date.now() + 8000 } : {}) });
  }

  private async patch(id: string, changes: Partial<Task>) {
    const task = await this.journal.update(state => Object.assign(state.tasks.find(t => t.id === id)!, changes));
    this.assetsChanged?.();
    return task;
  }

  async get({ taskId, refreshFailure }: { taskId: string; refreshFailure?: boolean }) {
    let task = (await this.journal.read()).tasks.find(t => t.id === taskId);
    if (!task) throw error('TASK_NOT_FOUND', 'This installation has no matching generation task.');
    if (refreshFailure && task.upstreamId && task.binding.protocol === 'responses' && task.generationState === 'FAILED') {
      const status = await pollModel(await this.credentials(task.binding), task.mode, { upstreamId: task.upstreamId });
      if (status.busId && !task.busId) task = await this.patch(task.id, { busId: status.busId });
      if (status.state === 'failed') return { ...view(task), reason: status.errorCode };
    }
    if (availableForPolling(task) && task.nextPoll <= Date.now()) void this.poll();
    return view(task);
  }

  async retryDownload({ taskId }: { taskId: string }) {
    const task = await this.journal.update(state => {
      const record = state.tasks.find(t => t.id === taskId);
      if (!record) throw error('TASK_NOT_FOUND', 'This installation has no matching generation task.');
      if (!record.upstreamId || record.generationState !== 'SUCCEEDED')
        throw error('MODEL_NOT_READY', 'Only a completed generation has a file to download.');
      if (record.localState === 'FAILED' || record.localState === 'RETRY') {
        Object.assign(record, { localState: 'RETRY', nextPoll: Date.now(), reason: undefined, downloadIssue: undefined });
      }
      return record;
    });
    this.assetsChanged?.();
    if (availableForPolling(task)) void this.poll();
    return view(task);
  }

  async bindPlacement(input: ModelPlacement) {
    await this.journal.update(state => {
      const task = state.tasks.find(t => t.id === input.taskId);
      if (!task || task.localState !== 'STORED' || assetId(task) !== input.localAssetId)
        throw error('LOCAL_ASSET_UNAVAILABLE', 'The model has not entered the local library.');
      if (task.targetProjectId && task.targetProjectId !== input.projectId)
        throw error('PROJECT_CONFLICT', 'Place the model in its original target project.');
      task.targetProjectId = input.projectId;
    });
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const now = Date.now();
      if (now >= this.nextImageCleanup) {
        this.nextImageCleanup = now + 60_000;
        // Recover orphaned snapshots after a crash, independently of paid task polling.
        await this.clearExpiredImages(now).catch(() => {});
      }
      const journal = await this.journal.read();
      if (journal.quotes.some(q => q.expiresAt <= now)) {
        await this.journal.update(state => { state.quotes = state.quotes.filter(q => q.expiresAt > now); });
      }
      const due = journal.tasks.filter(t => availableForPolling(t) && t.nextPoll <= now)
        .sort((a, b) => a.nextPoll - b.nextPoll).slice(0, 3);
      await Promise.allSettled(due.map(task => this.advance(task)));
    } catch { /* A failed journal write is retried from the last durable state. */ }
    finally { this.polling = false; }
  }

  private async advance(task: Task) {
    const directory = join(this.directory, 'downloads');
    const staged = join(directory, createHash('sha256').update(task.id).digest('hex') + '.glb');
    const localAssetId = assetId(task);
    const finish = async (bytes?: Uint8Array) => {
      if (bytes) await this.library.importAsset(localAssetId, task.name, bytes, assetGeneration(task));
      await rm(staged, { force: true });
      await this.patch(task.id, { localState: 'STORED', reason: undefined, downloadIssue: undefined });
    };
    let delivering = task.generationState === 'SUCCEEDED';
    try {
      if (delivering) {
        if (await this.library.exists(localAssetId)) { await finish(); return; }
        // The signed URL can expire while the renderer or its asset store is unavailable.
        const bytes = await readFile(staged).catch((failure: NodeJS.ErrnoException) => {
          if (failure.code !== 'ENOENT') throw failure;
        });
        if (bytes) { await finish(bytes); return; }
      }
      const config = await this.credentials(task.binding);
      const status = await pollModel(config, task.mode, { upstreamId: task.upstreamId!, resultPath: task.resultPath });
      if (status.busId && !task.busId) task = await this.patch(task.id, { busId: status.busId });
      if (status.state === 'failed') {
        await this.patch(task.id, { generationState: 'FAILED', reason: status.errorCode });
      } else if (status.state === 'succeeded') {
        if (!task.previewId && usesMeshyPreview(config, task.mode)) {
          if (!await this.profiles.isEnabled(task.binding.profileId, task.binding)) {
            await this.patch(task.id, { generationState: 'FAILED', reason: 'PROFILE_DISABLED' });
            return;
          }
          const previewId = task.upstreamId!;
          // Persist the boundary before the second billable POST, just as for the first submission.
          await this.patch(task.id, { previewId, upstreamId: undefined, generationState: 'SUBMISSION_UNKNOWN', reason: 'SUBMISSION_UNKNOWN' });
          await this.submitRemote(task.id, async () => {
            await this.requireEnabled(task.binding);
            return refineMeshy(config, previewId);
          }, true);
          return;
        }
        delivering = true;
        await this.patch(task.id, { generationState: 'SUCCEEDED', progress: 100, reason: undefined });
        const file = await downloadModelGlb({ address: status.downloadUrl, directory, retainAt: staged, archive: status.archive,
          policy: { kind: 'provider-result', configuredOrigin: new URL(task.binding.endpoint).origin } });
        await finish(file.bytes);
      } else {
        await this.patch(task.id, { generationState: status.state === 'running' ? 'RUNNING' : 'PENDING',
          progress: status.progress, nextPoll: Date.now() + (this.provider === 'Lux3D' ? 10000 : 8000), reason: undefined });
      }
    } catch (failure) {
      const code = failure instanceof ModelGenerationError ? failure.code : 'PROVIDER_UNAVAILABLE';
      const invalid = ['FILE_TOO_LARGE', 'INVALID_GLB', 'IMPORT_FAILED', 'PROVIDER_INVALID_OUTPUT', 'DOWNLOAD_HOST_DENIED'].includes(code);
      await this.patch(task.id, { reason: code, nextPoll: Date.now() + 60_000,
        downloadIssue: failure instanceof DownloadHostError ? { check: failure.check, host: failure.host } : undefined,
        ...(code === 'PROVIDER_TASK_NOT_FOUND' || code === 'PROVIDER_TASK_FAILED' ? { generationState: 'FAILED' as const } : {}),
        localState: invalid ? 'FAILED' : delivering ? 'RETRY' : task.localState });
    }
  }
}
