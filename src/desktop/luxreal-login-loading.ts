import { WebContentsView, type BrowserWindow, type IpcMainEvent } from 'electron';

export const luxRealLoginBackground = '#030911';

const loadingPage = 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>LuxReal</title>
<style>
  html { color-scheme: dark; background: ${luxRealLoginBackground}; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; }
  .spinner {
    width: 28px;
    height: 28px;
    border: 2px solid #ffffff38;
    border-top-color: #f8fafc;
    border-radius: 50%;
  }
  @media (prefers-reduced-motion: no-preference) {
    .spinner { animation: spin 0.8s linear infinite; }
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
<div class="spinner" role="progressbar" aria-label="LuxReal"></div>`);

export function showLuxRealLoginLoading(window: BrowserWindow, origin: string) {
  const loginContents = window.webContents;
  const loginIpc = loginContents.ipc;
  const loadingView = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  const loadingContents = loadingView.webContents;
  let dismissed = false;

  function resize() {
    const [width, height] = window.getContentSize();
    loadingView.setBounds({ x: 0, y: 0, width, height });
  }

  function dismiss() {
    if (dismissed) return;
    dismissed = true;
    loginIpc.off('studio:luxreal-login-rendered', onLoginRendered);
    window.off('resize', resize);
    window.off('closed', dismiss);
    if (!window.isDestroyed()) {
      window.contentView.removeChildView(loadingView);
      if (window.isFocused()) loginContents.focus();
    }
    if (!loadingContents.isDestroyed()) loadingContents.close();
  }

  function onLoginRendered({ senderFrame }: IpcMainEvent) {
    if (senderFrame?.origin === origin && senderFrame === loginContents.mainFrame) dismiss();
  }

  loadingView.setBackgroundColor(luxRealLoginBackground);
  window.contentView.addChildView(loadingView);
  resize();
  window.on('resize', resize);
  window.once('closed', dismiss);
  loginIpc.on('studio:luxreal-login-rendered', onLoginRendered);
  void loadingContents.loadURL(loadingPage).catch(dismiss);
  return dismiss;
}
