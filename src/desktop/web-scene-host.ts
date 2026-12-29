import type { StudioProject } from '../shared/project';
import { webDocument } from '../web-sdk';

const policy = [
  "default-src 'none'", "script-src 'unsafe-inline' data: blob:", "style-src 'unsafe-inline' data: blob:",
  'img-src data: blob:', 'font-src data: blob:', 'media-src data: blob:', 'connect-src data: blob:',
  "base-uri 'none'", "form-action 'none'", "object-src 'none'", 'sandbox allow-scripts'
].join('; ');

export function webResponse(scene?: StudioProject) {
  if (!scene?.webScene || !scene.webSource) return new Response(null, { status: 404 });
  return new Response(webDocument(scene.webSource, scene.webScene.mode), { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy,
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'
  } });
}
