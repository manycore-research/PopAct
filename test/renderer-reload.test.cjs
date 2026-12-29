const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { rspack } = require('@rspack/core');
const config = require('../rspack.config.cjs');
const { isDevelopmentReload } = require('../dist/node/desktop/page-navigation');

test('only the development entry can reload itself when the HMR client misses an update', () => {
  const dev = new URL('http://127.0.0.1:38123');
  const frame = { url: dev.href };
  const reload = { url: dev.href, isMainFrame: true, frame, initiator: frame };
  assert.equal(isDevelopmentReload(dev, reload), true);
  assert.equal(isDevelopmentReload(undefined, reload), false);
  assert.equal(isDevelopmentReload(dev, { ...reload, isMainFrame: false }), false);
  assert.equal(isDevelopmentReload(dev, { ...reload, frame: null }), false);
  assert.equal(isDevelopmentReload(dev, { ...reload, initiator: { url: 'studio-web://scene/' } }), false);
  for (const url of [dev.href + 'other', dev.href + '?redirect', 'http://127.0.0.1:38124/', 'https://example.com/']) {
    assert.equal(isDevelopmentReload(dev, { ...reload, url }), false, url);
    assert.equal(isDevelopmentReload(dev, { ...reload, frame: { url }, initiator: null }), false, url);
  }
});

test('a delayed client can fetch every hot update after consecutive renderer builds', async t => {
  const root = await mkdtemp(join(tmpdir(), 'popact-hmr-'));
  const entry = join(root, 'entry.js');
  const output = join(root, 'dist');
  const { clean } = config({}, { mode: 'development' }).output;
  const compiler = rspack({
    mode: 'development', devtool: false, entry, output: { path: output, clean },
    plugins: [new rspack.HotModuleReplacementPlugin()]
  });
  t.after(async () => {
    await new Promise(resolve => compiler.close(resolve));
    await rm(root, { force: true, recursive: true });
  });
  const hashes = [];
  for (let i = 0; i < 4; i++) {
    await writeFile(entry, 'console.log(' + i + ');');
    const stats = await new Promise((resolve, reject) => {
      compiler.run((error, result) => error ? reject(error) : resolve(result));
    });
    assert.equal(stats.hasErrors(), false, stats.toString());
    hashes.push(stats.hash);
  }
  assert.equal(new Set(hashes).size, 4);
  for (const hash of hashes.slice(0, -1)) {
    const manifest = JSON.parse(await readFile(join(output, 'main.' + hash + '.hot-update.json'), 'utf8'));
    assert.ok(manifest.c.includes('main'));
    const chunk = await readFile(join(output, 'main.' + hash + '.hot-update.js'), 'utf8');
    assert.ok(chunk.length);
  }
  assert.equal(config().output.clean, true);
});
