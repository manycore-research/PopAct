const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { dirname } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { luxRealSite } = require('../dist/node/desktop/luxreal-site');

const loginPath = require.resolve('../dist/node/desktop/luxreal-login');
const preload = readFileSync(require.resolve('../dist/node/desktop/luxreal-login-preload'), 'utf8');
const site = luxRealSite('cn');

function loadLogin(electron, logger = console) {
  const exports = {};
  const localRequire = createRequire(loginPath);
  runInNewContext(readFileSync(loginPath, 'utf8'), {
    exports, AbortController, AbortSignal, URL, __dirname: dirname(loginPath),
    process, setTimeout, clearTimeout, console: logger,
    require(name) {
      if (name === 'electron') return electron;
      if (name === './luxreal-login-loading') return { showLuxRealLoginLoading: () => () => {} };
      return localRequire(name);
    }
  });
  return exports;
}

async function openLogin(t, language = 'zh-CN', loginSite = site) {
  const ipc = new EventEmitter();
  const mainFrame = { origin: loginSite.origin };
  const child = new EventEmitter();
  child.webContents = Object.assign(new EventEmitter(), { ipc, mainFrame, setWindowOpenHandler() {} });
  let destroyed = false;
  child.isDestroyed = () => destroyed;
  child.destroy = () => {
    destroyed = true;
    child.emit('closed');
  };
  const navigation = new Promise(resolve => {
    child.loadURL = async url => {
      child.webContents.emit('did-navigate');
      resolve(url);
    };
  });
  t.after(() => { if (!child.isDestroyed()) child.destroy(); });

  let signedIn = false;
  let localeCookie;
  let cookieAtWindowCreation;
  const webSession = {
    cookies: { async set(cookie) { localeCookie = cookie; } },
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
    async fetch(url) {
      if (!signedIn) return Response.json({ c: 100001 });
      const d = url.endsWith('/credit') ? { availableCredit: 7 } : { obsUserId: 'alice' };
      return Response.json({ c: 0, d });
    }
  };
  const { createLuxRealLogin } = loadLogin({
    BrowserWindow: function () {
      cookieAtWindowCreation = localeCookie;
      return child;
    },
    session: { fromPartition: () => webSession }
  });
  const accounts = [];
  const login = createLuxRealLogin({}, '', loginSite, async account => { accounts.push(account); }).signIn(language);
  t.after(() => login);
  const loginUrl = await Promise.race([navigation, login]);

  let notify;
  let dialog;
  runInNewContext(preload, {
    require: () => ({ ipcRenderer: {
      on() {},
      send: channel => ipc.emit(channel, { senderFrame: mainFrame })
    } }),
    process: { isMainFrame: true },
    window: { location: new URL(loginUrl) },
    URLSearchParams,
    document: { getElementById: id => id === 'LUXREAL_LOGIN' ? dialog : { firstElementChild: {} } },
    requestAnimationFrame: callback => callback(),
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() { notify = this.callback; }
      disconnect() { notify = undefined; }
    }
  });
  return {
    child, ipc, accounts, login, loginUrl, cookieAtWindowCreation,
    setDialog(visible) {
      dialog = visible ? {} : undefined;
      notify?.();
    },
    authenticate() { signedIn = true; }
  };
}

test('dismissing the web login dialog closes the PopAct login window and returns signed out', async t => {
  const { child, ipc, accounts, login, setDialog } = await openLogin(t);
  assert.ok(!child.isDestroyed(), 'loading the workbench alone must not close the popup');
  setDialog(true);
  ipc.emit('studio:luxreal-login-closed', { senderFrame: { origin: site.origin } });
  assert.ok(!child.isDestroyed(), 'a same-origin subframe must not close the popup');
  setDialog(false);
  assert.ok(child.isDestroyed());
  assert.equal(await login, undefined);
  assert.deepEqual(accounts, []);
});

test('closing the web login dialog after authenticating still verifies and saves the account', async t => {
  const { child, accounts, login, setDialog, authenticate } = await openLogin(t);
  setDialog(true);
  authenticate();
  setDialog(false);
  assert.ok(child.isDestroyed());
  const account = await login;
  assert.equal(account.id, 'alice');
  assert.equal(account.siteKey, site.key);
  assert.equal(account.availableCredit, 7);
  assert.deepEqual(accounts, [account]);
});

test('the selected site opens directly with the PopAct language already set', async t => {
  for (const [region, language, domain, locale] of [
    ['cn', 'en', 'luxreal.com', 'en_US'],
    ['global', 'zh-CN', 'luxreal.ai', 'zh_CN'],
    ['global', 'ja', 'luxreal.ai', 'ja_JP'],
    ['global', 'ko', 'luxreal.ai', 'ko_KR'],
    ['global', 'es', 'luxreal.ai', 'es_ES']
  ]) {
    await t.test(`${region} / ${language}`, async subtest => {
      const loginSite = luxRealSite(region);
      const { loginUrl, cookieAtWindowCreation, child, login } = await openLogin(subtest, language, loginSite);
      assert.equal(loginUrl, loginSite.origin + '/create-video?studioLogin=1');
      assert.equal(cookieAtWindowCreation.name, 'qh-locale');
      assert.equal(cookieAtWindowCreation.domain, domain);
      assert.equal(cookieAtWindowCreation.value, locale);
      child.destroy();
      assert.equal(await login, undefined);
    });
  }
});

test('restoring a session with only the login language cookie skips account lookup', async t => {
  const fetch = t.mock.fn();
  const { createLuxRealLogin } = loadLogin({ session: { fromPartition: () => ({
    fetch, cookies: { get: async () => [{ name: 'qh-locale' }] },
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {}
  }) } });
  const login = createLuxRealLogin({}, '', site, async () => {});
  assert.equal(await login.read(), undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a restored domestic session uses its original partition and reports the model endpoint on HTTP failure', async t => {
  const fetch = t.mock.fn(async url => url.includes('/v1/studio/media/')
    ? new Response(null, { status: 404 })
    : Response.json({ c: 0, d: { obsUserId: 'alice' } }));
  const fromPartition = t.mock.fn(() => ({
    fetch, cookies: { get: async () => [{}] }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}
  }));
  const error = t.mock.fn();
  const { createLuxRealLogin } = loadLogin({ session: { fromPartition } }, { error });
  const login = createLuxRealLogin({}, '', site, async () => {});
  const account = await login.read();
  assert.equal(account.siteKey, site.key);
  assert.equal(fromPartition.mock.calls[0].arguments[0], 'persist:luxreal-production');
  assert.equal((await login.mediaRequest('models?kind=image')).status, 404);
  assert.ok(fetch.mock.calls.every(call => new URL(call.arguments[0]).origin === site.origin));
  const [message, diagnostic] = error.mock.calls[0].arguments;
  assert.equal(message, '[OfficialMedia] HTTP error');
  assert.equal(diagnostic.siteKey, 'production');
  assert.equal(diagnostic.origin, 'https://www.luxreal.com');
  assert.equal(diagnostic.route, '/v1/studio/media/models?kind=image');
  assert.equal(diagnostic.status, 404);
});

test('a site change during account verification prevents the task POST', async t => {
  let finishVerification;
  const fetch = t.mock.fn(() => new Promise(resolve => { finishVerification = resolve; }));
  const { createLuxRealLogin } = loadLogin({ session: { fromPartition: () => ({
    fetch, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}
  }) } });
  const login = createLuxRealLogin({}, '', site, async () => {});
  let current = true;
  const pending = login.mediaRequest('tasks', { quote_id: 'q1' }, 'alice', () => {
    if (!current) throw new Error('SIGN_IN_REQUIRED');
  });
  current = false;
  finishVerification(Response.json({ c: 0, d: { obsUserId: 'alice' } }));
  await assert.rejects(pending, /SIGN_IN_REQUIRED/);
  assert.equal(fetch.mock.callCount(), 1);
});
