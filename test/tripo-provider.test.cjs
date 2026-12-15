require('./fixtures/deployment-hosts.cjs');
const assert = require('node:assert/strict');
const test = require('node:test');
const { uploadTripoImage, submitTripoTask, pollTripoTask, normalizeTripoEndpoint } = require('../dist/node/desktop/tripo-provider');

const config = { endpoint: 'https://proxy.example/provider/tripo/v3/', apiKey: 'local-test-key', model: 'test-model' };
const envelope = data => Response.json({ code: 0, data });
const text = { mode: 'text', prompt: 'A brass desk lamp' };

test('custom Tripo text requests use the selected origin, proxy path, model and Bearer key', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://proxy.example/provider/tripo/v3/generation/text-to-model');
    assert.equal(options.headers.Authorization, 'Bearer local-test-key');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.deepEqual(JSON.parse(options.body), { model: 'test-model', prompt: text.prompt });
    return envelope({ task_id: 'tripo_task_1' });
  });
  assert.equal(await submitTripoTask(config, text), 'tripo_task_1');
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(normalizeTripoEndpoint('https://api.example'), 'https://api.example/v3');
  assert.throws(() => normalizeTripoEndpoint('https://user:secret@api.example/v3'));
  assert.throws(() => normalizeTripoEndpoint('http://api.example/v3'));
  await assert.rejects(submitTripoTask(config, { mode: 'text', prompt: 'x'.repeat(1025) }), { code: 'INVALID_INPUT' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('single-image requests upload only the selected file, then send its returned token', async t => {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer local-test-key');
    if (url.endsWith('/files')) {
      assert.equal(options.headers['Content-Type'], undefined);
      const file = options.body.get('file');
      assert.equal(file.name, 'reference.png');
      assert.equal(file.type, 'image/png');
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()), png);
      return envelope({ file_token: 'file_uploaded' });
    }
    assert.equal(url, 'https://proxy.example/provider/tripo/v3/generation/image-to-model');
    assert.deepEqual(JSON.parse(options.body), { model: 'test-model', input: 'file_uploaded' });
    return envelope({ task_id: 'image_task' });
  });
  const fileToken = await uploadTripoImage(config, png, 'image/png');
  assert.equal(await submitTripoTask(config, { mode: 'image', fileToken, mime: 'image/png' }), 'image_task');
  await assert.rejects(uploadTripoImage(config, png, 'image/jpeg'), { code: 'INVALID_IMAGE' });
  assert.equal(fetch.mock.callCount(), 2);
});

test('a lost, redirected or malformed create response stays unknown and is never reposted', async t => {
  const responses = [
    new Error('proxy.example/secrets'),
    new Response(null, { status: 307, headers: { location: 'https://cdn.example/collect' } }),
    envelope({ input: 'private-body' }),
    new Response('private-provider-trace', { status: 503 }),
    Response.json({ code: 9876, message: 'unrecognized proxy outcome' }),
    new Response(null, { status: 409 })
  ];
  const attempts = responses.length;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).origin, 'https://proxy.example');
    assert.equal(options.redirect, 'manual');
    const result = responses.shift();
    if (result instanceof Error) throw result;
    return result;
  });
  for (let i = 0; i < attempts; i++) {
    await assert.rejects(submitTripoTask(config, text), { code: 'SUBMISSION_UNKNOWN', message: 'SUBMISSION_UNKNOWN' });
    assert.equal(fetch.mock.callCount(), i + 1);
  }
});

test('status exposes only the authenticated task’s own temporary model URL', async t => {
  const signed = 'https://cdn.example/model.glb?signature=private';
  let data = { task_id: 'mine', type: 'text_to_model', status: 'success', progress: 100,
    output: { model_url: signed, rendered_image_url: 'https://cdn.example/preview.png' }, input: 'secret-prompt' };
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://proxy.example/provider/tripo/v3/tasks/mine');
    assert.equal(options.headers.Authorization, 'Bearer local-test-key');
    return envelope(data);
  });
  assert.deepEqual(await pollTripoTask(config, 'mine'), { state: 'succeeded', progress: 100, downloadUrl: signed });
  assert.equal(fetch.mock.callCount(), 1);
  data = { ...data, task_id: 'other' };
  await assert.rejects(pollTripoTask(config, 'mine'), { code: 'PROVIDER_INVALID_RESPONSE' });
  data = { ...data, task_id: 'mine', output: { model_url: 'http://unsafe.example/file' } };
  await assert.rejects(pollTripoTask(config, 'mine'), { code: 'PROVIDER_INVALID_OUTPUT' });
  data = { ...data, status: 'expired' };
  assert.deepEqual(await pollTripoTask(config, 'mine'), { state: 'failed', progress: 100, errorCode: 'PROVIDER_TASK_FAILED' });
  await assert.rejects(pollTripoTask(config, '../foreign'), { code: 'INVALID_INPUT' });
});

test('an explicit credit rejection remains distinguishable from an unknown submission', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { code: 2010, message: 'do not surface raw provider messages' }, { status: 403 }));
  await assert.rejects(submitTripoTask(config, text),
    { code: 'PROVIDER_INSUFFICIENT_CREDIT', message: 'PROVIDER_INSUFFICIENT_CREDIT' });
});

test('OneAPI polls the response itself and only accepts a GLB from a generation call', async t => {
  const gateway = { ...config, endpoint: 'https://gateway.example.invalid' };
  let reply = { id: 'resp_1', status: 'queued' };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://gateway.example.invalid/v1/responses/resp_1');
    assert.equal(options.method, 'GET');
    return Response.json(reply);
  });
  assert.equal((await pollTripoTask(gateway, 'resp_1')).state, 'pending');
  reply.status = 'in_progress';
  assert.equal((await pollTripoTask(gateway, 'resp_1')).state, 'running');
  reply.status = 'failed';
  assert.equal((await pollTripoTask(gateway, 'resp_1')).state, 'failed');
  reply.output = [{ error: { code: 'insufficient_quota', message: 'See https://example.invalid/private?sig=fixture' } }];
  assert.deepEqual(await pollTripoTask(gateway, 'resp_1'), { state: 'failed', errorCode: 'PROVIDER_INSUFFICIENT_CREDIT' });
  reply.output = [];
  reply.error = { code: 'server_error', message: 'upstream: ' + JSON.stringify({
    error_code: 1001, error_message: 'Failed to fetch or upload input image',
    input: { resource_url: 'https://example.invalid/input.json?sig=private' }
  }) };
  assert.deepEqual(await pollTripoTask(gateway, 'resp_1'), { state: 'failed', errorCode: 'PROVIDER_IMAGE_UNAVAILABLE' });
  reply = { id: 'resp_other', status: 'completed' };
  await assert.rejects(pollTripoTask(gateway, 'resp_1'), { code: 'PROVIDER_INVALID_RESPONSE' });
  reply = { id: 'resp_1', status: 'completed', output: [
    { type: 'message', content: [{ type: 'GLB', url: 'https://unused.example/model.glb' }] },
    { type: '3d_generation_call', content: [{ type: 'ZIP', url: 'https://unused.example/model.zip' }] }] };
  await assert.rejects(pollTripoTask(gateway, 'resp_1'), { code: 'PROVIDER_INVALID_OUTPUT' });
});
