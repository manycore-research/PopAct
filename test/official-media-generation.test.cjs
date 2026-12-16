const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { test } = require('node:test');
const { OfficialMediaGeneration } = require('../dist/node/desktop/official-media-generation');
const { OfficialMediaConfirmations } = require('../dist/node/desktop/official-media-confirmations');
const { officialMaterials } = require('../dist/node/desktop/official-media-files');

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'official-media-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  const state = { approve: true, owner: { siteKey: 'sit', account: 'u' }, quotes: 0 };
  const io = {
    owner: () => state.owner,
    approve: async () => state.approve,
    deliver: async () => '/downloaded/image.png',
    materials: (scope, input, model) => officialMaterials(input, model, {}),
    async request(scope, path, body) {
      calls.push({ path, body, scope });
      if (path.startsWith('models?')) return Response.json({ items: [{ model_id: 'image:1', display_name: 'Test' }], default_model_id: 'image:1' });
      if (path === 'quotes') return Response.json({ quote_id: 'q' + ++state.quotes, expires_at: new Date(Date.now() + 60_000).toISOString(),
        resolved: { model_id: 'image:1' }, charge: { amount: '7', unit: 'ARC', price_type: 'estimate' } });
      if (path === 'tasks') {
        if (state.priceChanged) return Response.json({ error: { code: 'PRICE_CHANGED' } }, { status: 409 });
        if (state.network) throw new TypeError('connection reset');
        return Response.json({ task_id: 'stm_a', status: 'queued', poll_after_ms: 0 });
      }
      if (path === 'tasks/stm_a') return Response.json({ task_id: 'stm_a', status: 'succeeded', charge: { status: 'settling' },
        outputs: [{ kind: 'image', download_url: 'https://example.org/result.png' }] });
      assert.fail('unexpected route ' + path);
    }
  };
  const open = () => new OfficialMediaGeneration(directory, io);
  const service = open();
  const input = { kind: 'image', provider: 'LuxReal', requestId: randomUUID(), prompt: 'Lighten this scene' };
  return { io, open, directory, input, state, calls, service };
}
test('image generation starts enabled and saved choices persist across restarts', async t => {
  const { service, open, input } = await fixture(t);
  assert.deepEqual(await service.preferences(), { image: { enabled: true, model: null }, video: { enabled: false, model: null } });
  await service.save({ kind: 'video', enabled: true, model: 'video:16' });
  await service.save({ kind: 'image', enabled: false, model: null });
  const restored = open();
  assert.deepEqual(await restored.preferences(), { image: { enabled: false, model: null }, video: { enabled: true, model: 'video:16' } });
  await assert.rejects(restored.start(input), /PROFILE_DISABLED/);
});
test('cancelled quote creates no task; restart and simultaneous retries replay the original confirmed quote', async t => {
  const { service, open, input, state, calls } = await fixture(t);
  await service.save({ kind: 'image', enabled: true, model: null });
  state.approve = false;
  assert.equal((await service.start(input)).status, 'quoted');
  assert.equal((await service.submit(input.requestId, 'q1')).status, 'cancelled');
  assert.deepEqual(calls.map(c => c.path), ['models?kind=image', 'quotes']);
  assert.deepEqual(calls[1].body.assets, []);
  state.approve = true;
  state.network = true;
  await assert.rejects(service.submit(input.requestId, 'q1'), /connection reset/);
  state.network = false;
  const restored = open();
  const [a, b] = await Promise.all([restored.get(input.requestId), restored.start(input)]);
  assert.equal(a.task_id, b.task_id);
  const receipt = await restored.get(input.requestId);
  assert.equal(receipt.path, '/downloaded/image.png');
  assert.equal(receipt.charge.status, 'settling');
  assert.deepEqual(calls.filter(c => c.path === 'tasks').map(c => c.body.quote_id), ['q1', 'q1']);
  await assert.rejects(restored.start({ ...input, prompt: 'different' }), /REQUEST_CONFLICT/);
  state.owner = { ...state.owner, account: 'someone_else' };
  await assert.rejects(restored.get(input.requestId), /TASK_NOT_FOUND/);
});
test('price change requires a fresh quote and fresh approval', async t => {
  const { service, input, state, calls, io } = await fixture(t);
  await service.save({ kind: 'image', enabled: true, model: null });
  await service.start(input);
  state.priceChanged = true;
  await assert.rejects(service.submit(input.requestId, 'q1'), e => e.status === 409 && e.code === 'PRICE_CHANGED');
  io.materials = () => assert.fail('Repricing must reuse registered media');
  state.priceChanged = false;
  state.approve = false;
  assert.equal((await service.start(input)).quote.quote_id, 'q2');
  await assert.rejects(service.submit(input.requestId, 'q1'), /QUOTE_NOT_FOUND/);
  assert.equal((await service.submit(input.requestId, 'q2')).status, 'cancelled');
  assert.equal(state.quotes, 2);
  assert.deepEqual(calls.filter(c => c.path === 'tasks').map(c => c.body.quote_id), ['q1']);
});
test('opening the media confirmation does not submit the quote until the renderer explicitly approves it', async t => {
  const { service, io, input, calls } = await fixture(t);
  const shown = Promise.withResolvers();
  const confirmations = new OfficialMediaConfirmations(confirmation => {
    if (confirmation) shown.resolve(confirmation);
  });
  confirmations.connect();
  io.approve = (_scope, prompt, quote) => confirmations.request({
    prompt, amount: quote.charge.amount, expiresAt: quote.expires_at, parameters: Object.entries(quote.resolved)
  });
  const { quote } = await service.start(input);
  const submission = service.submit(input.requestId, quote.quote_id);
  const { id, ...details } = await shown.promise;
  assert.deepEqual(details, { prompt: input.prompt, amount: '7', expiresAt: quote.expires_at, parameters: [['model_id', 'image:1']] });
  assert.deepEqual(calls.map(call => call.path), ['models?kind=image', 'quotes']);

  confirmations.complete(id, true);
  assert.equal((await submission).status, 'queued');
  assert.deepEqual(calls.filter(call => call.path === 'tasks').map(call => call.body), [{ quote_id: quote.quote_id }]);
});
test('media confirmations are queued and stale or malformed responses cannot approve another quote', async () => {
  let visible;
  const confirmations = new OfficialMediaConfirmations(confirmation => { visible = confirmation; });
  const details = { prompt: 'first', amount: '3', expiresAt: '2026-12-16T07:11:07Z', parameters: [] };
  confirmations.connect();
  const first = confirmations.request(details);
  const firstId = visible.id;
  const second = confirmations.request({ ...details, prompt: 'second' });
  assert.equal(visible.prompt, 'first');

  confirmations.complete(firstId, false);
  assert.equal(await first, false);
  assert.equal(visible.prompt, 'second');
  confirmations.complete(firstId, true);
  confirmations.complete(visible.id, 'true');
  assert.equal(visible.prompt, 'second');

  confirmations.complete(visible.id, false);
  assert.equal(await second, false);
  assert.equal(visible, null);
});
test('renderer disconnect cancels outstanding media confirmations and does not replay them on reconnect', async () => {
  let visible;
  const confirmations = new OfficialMediaConfirmations(confirmation => { visible = confirmation; });
  const details = { prompt: 'first', amount: '3', expiresAt: '2026-12-16T07:11:07Z', parameters: [] };
  confirmations.connect();
  const first = confirmations.request(details);
  const second = confirmations.request(details);
  confirmations.disconnect();
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  await assert.rejects(confirmations.request(details), /OFFICIAL_MEDIA_CONFIRMATION_UNAVAILABLE/);

  confirmations.connect();
  assert.equal(visible, null);
  const next = confirmations.request(details);
  confirmations.cancelAll();
  assert.equal(await next, false);
  assert.equal(visible, null);
});
test('reference upload forwards the dedicated prefix and registers the real OUS receipt', async () => {
  const routes = [];
  const files = await officialMaterials({ kind: 'image', referenceFrames: [{}] }, { reference_assets: { image_max: 1 } }, {
    check() {}, frame: async () => ({ bytes: Buffer.from('image'), name: 'frame.png' }),
    token: async () => Response.json({ c: '0', d: { ousToken: 'ticket', globalDomain: 'https://example.org' } }),
    async fetch(url, init) {
      if (url.includes('spilt/rule')) return Response.json({ c: '0', d: {} });
      if (url.endsWith('single/upload')) {
        assert.equal(init.body.get('guid'), 'media');
        assert.equal(init.body.get('customPrefix'), 'studio-media/session');
        return Response.json({ c: '0', d: { obsTaskId: 'receipt' } });
      }
      assert.ok(url.includes('obstaskid=receipt'));
      return Response.json({ c: '0', d: { status: 5, url: 'https://example.org/reference.png' } });
    },
    async request(path, body) {
      routes.push(path);
      if (path === 'uploads/prepare') return Response.json({ upload_id: 'session', guid: 'media', custom_prefix: 'studio-media/session' });
      assert.deepEqual(body, { upload_id: 'session', obs_upload_task_id: 'receipt' });
      return Response.json({ kind: 'image', media_id: 'sm_reference' });
    }
  });
  assert.deepEqual(routes, ['uploads/prepare', 'uploads/complete']);
  assert.deepEqual(files.assets, [{ media_id: 'sm_reference', role: 'reference_image' }]);
});
test('video enhancement registers the source separately from its style image', async t => {
  const { writeFile } = require('node:fs/promises');
  const { directory } = await fixture(t);
  const path = join(directory, 'export.mov');
  await writeFile(path, 'test source');
  const kinds = [];
  let selected = 0;
  const files = await officialMaterials({ kind: 'video', sourceVideo: { projectId: 'demo', id: randomUUID() },
    referenceFrames: [{}] }, { model_id: 'video:16', reference_assets: { max_total_media: 2 } }, {
    check() {}, video: async ref => { assert.equal(ref.projectId, 'demo'); selected++; return { path }; },
    frame: async () => ({ bytes: Buffer.from('reference'), name: 'ref.png' }),
    token: async () => Response.json({ c: '0', d: { ousToken: 'ticket', globalDomain: 'https://example.org' } }),
    async fetch(url) {
      if (url.includes('spilt/rule')) return Response.json({ c: '0', d: {} });
      if (url.endsWith('single/upload')) return Response.json({ c: '0', d: { obsTaskId: 'r' + kinds.length } });
      return Response.json({ c: '0', d: { status: 5, url: 'https://example.org/output' } });
    },
    async request(path, body) {
      if (path === 'uploads/prepare') {
        kinds.push(body.kind);
        return Response.json({ upload_id: body.kind, guid: 'media', custom_prefix: 'studio-media/' + body.kind });
      }
      assert.equal(body.obs_upload_task_id, 'r' + kinds.length);
      return Response.json({ kind: body.upload_id, media_id: 'sm_' + body.upload_id });
    }
  });
  assert.equal(selected, 1);
  assert.deepEqual(kinds, ['video', 'image']);
  assert.deepEqual(files, { source_video: { media_id: 'sm_video' }, assets: [{ media_id: 'sm_image', role: 'style_image' }] });
});
test('incompatible source video preserves measured pixels, limits and suggested actions before submission', async t => {
  const { io, input, service } = await fixture(t);
  const details = { model_id: 'video:16', field: 'source_video', actual: { width: 640, height: 480, pixels: 307200 },
    limits: { min_pixels: 407696 }, actions: ['reexport_source', 'choose_compatible_model'] };
  await service.save({ kind: 'video', enabled: true, model: 'video:16' });
  io.materials = async () => ({ source_video: { media_id: 'sm_clip' }, assets: [] });
  io.request = async (_scope, path, body) => {
    if (path === 'models?kind=video') return Response.json({ items: [{ model_id: 'video:16' }] });
    assert.equal(path, 'quotes');
    assert.equal(body.source_video.media_id, 'sm_clip');
    return Response.json({ error: { code: 'SOURCE_VIDEO_TOO_SMALL', details } }, { status: 422 });
  };
  await assert.rejects(service.start({ ...input, kind: 'video' }), error => {
    assert.equal(error.status, 422);
    assert.deepEqual(error.details, details);
    return error.code === 'SOURCE_VIDEO_TOO_SMALL';
  });
  assert.equal(await service.has(input.requestId), false);
});
