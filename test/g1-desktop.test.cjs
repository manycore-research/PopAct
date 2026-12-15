const assert = require('node:assert/strict');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { OfficialGenerationStore } = require('../dist/node/desktop/official-generation-store');
const { OfficialModelGenerationProvider } = require('../dist/node/desktop/official-model-generation');
const { uploadOusImage } = require('../dist/node/desktop/ous-upload');
const { downloadModelGlb } = require('../dist/node/desktop/model-download');
const { ModelGenerationService } = require('../dist/node/desktop/model-generation');

function official(address, hosts, sha256, directory, expectedBytes) {
  return downloadModelGlb({ address, policy: { kind: 'allowlist', hosts, sha256 }, directory, expectedBytes });
}

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'studio-g1-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('a signed-in account can quote and submit official text with a single paid request', async t => {
  let account;
  let selected = true;
  const login = {
    read: t.mock.fn(async () => account),
    modelGenerationRequest: t.mock.fn(async (path, request) => {
      assert.equal(request.method, 'POST');
      assert.deepEqual(request.headers, { Accept: 'application/json', 'X-Studio-Expected-User': 'account', 'Content-Type': 'application/json' });
      if (path === '/quotes') {
        assert.deepEqual(JSON.parse(request.body), { mode: 'text', prompt: 'bronze lamp' });
        return Response.json({ c: '0', d: { quoteId: 'quote', amount: 84, availableCredit: 120,
          mode: 'text', expiresAt: Date.now() + 60000 } });
      }
      assert.equal(path, '/tasks');
      assert.deepEqual(JSON.parse(request.body), { requestId: 'lamp', quoteId: 'quote', recoverOnly: false });
      return Response.json({ c: '0', d: { taskId: 'task' } });
    })
  };
  const provider = new OfficialModelGenerationProvider(await directory(t), 'beta', login, () => {},
    async () => undefined, {}, async () => selected);
  await assert.rejects(provider.quote({ mode: 'text', prompt: 'lamp' }), { code: 'SIGN_IN_REQUIRED' });
  assert.equal(login.modelGenerationRequest.mock.callCount(), 0);
  account = { id: 'account' };
  const quote = await provider.quote({ mode: 'text', prompt: ' bronze lamp ' });
  assert.equal(quote.amount, 84);
  assert.equal(quote.source, 'official');
  const input = { requestId: 'lamp', quoteId: quote.quoteId };
  selected = false;
  await assert.rejects(provider.generate(input), { code: 'CUSTOM_SOURCE' });
  assert.equal(login.modelGenerationRequest.mock.callCount(), 1);
  selected = true;
  assert.equal((await provider.generate(input)).taskId, 'task');
  assert.equal((await provider.generate(input)).taskId, 'task');
  assert.equal(login.modelGenerationRequest.mock.callCount(), 2);
});

function pngAttachment(name, marker) {
  const bytes = Buffer.alloc(16, marker);
  Buffer.from('iVBORw0KGgo=', 'base64').copy(bytes);
  return { name, mime: 'image/png', data: bytes.toString('base64') };
}

test('a local G1 reference uses the OUS image rule and keeps its file type', async () => {
  const source = pngAttachment('mug.png', 1);
  const bytes = Buffer.from(source.data, 'base64');
  const signedUrl = 'https://cdn.example/mug.png?signature=abc%2Fdef';
  const ticket = async () => Response.json({ c: 0, d: { ousToken: 'upload-ticket', globalDomain: 'https://ous.example' } });
  const external = async (address, init) => {
    const url = new URL(address);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers['ous-token'], 'upload-ticket');
    switch (url.pathname) {
      case '/ous/api/block/upload/spilt/rule':
        assert.equal(url.searchParams.get('guid'), 'yunrender-ai-style');
        return Response.json({ c: 0, d: {} });
      case '/ous/api/single/upload': {
        assert.equal(init.body.get('guid'), 'yunrender-ai-style');
        const file = init.body.get('file');
        assert.equal(file.name, source.name);
        assert.equal(file.type, source.mime);
        assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
        return Response.json({ c: 0, d: { obsTaskId: 'upload-1' } });
      }
      case '/ous/api/upload/status':
        assert.equal(url.searchParams.get('obstaskid'), 'upload-1');
        return Response.json({ c: 0, d: { status: 5, url: signedUrl } });
      default: assert.fail(url.pathname);
    }
  };
  assert.equal(await uploadOusImage({ name: source.name, mime: source.mime, bytes }, ticket, external,
    new AbortController().signal), signedUrl);
});

test('official image quotes preserve OUS upload order and forward existing URLs unchanged', async t => {
  const expiresAt = Date.now() + 60000;
  const responses = [];
  const completed = [];
  const imageUrl = marker => 'https://storage.example/view-' + marker + '.png?signature=test';
  const upload = async ({ bytes }, account) => {
    assert.equal(account, 'account');
    const marker = bytes[15];
    assert.deepEqual(Buffer.from(bytes), Buffer.from(pngAttachment('image.png', marker).data, 'base64'));
    if (marker === 1) await new Promise(resolve => setImmediate(resolve));
    completed.push(marker);
    return imageUrl(marker);
  };
  const login = {
    read: async () => ({ id: 'account' }),
    modelGenerationRequest: t.mock.fn(async (path, request) => {
      assert.equal(request.headers['X-Studio-Expected-User'], 'account');
      if (path === '/settings') return Response.json({ c: 0, d: { available: true, imagePrice: 112 } });
      assert.equal(path, '/quotes');
      responses.push(JSON.parse(request.body));
      return Response.json({ c: 0, d: { quoteId: 'image-quote', amount: 112, availableCredit: 300,
        mode: 'image', expiresAt } });
    })
  };
  const dir = await directory(t);
  const open = () => new OfficialModelGenerationProvider(dir, 'sit', login, () => {}, async () => undefined,
    {}, async () => true, undefined, () => assert.fail('An attachment should bypass the file picker'), upload);
  const quote = await open().quote({ mode: 'image', expectedProvider: 'luxreal', imageAttachment: pngAttachment('front.png', 1),
    additionalImages: [pngAttachment('side.png', 2)], imageRecipe: { provider: 'luxreal', enablePbr: false } });
  assert.deepEqual(completed, [2, 1]);
  assert.deepEqual(responses, [{ mode: 'image', imageUrls: [imageUrl(1), imageUrl(2)], pbr: false }]);
  const restored = await open().resumeStart('request', quote.quoteId);
  assert.equal(restored.status, 'quoted');
  assert.equal(restored.quote.mode, 'image');
  assert.equal(restored.quote.amount, 112);
  const urls = [imageUrl(2), imageUrl(1)];
  await open().quote({ mode: 'image', imageUrls: urls });
  assert.deepEqual(responses[1], { mode: 'image', imageUrls: urls, pbr: true });
  assert.deepEqual(completed, [2, 1]);
  assert.equal(login.modelGenerationRequest.mock.callCount(), 4);
  const journal = await readFile(join(dir, 'journal-sit.json'), 'utf8');
  assert.ok(!journal.includes(imageUrl(1)));
});

test('a shared 32-image start cancels its uploads only after the last caller disconnects', async t => {
  const dir = await directory(t);
  const uploads = [];
  let uploadedBatch;
  const batch = new Promise(resolve => { uploadedBatch = resolve; });
  const login = {
    read: async () => ({ id: 'account' }),
    modelGenerationRequest: async path => {
      assert.equal(path, '/settings');
      return Response.json({ c: 0, d: { available: true, imagePrice: 112 } });
    }
  };
  const upload = (_image, _account, signal) => {
    uploads.push(signal);
    if (uploads.length === 4) uploadedBatch();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  const provider = new OfficialModelGenerationProvider(dir, 'sit', login, () => {}, async () => undefined, {}, async () => true,
    undefined, undefined, upload);
  const service = new ModelGenerationService(dir, { candidates: async () => [{ kind: 'official' }] }, {}, provider, []);
  const input = { mode: 'image', expectedProvider: 'luxreal', imageAttachment: pngAttachment('front.png', 0),
    additionalImages: Array.from({ length: 31 }, (_, index) => pngAttachment('view-' + index + '.png', index + 1)) };
  const controllers = [new AbortController(), new AbortController()];
  const cancelled = controllers.map(controller => assert.rejects(
    service.start(input, { requestId: 'shared' }, async () => undefined, controller.signal), { name: 'AbortError' }));
  await batch;
  controllers[0].abort();
  await cancelled[0];
  assert.ok(uploads.every(signal => !signal.aborted));
  controllers[1].abort();
  await cancelled[1];
  assert.equal(uploads.length, 4);
  assert.ok(uploads.every(signal => signal.aborted));
});

test('an expired quote can be replaced only when the original submission is known to be absent', async t => {
  const dir = await directory(t);
  const store = new OfficialGenerationStore(join(dir, 'journal-sit.json'));
  await store.update(state => {
    state.quotes.push({ user: 'account', quoteId: 'image-quote', name: 'lamp', mode: 'image', expiresAt: 1,
      amount: 112, availableCredit: 300 });
    state.intents.push({ user: 'account', requestId: 'uncertain', quoteId: 'image-quote', quoteExpiresAt: 1,
      name: 'lamp', generationState: 'SUBMISSION_UNKNOWN', localState: 'PENDING', nextPoll: 1 });
  });
  let response = { c: 'TASK_NOT_FOUND' };
  const recover = t.mock.fn(async (path, request) => {
    assert.equal(path, '/tasks');
    assert.deepEqual(JSON.parse(request.body), { requestId: 'uncertain', quoteId: 'image-quote', recoverOnly: true });
    return Response.json(response);
  });
  const provider = new OfficialModelGenerationProvider(dir, 'sit', {
    read: async () => ({ id: 'account' }), modelGenerationRequest: recover
  }, () => {}, async () => undefined, {}, async () => true);
  await assert.rejects(provider.resumeStart('unsubmitted', 'image-quote'), {
    code: 'QUOTE_EXPIRED', details: { requestId: 'unsubmitted', requote: true }
  });
  assert.equal(recover.mock.callCount(), 0);
  await assert.rejects(provider.resumeStart('uncertain', 'image-quote'), {
    code: 'SUBMISSION_UNKNOWN', details: { requestId: 'uncertain' }
  });
  response = { c: 'QUOTE_EXPIRED', d: { requote: true } };
  const expired = { code: 'QUOTE_EXPIRED', details: { requestId: 'uncertain', requote: true } };
  await assert.rejects(provider.resumeStart('uncertain', 'image-quote'), expired);
  await assert.rejects(provider.generate({ requestId: 'uncertain', quoteId: 'image-quote' }), expired);
  assert.equal(recover.mock.callCount(), 2);
});

test('legacy official quotes and tasks survive migration and concurrent journal updates', async t => {
  const path = join(await directory(t), 'journal.json');
  const quote = { user: 'account', quoteId: 'old-quote', name: 'old lamp', expiresAt: 1, amount: 84, availableCredit: 91 };
  const task = { user: 'account', requestId: 'old', quoteId: 'old-quote', name: 'old lamp', taskId: 'old-task',
    generationState: 'RUNNING', localState: 'PENDING', nextPoll: 1 };
  await writeFile(path, JSON.stringify({ version: 1, installation: 'old-installation',
    grants: [{ user: 'account', ciphertext: 'obsolete' }], quotes: [quote], intents: [task] }));
  const store = new OfficialGenerationStore(path);
  const expected = { version: 2, quotes: [{ ...quote, mode: 'text' }], intents: [task] };
  assert.deepEqual(await store.read(), expected);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), expected);
  await Promise.all(['a', 'b'].map(user => store.update(s => {
    s.intents.push({ ...task, user });
  })));
  const reloaded = await new OfficialGenerationStore(path).read();
  assert.deepEqual(reloaded.intents.map(item => item.user), ['account', 'a', 'b']);
  await writeFile(path, '{broken');
  await assert.rejects(new OfficialGenerationStore(path).read());
});

test('a manual ledger review survives restart without polling and can be refreshed by task ID', async t => {
  const dir = await directory(t);
  const store = new OfficialGenerationStore(join(dir, 'journal-beta.json'));
  await store.update(journal => journal.intents.push({
    user: 'account', requestId: 'request', taskId: 'task', quoteId: 'quote', name: 'lamp',
    generationState: 'SUBMISSION_UNKNOWN', settlementState: 'REVIEW', localState: 'PENDING', nextPoll: 0
  }));
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const responses = [
    { generationState: 'SUBMISSION_UNKNOWN', settlementState: 'REVIEW', terminal: false, pollAfterMs: 8000 },
    { generationState: 'FAILED', settlementState: 'REVIEW', deliveryState: 'FAILED', terminal: true, busId: '8201642' },
    { generationState: 'FAILED', settlementState: 'RELEASED', deliveryState: 'FAILED', terminal: true }
  ];
  const login = {
    read: t.mock.fn(async () => ({ id: 'account' })),
    modelGenerationRequest: t.mock.fn(async (path, init) => {
      assert.equal(path, '/tasks/task');
      assert.equal(init.method, 'GET');
      const status = responses.shift();
      assert.ok(status);
      return Response.json({ c: '0', d: { taskId: 'task', ...status } });
    })
  };
  const open = () => new OfficialModelGenerationProvider(dir, 'beta', login, () => {}, async () => undefined, {}, async () => true);
  const provider = open();
  await provider.poll();
  now += 8001;
  await provider.poll();
  assert.equal(login.modelGenerationRequest.mock.callCount(), 2);
  const reopened = open();
  now += 60000;
  await reopened.poll();
  assert.equal(login.read.mock.callCount(), 2);
  const updated = await reopened.get({ taskId: 'task' });
  assert.equal(updated.busId, '8201642');
  assert.equal(updated.settlementState, 'RELEASED');
  assert.equal(updated.pollAfterMs, undefined);
  now += 60000;
  await reopened.poll();
  assert.equal(login.modelGenerationRequest.mock.callCount(), 3);
});

test('an explicit query can restart delivery after a terminal download URL expires', async t => {
  const dir = await directory(t);
  const store = new OfficialGenerationStore(join(dir, 'journal-beta.json'));
  await store.update(journal => journal.intents.push({
    user: 'account', requestId: 'request', taskId: 'task', quoteId: 'quote', name: 'lamp',
    generationState: 'SUCCEEDED', settlementState: 'COMMITTED', deliveryState: 'EXPIRED',
    localState: 'EXPIRED', remoteTerminal: true, nextPoll: 0
  }));
  const login = {
    read: async () => ({ id: 'account' }),
    modelGenerationRequest: t.mock.fn(async () => Response.json({ c: '0', d: {
      taskId: 'task', generationState: 'SUCCEEDED', settlementState: 'COMMITTED', deliveryState: 'PENDING',
      terminal: false, pollAfterMs: 8000
    } }))
  };
  const provider = new OfficialModelGenerationProvider(dir, 'beta', login, () => {}, async () => undefined, {}, async () => true);
  await provider.poll();
  assert.equal(login.modelGenerationRequest.mock.callCount(), 0);
  const refreshed = await provider.get({ taskId: 'task' });
  assert.equal(refreshed.localState, 'RETRY');
  assert.ok(refreshed.pollAfterMs > 0);
  assert.equal(login.modelGenerationRequest.mock.callCount(), 1);
});

test('G1 verifies the expected digest and declared length and removes its temporary file', async t => {
  const path = await directory(t);
  const data = await createTriangleGlb();
  const sha = createHash('sha256').update(data).digest('hex');
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.Authorization, undefined);
    return new Response(data);
  });
  const url = 'https://models.example/model.glb';
  assert.deepEqual(await official(url, ['models.example'], sha, path, data.length), { bytes: data, sha256: sha });
  await assert.rejects(official(url, ['models.example'], '0'.repeat(64), path), { code: 'INVALID_GLB' });
  await assert.rejects(official(url, ['models.example'], sha, path, data.length + 1), { code: 'INVALID_GLB' });
  assert.deepEqual(await readdir(path), []);
});

test('an official GLB download is imported and its verified identity is reported', async t => {
  const glb = await createTriangleGlb();
  const artifactId = createHash('sha256').update(glb).digest('hex');
  const reports = [];
  const login = {
    read: async () => ({ id: 'account' }),
    modelGenerationRequest: async (path, request) => {
      let data;
      switch (path) {
        case '/quotes':
          data = { quoteId: 'q', amount: 12, availableCredit: 100, mode: 'text', expiresAt: Date.now() + 60000 };
          break;
        case '/tasks': data = { taskId: 'task', generationState: 'RUNNING', busId: '9007199254740993' }; break;
        case '/tasks/task':
          data = { taskId: 'task', generationState: 'SUCCEEDED', settlementState: 'COMMITTED', terminal: true, deliveryState: 'AVAILABLE',
            downloadUrl: 'https://models.example/result.glb', artifactId, byteLength: glb.length };
          break;
        case '/settings': data = { available: true, downloadHosts: ['models.example'] }; break;
        case '/tasks/task/delivery-reports': reports.push(JSON.parse(request.body)); data = { received: true }; break;
        default: assert.fail(path);
      }
      return Response.json({ c: '0', d: data });
    }
  };
  t.mock.method(globalThis, 'fetch', async () => new Response(glb));
  const library = { exists: async () => false, importAsset: t.mock.fn(async (id, name, bytes) => {
    assert.equal(name, 'Lamp'); assert.deepEqual(Buffer.from(bytes), glb);
  }) };
  const provider = new OfficialModelGenerationProvider(await directory(t), 'beta', login,
    () => {}, async () => undefined, library, async () => true);
  const quote = await provider.quote({ mode: 'text', prompt: 'Lamp' });
  assert.deepEqual(await provider.listGeneratingAssets('account'), []);
  const task = await provider.generate({ quoteId: quote.quoteId, requestId: 'glb-receipt' });
  const [card] = await provider.listGeneratingAssets('account');
  assert.equal(task.busId, '9007199254740993');
  assert.equal(card.busId, task.busId);
  assert.equal(card.phase, 'generating');
  assert.equal(card.name, 'Lamp');
  assert.equal(card.provider, 'Lux3D');
  assert.deepEqual(await provider.listGeneratingAssets('other-account'), []);
  // The import queues a delivery report. The next poll sends it and commits the acknowledgement.
  await provider.poll();
  await provider.poll();
  const state = await provider.get({ taskId: task.taskId });
  assert.equal(state.pollAfterMs, undefined, 'The stored task must have no pending delivery report');
  assert.equal(state.localState, 'STORED');
  assert.equal(state.localAssetId, library.importAsset.mock.calls[0].arguments[0]);
  assert.equal(state.busId, task.busId);
  assert.deepEqual(library.importAsset.mock.calls[0].arguments[3], {
    id: card.id, startedAt: card.startedAt, provider: 'Lux3D', busId: task.busId
  });
  assert.deepEqual(await provider.listGeneratingAssets('account'), []);
  assert.equal(library.importAsset.mock.callCount(), 1);
  assert.deepEqual(reports, [{ artifactId, result: 'IMPORTED', byteLength: glb.length }]);
});

test('G1 refuses redirects outside the configured result hosts before fetching them', async t => {
  const path = await directory(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 302, headers: { location: 'https://elsewhere.example/model.glb' }
  }));
  await assert.rejects(official('https://models.example/result', ['models.example'], '0'.repeat(64), path), { code: 'DOWNLOAD_HOST_DENIED' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('G1 reports an expired download separately from oversized responses', async t => {
  const path = await directory(t);
  let response = new Response(null, { status: 410 });
  t.mock.method(globalThis, 'fetch', async () => response);
  const read = () => official('https://models.example/model', ['models.example'], '0'.repeat(64), path);
  await assert.rejects(read, { code: 'DOWNLOAD_EXPIRED' });
  response = new Response('x', { headers: { 'Content-Length': String(50 * 1024 * 1024) } });
  await assert.rejects(read, { code: 'INVALID_GLB' }); // Within the limit, but the body is truncated.
  response = new Response('x', { headers: { 'Content-Length': String(50 * 1024 * 1024 + 1) } });
  await assert.rejects(read, { code: 'FILE_TOO_LARGE' });
  assert.deepEqual(await readdir(path), []);
});

test('custom model delivery preserves GLBs above 50 MiB and enforces the library ceiling', async t => {
  const { maxAssetBytes } = require('../dist/node/shared/asset-limits');
  const dir = await directory(t);
  const fixture = await createTriangleGlb();
  const glb = Buffer.alloc(50 * 1024 * 1024 + 4);
  fixture.copy(glb);
  const binHeader = 20 + fixture.readUInt32LE(12);
  assert.equal(fixture.toString('ascii', binHeader + 4, binHeader + 7), 'BIN');
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(glb.length - binHeader - 8, binHeader);
  let response = new Response(glb, { headers: { 'Content-Length': String(glb.length) } });
  t.mock.method(globalThis, 'fetch', async () => response);
  const download = () => downloadModelGlb({ address: 'https://models.example/model.glb', directory: dir,
    policy: { kind: 'provider-result', configuredOrigin: 'https://models.example' } });
  const result = await download();
  assert.equal(result.bytes.length, glb.length);
  assert.equal(result.sha256, createHash('sha256').update(glb).digest('hex'));
  response = new Response('x', { headers: { 'Content-Length': String(maxAssetBytes + 1) } });
  await assert.rejects(download, { code: 'FILE_TOO_LARGE' });
  assert.deepEqual(await readdir(dir), []);
});

test('provider-issued GLB addresses stay on approved public HTTPS hosts and produce a local digest', async t => {
  const { EventEmitter } = require('node:events');
  const { Readable } = require('node:stream');
  const data = await createTriangleGlb();
  const dir = await directory(t);
  const download = address => downloadModelGlb({ address, directory: dir, policy: { kind: 'provider-result' } });
  const ips = [{ family: 4, address: '93.184.216.34' }];
  t.mock.method(require('node:dns/promises'), 'lookup', async () => ips);
  let location;
  const http = t.mock.method(require('node:https'), 'request', (url, options, receive) => {
    assert.equal(url.hostname, 'model.cdn.example');
    assert.equal(options.family, 4);
    options.lookup(url.hostname, {}, (error, ip) => { assert.equal(error, null); assert.equal(ip, ips[0].address); });
    assert.deepEqual(options.headers, { 'Accept-Encoding': 'identity' });
    const request = new EventEmitter();
    request.end = () => receive(Object.assign(Readable.from([data]), {
      statusCode: location ? 302 : 200, headers: location ? { location } : { 'content-length': String(data.length) }
    }));
    return request;
  });
  const url = 'https://model.cdn.example/asset';
  assert.deepEqual(await download(url), { bytes: data, sha256: createHash('sha256').update(data).digest('hex') });
  location = 'https://other.example/file';
  await assert.rejects(download(url), { code: 'DOWNLOAD_HOST_DENIED' });
  await assert.rejects(download('https://[::1]/file'), { code: 'DOWNLOAD_HOST_DENIED' });
  ips.push({ family: 4, address: '127.0.0.1' });
  await assert.rejects(download(url), { code: 'DOWNLOAD_HOST_DENIED' });
  assert.equal(http.mock.callCount(), 2);
  assert.deepEqual(await readdir(dir), []);
});

for (const hostname of ['openapi.cdn.tripo3d.com', 'assets.meshy.ai', 'assets.meshy.cn']) {
  test(hostname + " uses verified CDN addresses and keeps asset details out of DNS", async t => {
    const { fetchProviderResult } = require('../dist/node/desktop/model-download-host');
    const { EventEmitter } = require('node:events');
    const url = new URL('https://' + hostname + '/models/asset.glb?signature=private');
    let localIP = '198.18.2.36';
    let publicIP = '93.184.216.34';
    t.mock.method(require('node:dns/promises'), 'lookup', async () => [{ address: localIP, family: 4 }]);
    const dns = t.mock.method(globalThis, 'fetch', async (address, options) => {
      assert.equal(address, 'https://dns.alidns.com/resolve?name=' + hostname + '&type=A');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.headers, undefined);
      return Response.json({ Status: 0, Answer: [{ type: 1, data: publicIP }] });
    });
    const https = t.mock.method(require('node:https'), 'request', (target, options, receive) => {
      assert.equal(target.href, url.href);
      options.lookup(hostname, {}, (err, address) => { assert.equal(err, null); assert.equal(address, publicIP); });
      const req = new EventEmitter();
      req.end = () => receive({ headers: {}, statusCode: 204, resume() {} });
      return req;
    });
    const signal = AbortSignal.timeout(2000);
    assert.equal((await fetchProviderResult(url, signal)).status, 204);
    localIP = publicIP;
    assert.equal((await fetchProviderResult(url, signal)).status, 204);
    assert.equal(dns.mock.callCount(), 1, 'Direct public DNS answers must skip the fallback resolver');
    localIP = '198.18.2.36';
    publicIP = '127.0.0.1';
    await assert.rejects(fetchProviderResult(url, signal), { code: 'DOWNLOAD_HOST_DENIED' });
    await assert.rejects(fetchProviderResult(new URL('https://other.example/file'), signal), { code: 'DOWNLOAD_HOST_DENIED' });
    localIP = '10.0.0.1';
    await assert.rejects(fetchProviderResult(url, signal), { code: 'DOWNLOAD_HOST_DENIED' });
    assert.equal(dns.mock.callCount(), 2);
    assert.equal(https.mock.callCount(), 2);
  });
}
