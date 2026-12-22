const assert = require('node:assert/strict');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { createHash } = require('node:crypto');
const { mkdtemp, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { downloadModelGlb } = require('../dist/node/desktop/model-download');

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'studio-download-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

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
