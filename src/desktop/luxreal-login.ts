import { join } from 'node:path';
import { BrowserWindow, dialog, session, shell, type IpcMainEvent, type Session } from 'electron';
import type { LuxRealRegion, LuxRealSession } from '../shared/session';
import { browserGoogleLogin, googleLoginUrl, type GoogleLoginResult } from './browser-google-login';
import { luxRealLoginBackground, showLuxRealLoginLoading } from './luxreal-login-loading';
import { luxRealSite, type LuxRealSite } from './luxreal-site';

const userInfoPath = '/render/lss/api/user/common/user-info';
const creditPath = '/render/lss/api/user/credit';
const signInCheckIntervalMs = 2000;
const signInPageTimeoutMs = 15_000;

export async function chooseLuxRealLoginRegion(parent: BrowserWindow, suggested: LuxRealRegion, locale: string): Promise<LuxRealRegion | undefined> {
  const chinese = locale.startsWith('zh');
  const regions = ['cn', 'global'] as const;
  const labels = chinese ? ['国内站', '国际站'] : ['China', 'International'];
  const buttons = regions.map((region, index) => labels[index] + ' · ' + new URL(luxRealSite(region).origin).hostname);
  const { response } = await dialog.showMessageBox(parent, {
    type: 'question', title: 'LuxReal',
    message: chinese ? '选择 LuxReal 登录站点' : 'Choose your LuxReal sign-in site',
    buttons: [...buttons, chinese ? '取消' : 'Cancel'],
    defaultId: regions.indexOf(suggested), cancelId: buttons.length, noLink: true
  });
  return regions[response];
}

function avatarUrl(value: unknown, origin: string): string | null {
  if (typeof value !== 'string' || !value.trim() || !URL.canParse(value, origin)) return null;
  const url = new URL(value, origin);
  if (url.protocol === 'http:') url.protocol = 'https:';
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
}

async function query(webSession: Session, origin: string, path: string, signal?: AbortSignal) {
  try {
    const timeout = AbortSignal.timeout(8000);
    const response = await webSession.fetch(origin + path, {
      credentials: 'include', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json' }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    const body = await response.json().catch(() => null);
    const code = typeof body?.c === 'string' || typeof body?.c === 'number' ? String(body.c) : null;
    const ok = response.ok && code === '0';
    return { http: response.status, code,
      userId: ok && typeof body?.d?.obsUserId === 'string' ? body.d.obsUserId.trim() : '',
      name: ok && typeof body?.d?.userName === 'string' ? body.d.userName.trim() : '',
      avatar: ok ? avatarUrl(body?.d?.avatar, origin) : null,
      credit: ok && Number.isSafeInteger(body?.d?.availableCredit) ? Number(body.d.availableCredit) : null };
  } catch {
    return { http: null, code: null, userId: '', name: '', avatar: null, credit: null };
  }
}

export function createLuxRealLogin(parent: BrowserWindow, icon: string, site: LuxRealSite,
  onSignedIn: (account: LuxRealSession) => Promise<void>) {
  const { origin } = site;
  const uploadTokenUrl = origin + '/ous/api/token/generate';
  const webSession = session.fromPartition('persist:luxreal-' + site.key);
  webSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  webSession.setPermissionCheckHandler(() => false);
  let popup: BrowserWindow | undefined;
  let pending: Promise<LuxRealSession | undefined> | undefined;

  async function readAccount(verifiedUser?: Awaited<ReturnType<typeof query>>, signal?: AbortSignal) {
    const [user, credit] = await Promise.all([
      verifiedUser ?? query(webSession, origin, userInfoPath, signal), query(webSession, origin, creditPath, signal)
    ]);
    const account: LuxRealSession | undefined = user.userId ? {
      kind: 'signed-in', region: site.region, siteKey: site.key, id: user.userId, name: user.name, avatar: user.avatar, availableCredit: credit.credit
    } : undefined;
    return { user, account };
  }

  function createSignInWindow() {
    const googleEnabled = site.region === 'global';
    // macOS displays modal children as sheets without title-bar controls.
    const modal = process.platform !== 'darwin';
    const child = new BrowserWindow({ parent, modal, width: 1024, height: 800,
      title: 'LuxReal', icon, autoHideMenuBar: true,
      backgroundColor: luxRealLoginBackground,
      webPreferences: { session: webSession, sandbox: true, nodeIntegration: false, contextIsolation: true,
        preload: join(__dirname, 'luxreal-login-preload.js') } });
    let authorization: AbortController | undefined;
    function cancelAuthorization() {
      authorization?.abort();
      authorization = undefined;
    }
    child.once('closed', cancelAuthorization);
    child.webContents.on('did-start-navigation', event => {
      if (event.isMainFrame && !event.isSameDocument) cancelAuthorization();
    });
    child.webContents.setWindowOpenHandler(({ url, referrer }) => {
      const passport = googleEnabled && URL.parse(child.webContents.getURL())?.origin === origin &&
        (!referrer.url || URL.parse(referrer.url)?.origin === origin) && googleLoginUrl(origin, url);
      if (passport) {
        cancelAuthorization();
        const controller = new AbortController();
        authorization = controller;
        const deliver = (result: GoogleLoginResult) => {
          if (controller.signal.aborted || child.isDestroyed()) return;
          authorization = undefined;
          if (URL.parse(child.webContents.getURL())?.origin === origin) {
            child.webContents.send('studio:google-login-result', origin, JSON.stringify(result));
            child.focus();
          }
        };
        void browserGoogleLogin(passport, address => shell.openExternal(address), controller.signal)
          .then(deliver, () => deliver({ type: 'UIC_SNS_AUTH_CB', status: 3 }));
      }
      return { action: 'deny' };
    });
    child.webContents.on('will-navigate', event => {
      if (new URL(event.url).origin !== origin) event.preventDefault();
    });
    child.webContents.on('will-redirect', event => {
      if (event.isMainFrame && new URL(event.url).origin !== origin) event.preventDefault();
    });
    return child;
  }

  async function run() {
    const child = createSignInWindow();
    popup = child;
    const dismissLoading = showLuxRealLoginLoading(child, origin);
    let before: Awaited<ReturnType<typeof query>> | undefined;
    const watcher = new AbortController();
    let nextCheck: NodeJS.Timeout | undefined;
    async function detectSignIn() {
      const user = await query(webSession, origin, userInfoPath, watcher.signal);
      if (watcher.signal.aborted || child.isDestroyed()) return;
      if (user.userId) {
        before = user;
        child.destroy();
      } else {
        nextCheck = setTimeout(detectSignIn, signInCheckIntervalMs);
      }
    }
    const loginContents = child.webContents;
    const loginIpc = loginContents.ipc;
    function onLoginDialogClosed({ senderFrame }: IpcMainEvent) {
      if (senderFrame?.origin === origin && senderFrame === loginContents.mainFrame) child.destroy();
    }
    const closed = new Promise<void>(resolve => child.once('closed', () => {
      loginIpc.off('studio:luxreal-login-closed', onLoginDialogClosed);
      resolve();
    }));
    loginIpc.on('studio:luxreal-login-closed', onLoginDialogClosed);
    let pageNavigated = false;
    let loadFailed = false;
    function failLoading() {
      if (child.isDestroyed()) return;
      loadFailed = true;
      child.destroy();
    }

    const loadingDeadline = setTimeout(() => {
      if (pageNavigated) {
        dismissLoading();
      } else {
        console.warn('[LuxRealLogin] Page navigation timed out', { siteKey: site.key, timeoutMs: signInPageTimeoutMs });
        failLoading();
      }
    }, signInPageTimeoutMs);
    // The page can accept sign-in while its assets are still loading.
    child.webContents.once('did-navigate', () => {
      pageNavigated = true;
      void detectSignIn();
    });
    void child.loadURL(origin + '/create-video?studioLogin=1').catch(failLoading);
    await closed;
    clearTimeout(loadingDeadline);
    clearTimeout(nextCheck);
    watcher.abort();
    popup = undefined;
    if (loadFailed) throw new Error('Could not open the LuxReal sign-in page.');
    const { user, account } = await readAccount(before);
    if (!account && user.http !== 401 && user.code !== '100001') {
      throw new Error('Could not verify the LuxReal account.');
    }
    if (account) await onSignedIn(account);
    return account;
  }

  function modelGenerationRequest(path: string, init: RequestInit) {
    if (!/^\/(settings|quotes|tasks(?:\/[a-zA-Z0-9_-]+(?:\/delivery-reports)?)?)$/.test(path)) {
      throw new Error('Invalid model generation route.');
    }
    const url = origin + '/render/vas/api/model-generation' + path;
    const timeout = AbortSignal.timeout(45_000);
    return webSession.fetch(url, {
      ...init, credentials: 'include', redirect: 'error', cache: 'no-store',
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    });
  }

  return {
    requestUploadToken(frameAccount?: string, signal?: AbortSignal) {
      return webSession.fetch(uploadTokenUrl, {
        method: 'POST', credentials: 'include', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...(frameAccount && { 'X-Studio-Expected-User': frameAccount }) },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000)
      });
    },
    async mediaRequest(path: string, body?: unknown, expectedAccount?: string, checkSession?: () => void) {
      const allowed = body === undefined ? /^(?:models\?kind=(image|video)|tasks\/[a-zA-Z0-9_-]+)$/ : /^(?:uploads\/(prepare|complete)|quotes|tasks)$/;
      if (!allowed.test(path)) throw new Error('INVALID_MEDIA_ROUTE');
      if (path === 'tasks' && expectedAccount && (await query(webSession, origin, userInfoPath)).userId !== expectedAccount)
        throw new Error('SIGN_IN_REQUIRED');
      checkSession?.();
      const method = body === undefined ? 'GET' : 'POST';
      const route = '/v1/studio/media/' + (path.startsWith('tasks/') ? 'tasks/:id' : path);
      const diagnostic = { siteKey: site.key, origin, method, route };
      let response: Response;
      try {
        response = await webSession.fetch(origin + '/v1/studio/media/' + path, {
          method, credentials: 'include', redirect: 'error', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000)
        });
      } catch (error) {
        console.error('[OfficialMedia] Request failed', { ...diagnostic, status: null });
        throw error;
      }
      if (!response.ok) console.error('[OfficialMedia] HTTP error', { ...diagnostic, status: response.status });
      checkSession?.();
      return response;
    },
    modelGenerationRequest,
    async read(signal?: AbortSignal) {
      if (pending) return pending;
      if (!(await webSession.cookies.get({ url: origin + userInfoPath })).length) return undefined;
      return (await readAccount(undefined, signal)).account;
    },
    signIn() {
      if (pending) popup?.focus();
      else pending = run().finally(() => { pending = undefined; });
      return pending;
    },
    async signOut() {
      await pending?.catch(() => undefined);
      await webSession.clearData();
    }
  };
}
