const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { restoreSession } = require('../dist/node/shared/session');
const { SessionStore } = require('../dist/node/desktop/session-store');
const { luxRealSite, openSitePreferences, resolveLoginRegion, suggestedRegion } = require('../dist/node/desktop/luxreal-site');
const { browserGoogleLogin, googleLoginUrl } = require('../dist/node/desktop/browser-google-login');

const day = 86_400_000;
const since = Date.UTC(2026, 0, 1);

test('the system browser returns a UIC result to the initiating overseas login', async () => {
  const site = luxRealSite('global');
  const start = site.origin + '/passport/api/sns/oauth/login?redirectUrl=%2Fpub%2Fsaas%2Fuic%2Fsns%2Fauth' +
    '&appCode=LuxrealAiOpenGoogle&type=google&strategy=SNS_CODE&iss=';
  const passport = googleLoginUrl(site.origin, start);
  assert.equal(passport.href, start);
  assert.equal(googleLoginUrl(site.origin, start.replace(site.origin, 'https://example.com')), undefined);
  assert.equal(googleLoginUrl(site.origin, start.replace('SNS_CODE', 'other')), undefined);

  const callback = { type: 'UIC_SNS_AUTH_CB', status: 12, data: { authCode: 'one-time-code', email: 'a@example.com' } };
  const result = await browserGoogleLogin(passport, async address => {
    const local = new URL(address);
    assert.equal(local.hostname, '127.0.0.1');
    const page = await fetch(local);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.ok((await page.text()).includes(start));
    const post = (origin, message) => fetch(local, { method: 'POST', headers: { Origin: origin,
      'Content-Type': 'application/json' }, body: JSON.stringify(message) });
    assert.equal((await post(site.origin, callback)).status, 400);
    assert.equal((await post(local.origin, { ...callback, data: {} })).status, 400);
    await post(local.origin, callback);
  }, AbortSignal.timeout(5000));
  assert.deepEqual(result, callback);
});

test('a fresh install suggests a region without committing it until login', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-site-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(suggestedRegion('CN'), 'cn');
  assert.equal(suggestedRegion('SG'), 'global');
  assert.equal(suggestedRegion(''), null);
  const preferences = openSitePreferences(directory);
  assert.deepEqual(await preferences.read(), {});
  await mkdir(join(directory, 'projects'));
  assert.deepEqual(await openSitePreferences(directory).read(), {});
  await preferences.update(sites => { sites.production = 'global'; });
  assert.deepEqual(await openSitePreferences(directory).read(), { production: 'global' });
});

test('only the first login looks up the IP country, regardless of system region', async t => {
  const lookup = t.mock.fn(async () => Response.json({ country: 'CN' }));
  assert.equal(await resolveLoginRegion('global', 'cn', lookup), 'global');
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(await resolveLoginRegion(undefined, 'global', lookup), 'cn');
  assert.equal(lookup.mock.callCount(), 1);
  const [url, options] = lookup.mock.calls[0].arguments;
  assert.equal(url, 'https://api.country.is/');
  assert.equal(options.credentials, 'omit');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(await resolveLoginRegion(undefined, 'cn', async () => Response.json({ country: 'US' })), 'global');
});

test('unavailable or unusable IP results fall back to the system region', async () => {
  for (const lookup of [
    async () => { throw new DOMException('Timed out', 'TimeoutError'); },
    async () => new Response(null, { status: 429 }),
    async () => new Response('invalid JSON'),
    async () => Response.json({ country: null }),
    async () => Response.json({ country: 'unknown' })
  ]) {
    assert.equal(await resolveLoginRegion(undefined, 'cn', lookup), 'cn');
    assert.equal(await resolveLoginRegion(undefined, 'global', lookup), 'global');
  }
});

test('existing projects alone do not imply a previous login, and legacy China partition keys are preserved', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-site-upgrade-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'projects'));
  assert.deepEqual(await openSitePreferences(directory).read(), {});
  assert.deepEqual(luxRealSite('cn'), { region: 'cn', key: 'production', origin: 'https://www.luxreal.com' });
  assert.deepEqual(luxRealSite('global'), { region: 'global', key: 'production-global', origin: 'https://www.luxreal.ai' });
});

test('loading old site preferences drops test settings and preserves the production region', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-retired-site-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, 'luxreal-sites.json');
  for (const current of [{}, { production: 'global' }]) {
    await writeFile(filename, JSON.stringify({ sit: 'global', beta: 'cn', testEnvironment: 'sit', ...current }));
    assert.deepEqual(await openSitePreferences(directory).read(), current);
    assert.deepEqual(JSON.parse(await readFile(filename, 'utf8')), current);
  }
});

test('skip suppresses the welcome screen for exactly seven days', () => {
  const skipped = { kind: 'skipped', since };
  assert.deepEqual(restoreSession(skipped, since + 7 * day - 1), { kind: 'guest' });
  assert.deepEqual(restoreSession(skipped, since + 7 * day), { kind: 'welcome' });
});

test('empty, future and malformed preferences open the welcome screen', () => {
  for (const record of [null, {}, { kind: 'skipped', since: since + day }, { kind: 'skipped', since: 'today' }]) {
    assert.deepEqual(restoreSession(record, since), { kind: 'welcome' });
  }
});

test('the next launch reads the last choice and sign-out removes the saved session', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-account-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'session.json');
  const store = new SessionStore(file);
  assert.equal((await store.read()).kind, 'welcome');
  await store.skip();
  assert.equal((await new SessionStore(file).read()).kind, 'guest');
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8'))).sort(), ['kind', 'since']);
  await store.clear();
  assert.equal((await new SessionStore(file).read()).kind, 'welcome');
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  await writeFile(file, 'broken json');
  assert.equal((await store.read()).kind, 'welcome');
});
