import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { z } from 'zod';

const messageType = z.literal('UIC_SNS_AUTH_CB');
const authResult = z.discriminatedUnion('status', [
  z.object({ type: messageType, status: z.literal([0, 11, 12, 13]), data: z.object({
    authCode: z.string().min(1).max(8192), email: z.string().min(1).max(320)
  }) }),
  z.object({ type: messageType, status: z.literal([3, 101]) })
]);
export type GoogleLoginResult = z.infer<typeof authResult>;

export function googleLoginUrl(origin: string, requested: string) {
  const expected = new URL('/passport/api/sns/oauth/login', origin);
  expected.search = new URLSearchParams({ redirectUrl: '/pub/saas/uic/sns/auth',
    appCode: 'LuxrealAiOpenGoogle', type: 'google', strategy: 'SNS_CODE', iss: '' }).toString();
  const url = URL.parse(requested);
  if (url?.origin === origin && url.pathname === expected.pathname &&
      [...expected.searchParams].every(([key, value]) => (url.searchParams.get(key) ?? '') === value))
    return expected;
}

// The hosted UIC callback posts its result to its browser opener, then closes itself.
function browserPage(passport: URL, nonce: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>PopAct · Google</title><style nonce="${nonce}">
:root { color-scheme: light dark; font: 1rem system-ui, sans-serif; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; }
main { padding: 1.5rem; text-align: center; } button { font: inherit; padding: .65em 1.2em; }
</style></head><body><main>
<button type="button" id="login">Continue with Google</button><p role="status" id="status"></p></main>
<script nonce="${nonce}">
const button = document.getElementById('login');
const statusLine = document.getElementById('status');
const labels = {
  en: ['Continue with Google', 'Return to PopAct.', 'Reopen Google sign-in in PopAct.'],
  zh: ['使用 Google 继续', '请返回 PopAct。', '请在 PopAct 中重新发起 Google 登录。'],
  es: ['Continuar con Google', 'Vuelve a PopAct.', 'Vuelve a iniciar sesión con Google en PopAct.'],
  ja: ['Google で続行', 'PopAct に戻ってください。', 'PopAct でもう一度 Google ログインを開始してください。'],
  ko: ['Google로 계속', 'PopAct로 돌아가세요.', 'PopAct에서 Google 로그인을 다시 시작하세요.']
};
const lang = navigator.language.split('-')[0];
const [label, finished, failed] = labels[lang] || labels.en;
document.documentElement.lang = labels[lang] ? lang : 'en';
button.textContent = label;
let popup;
button.onclick = () => {
  if (popup && !popup.closed) popup.focus();
  else popup = window.open(${JSON.stringify(passport.href)}, '_blank');
};
window.addEventListener('message', async event => {
  if (!popup || event.source !== popup || event.origin !== ${JSON.stringify(passport.origin)}) return;
  let result;
  try { result = JSON.parse(event.data); } catch { return; }
  if (result?.type !== 'UIC_SNS_AUTH_CB') return;
  popup = undefined;
  button.disabled = true;
  try {
    const response = await fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result), credentials: 'omit', redirect: 'error' });
    statusLine.textContent = response.ok ? finished : failed;
  } catch { statusLine.textContent = failed; }
});
window.addEventListener('pagehide', event => {
  if (button.disabled || event.persisted) return;
  const cancelled = JSON.stringify({ type: 'UIC_SNS_AUTH_CB', status: 101 });
  navigator.sendBeacon(location.pathname, new Blob([cancelled], { type: 'application/json' }));
});
</script></body></html>`;
}

export async function browserGoogleLogin(passport: URL, openBrowser: (url: string) => Promise<void>,
  lifetime: AbortSignal): Promise<GoogleLoginResult> {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5 * 60_000)]);
  signal.throwIfAborted();
  const path = '/' + randomBytes(32).toString('hex');
  const nonce = randomBytes(24).toString('base64');
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 });
  let local: URL;
  let completed = false;
  try {
    return await new Promise<GoogleLoginResult>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      server.once('close', () => signal.removeEventListener('abort', abort));
      server.on('error', reject);
      server.on('request', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (completed || req.headers.host !== local.host || req.url !== path) {
          res.writeHead(404).end();
          return;
        }
        if (req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy':
            `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'` });
          res.end(browserPage(passport, nonce));
          return;
        }
        const length = Number(req.headers['content-length']);
        if (req.method !== 'POST' || req.headers.origin !== local.origin ||
            req.headers['content-type'] !== 'application/json' || !Number.isSafeInteger(length) || length < 1 || length > 16384) {
          res.writeHead(400).end();
          return;
        }
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk);
          const message = authResult.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          if (completed) { res.writeHead(409).end(); return; }
          completed = true;
          res.writeHead(204, { Connection: 'close' }).end(() => resolve(message));
        } catch {
          res.writeHead(400).end();
        }
      });

      server.listen({ host: '127.0.0.1', port: 0, signal }, () => {
        const address = server.address();
        if (!address || typeof address === 'string') { reject(new Error('Missing loopback address')); return; }
        local = new URL('http://127.0.0.1:' + address.port + path);
        void openBrowser(local.href).catch(reject);
      });
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
