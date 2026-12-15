{
  const { ipcRenderer }: typeof import('electron') = require('electron');

  // Deliver the one-time UIC result through the site's existing message handler.
  ipcRenderer.on('studio:google-login-result', (_event, origin: string, result: string) => {
    if (window.location.origin === origin) window.postMessage(result, origin);
  });

  if (process.isMainFrame && window.location.pathname === '/create-video' &&
      new URLSearchParams(window.location.search).get('studioLogin') === '1') {
    let dialogSeen = false;
    let renderScheduled = false;
    const observer = new MutationObserver(updateLoginDialog);

    function updateLoginDialog() {
      const dialog = document.getElementById('LUXREAL_LOGIN');
      if (dialog) {
        dialogSeen = true;
      } else if (dialogSeen) {
        observer.disconnect();
        ipcRenderer.send('studio:luxreal-login-closed');
        return;
      }

      // The login dialog is rendered through a portal. An existing session can mount the workbench directly.
      if (renderScheduled || (!dialog && !document.getElementById('root')?.firstElementChild)) return;
      renderScheduled = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => ipcRenderer.send('studio:luxreal-login-rendered'));
      });
    }

    observer.observe(document, { childList: true, subtree: true });
    updateLoginDialog();
  }
}
