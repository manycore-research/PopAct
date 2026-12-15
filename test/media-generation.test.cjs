require('./fixtures/deployment-hosts.cjs');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { MediaGeneration } = require('../dist/node/desktop/media-generation');
const { mediaProviders, mediaModels } = require('../dist/node/shared/media-generation');
const download = require('../dist/node/desktop/model-download-host');
const secrets = { seal: s => Buffer.from(s).toString('base64'), open: s => Buffer.from(s, 'base64').toString() };

function box(type, ...parts) {
  const data = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length + 8);
  header.write(type, 4);
  return Buffer.concat([header, data]);
}
const video = Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('trak',
  box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from('vide'))))), box('mdat', Buffer.from([1]))]);

for (const provider of mediaProviders) {
  for (const kind of ['image', 'video']) {
    test(provider + ' ' + kind + ' delivers the selected model and replays without another submission', async t => {
      const dir = await mkdtemp(join(tmpdir(), 'studio-media-'));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const open = () => new MediaGeneration(dir, { image: join(dir, 'images'), video: join(dir, 'videos') }, secrets);
      const service = open();
      const model = 'studio/test-model';
      const defaultModel = mediaModels[provider][kind];
      t.mock.method(require('../dist/node/desktop/media-catalog'), 'mediaCatalog', async () => ({ models: [{ id: model, imageOnlyOutput: true }], nextCursor: null }));
      assert.deepEqual(await service.listModels(kind, provider, 'private-test-key'), { models: [model], nextCursor: null });
      const request = { requestId: randomUUID(), model, prompt: 'a red cube', kind, provider };
      await assert.rejects(service.start(request), { code: 'PROFILE_DISABLED' });
      await service.saveProfiles([{ provider, kind, enabled: true, key: 'private-test-key', models: [defaultModel, model] }]);
      assert.deepEqual(await service.listApis(), [defaultModel, model].map(model => ({ provider, kind, model })));
      await assert.rejects(service.start({ ...request, model: 'not-selected' }), { code: 'MODEL_NOT_ENABLED' });
      const output = kind === 'video' ? video : await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
      const publicUrl = 'https://cdn.example/model-output';
      t.mock.method(download, 'fetchProviderResult', async url => {
        assert.equal(url.href, publicUrl);
        return new Response(output);
      });
      const fal = provider === 'Fal.ai';
      const ark = provider === '火山方舟';
      const orPoll = 'https://us.openrouter.ai/api/v1/videos/job';
      let submissions = 0;
      let polls = 0;
      const errors = [];
      t.mock.method(globalThis, 'fetch', async (address, options) => {
        try {
          const url = new URL(address);
          assert.equal(options.headers.Authorization, (fal ? 'Key ' : 'Bearer ') + 'private-test-key');
          if (options.method === 'POST') {
            const body = JSON.parse(options.body);
            submissions++;
            if (fal) {
              assert.equal(url.href, 'https://queue.fal.run/' + model);
              assert.equal(body.prompt, request.prompt);
              return Response.json({ request_id: 'job', response_url: 'https://queue.fal.run/owner/model/requests/job' });
            }
            assert.equal(body.model, model);
            if (kind === 'video' && ark) {
              assert.deepEqual(body.content, [{ type: 'text', text: request.prompt }]);
              assert.equal(url.pathname, '/api/v3/contents/generations/tasks');
              return Response.json({ id: 'job' });
            }
            if (kind === 'video') {
              assert.equal(body.prompt, request.prompt);
              assert.equal(url.pathname, '/api/v1/videos');
              return Response.json({ id: 'job', polling_url: orPoll });
            }
            if (ark) {
              assert.equal(url.pathname, '/api/v3/images/generations');
              assert.equal(body.prompt, request.prompt);
              return Response.json({ data: [{ url: publicUrl }] });
            }
            assert.equal(url.pathname, '/api/v1/chat/completions');
            assert.deepEqual(body.modalities, ['image']);
            assert.equal(body.messages[0].content, request.prompt);
            return Response.json({ choices: [{ message: { images: [{ image_url: { url: 'data:image/png;base64,' + output.toString('base64') } }] } }] });
          }
          if (fal && url.pathname.endsWith('/status')) return Response.json({ request_id: 'job', status: polls++ ? 'COMPLETED' : 'IN_QUEUE' });
          if (fal) return Response.json({ images: [{ url: publicUrl }], video: { url: publicUrl } });
          if (ark) return Response.json({ id: 'job', status: 'succeeded', content: { video_url: publicUrl } });
          if (url.href === orPoll) return Response.json({ id: 'job', status: 'completed', unsigned_urls: [orPoll + '/content?index=1'] });
          assert.equal(url.href, orPoll + '/content?index=1');
          return new Response(output);
        } catch (failure) { errors.push(failure); throw failure; }
      });
      const [first, duplicate] = await Promise.all([service.start(request), service.start(request)]);
      assert.equal(first.requestId, duplicate.requestId);
      let result;
      for (let i = 0; i < 100; i++) {
        result = await service.get(first.requestId);
        if (errors.length) throw errors[0];
        if (result.status === 'completed' || result.status === 'failed') break;
        await delay(10);
      }
      assert.equal(result.status, 'completed', result.reason);
      assert.deepEqual(await readFile(result.path), output);
      assert.equal((await open().start(request)).path, result.path);
      await assert.rejects(service.start({ ...request, prompt: 'another request' }), { code: 'REQUEST_CONFLICT' });
      assert.equal(submissions, 1);
      assert.ok(!(await readFile(join(dir, 'profiles.json'), 'utf8')).includes('private-test-key'));
    });
  }
}

test('existing media keys survive model removal and reselection and chat lists the saved display name', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-media-profile-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { writeFile } = require('node:fs/promises');
  const selection = { provider: 'Fal.ai', kind: 'image' };
  const model = mediaModels['Fal.ai'].image;
  await writeFile(join(dir, 'profiles.json'), JSON.stringify([{ ...selection, enabled: true, sealedKey: secrets.seal('existing') }]));
  const open = () => new MediaGeneration(dir, { image: dir, video: dir }, secrets);
  const service = open();
  assert.deepEqual((await service.profiles())[0].models, [model]);
  await service.saveProfiles([{ ...selection, name: 'Design', vendor: '', enabled: false, models: [] }]);
  assert.deepEqual(await open().listApis(), []);
  await assert.rejects(service.saveProfiles([{ ...selection, enabled: true }]), { code: 'INVALID_PROVIDER_CONFIG' });
  await service.saveProfiles([{ ...selection, enabled: true, models: [model] }]);
  assert.deepEqual(await open().listApis(), [{ ...selection, name: 'Design', model }]);
  assert.equal((await open().profiles())[0].hasKey, true);
});

test('catalogs exclude reference-only and editing models and preserve image-only output metadata', async t => {
  const { mediaCatalog } = require('../dist/node/desktop/media-catalog');
  const publicCatalog = require('../dist/node/desktop/native-model-catalog');
  t.mock.method(publicCatalog, 'readCatalog', async url => JSON.stringify({ data: url.includes('/videos/') ? [
    { id: 'movie', input_modalities: [{ type: 'text' }], required_input_modalities: ['text'] },
    { id: 'reference', input_modalities: [{ type: 'text' }], required_input_modalities: ['text', 'image'] },
    { id: 'edit', input_modalities: [{ type: 'text' }], supported_tasks: ['edit'] }
  ] : [
    { id: 'picture', architecture: { input_modalities: ['text'], output_modalities: ['image'] } },
    { id: 'caption', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } }
  ] }));
  assert.deepEqual(await mediaCatalog('video', 'OpenRouter'), { nextCursor: null, models: [{ id: 'movie' }] });
  assert.deepEqual(await mediaCatalog('image', 'OpenRouter'), { nextCursor: null, models: [{ id: 'picture', imageOnlyOutput: true }] });
  await assert.rejects(mediaCatalog('video', '火山方舟'), { code: 'API_KEY_REQUIRED' });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://ark.cn-beijing.volces.com/api/v3/models');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    return Response.json({ data: ['seedance-test', 'seedance-i2v-test'].map(id => ({
      id, domain: 'VideoGeneration', modalities: { input_modalities: ['text', 'image'], output_modalities: ['video'] }
    })) });
  });
  assert.deepEqual(await mediaCatalog('video', '火山方舟', 'test-key'), { nextCursor: null, models: [{ id: 'seedance-test' }] });
});

test('Fal media refresh exposes each catalog page and keeps earlier models selectable after a later failure', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-fal-pages-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const service = new MediaGeneration(dir, { image: dir, video: dir }, secrets);
  const calls = [];
  t.mock.method(require('../dist/node/desktop/native-model-catalog'), 'falCatalogPage', async (mode, signal, kind, cursor) => {
    calls.push([mode, kind, cursor]);
    if (cursor && calls.length === 2) throw new Error('rate limited');
    return { models: [{ id: cursor ? 'owner/second' : 'owner/first' }], nextCursor: cursor ? null : 'page2' };
  });
  const provider = 'Fal.ai';
  const kind = 'image';
  const first = await service.listModels(kind, provider);
  assert.deepEqual(first, { models: ['owner/first'], nextCursor: 'page2' });
  await assert.rejects(service.listModels(kind, provider, undefined, first.nextCursor), /rate limited/);
  const next = await service.listModels(kind, provider, undefined, first.nextCursor);
  assert.deepEqual(next, { models: ['owner/second'], nextCursor: null });
  await service.saveProfiles([{ kind, provider, enabled: true, key: 'test-only', models: [...first.models, ...next.models] }]);
  assert.deepEqual((await service.listApis()).map(api => api.model), ['owner/first', 'owner/second']);
  assert.deepEqual(calls, [['text', kind, undefined], ['text', kind, 'page2'], ['text', kind, 'page2']]);
});
