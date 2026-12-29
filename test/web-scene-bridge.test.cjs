const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { WebSession } = require('../dist/node/shared/web-session');

test('desktop startup registers the Web and video protocols together before Electron is ready', () => {
  const main = readFileSync(join(__dirname, '../dist/node/desktop/main.js'), 'utf8');
  const calls = [...main.matchAll(/\.registerSchemesAsPrivileged\(\[([\s\S]*?)\]\)/g)];
  assert.equal(calls.length, 1, 'Electron accepts one scheme registration call');
  assert.match(calls[0][1], /scheme: 'studio-web'/, 'the editor can load sandboxed Web scenes');
  assert.match(calls[0][1], /scheme: 'studio-video'/, 'local video playback remains registered');
  assert.ok(calls[0].index < main.indexOf('.whenReady()'), 'scheme registration precedes app readiness');
});

test('old sessions and wrong frame acknowledgements cannot complete the active request', async () => {
  const session = new WebSession('new', data => {
    for (const patch of [{ session: 'old' }, { requestId: 0 }, { version: 2 }, { type: 'scene.ready' }, {}])
      session.receive({ ...data, type: 'frame.ready', ...patch });
  });
  const reply = await session.request('frame.render', 'frame.ready');
  assert.equal(reply.requestId, 1);
  assert.equal(reply.session, 'new');
  assert.equal(reply.type, 'frame.ready');
  assert.equal(reply.version, 1);
  const timeout = new WebSession('late', () => {}, 5);
  await assert.rejects(timeout.request('scene.init', 'scene.ready'), /timeout/);
  await assert.rejects(timeout.request('scene.init', 'scene.ready'), /unavailable/);
});
