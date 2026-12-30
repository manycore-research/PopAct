import type { Vector3 } from '../../shared/project';
import type { WebFrame, WebReply } from '../../shared/web-scene-protocol';
import type { WebScene } from '../../shared/web-scene';
import type { WebPoseSource } from '../../shared/web-pose-history';
import { WebSession } from '../../shared/web-session';

type Point = [number, number];
type Bounds = NonNullable<WebReply['bounds']>;

// Legacy pages project XYZ themselves. Measure their two independent screen axes at the held frame.
export async function measureObjectPlane(frame: WebFrame, id: string, width: number, height: number,
  render: (frame: WebFrame) => Promise<{ bounds?: Bounds }>) {
  const object = frame.objects.find(o => o.objectId === id);
  if (!object || object.canvas) return;
  const base = { ...frame, selectedId: id, showObjectNames: undefined };
  const origin = (await render(base)).bounds;
  if (!origin) return;
  const axes: Point[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const position: Vector3 = [...object.position];
    const step = Math.max(0.01, Math.abs(position[axis]) * 0.001);
    position[axis] += step;
    const sample = await render({ ...base, objects: base.objects.map(o => o === object ? { ...object, position } : o) });
    const b = sample.bounds;
    if (!b) return;
    axes.push([(b[0] + b[2] - origin[0] - origin[2]) * width / (2 * step),
      (b[1] + b[3] - origin[1] - origin[3]) * height / (2 * step)]);
  }
  let first = 0, det = 0;
  for (let i = 0; i < 3; i++) {
    const a = axes[i], b = axes[(i + 1) % 3];
    const area = a[0] * b[1] - a[1] * b[0];
    if (Math.abs(area) > Math.abs(det)) { first = i; det = area; }
  }
  if (Math.abs(det) < 1e-8) return;
  const second = (first + 1) % 3;
  const a = axes[first], b = axes[second];
  return {
    normal: (first + 2) % 3, winding: Math.sign(det),
    translate(position: Vector3, dx: number, dy: number): Vector3 {
      const next: Vector3 = [...position];
      next[first] += (dx * b[1] - dy * b[0]) / det;
      next[second] += (a[0] * dy - a[1] * dx) / det;
      return next;
    }
  };
}

export type ObjectPlane = NonNullable<Awaited<ReturnType<typeof measureObjectPlane>>>;

// A private sandbox keeps the measurement frames out of the visible page, its pick buffer and exports.
export async function readObjectPlane(canvas: HTMLCanvasElement, scene: WebScene, frame: WebFrame, id: string, signal: AbortSignal, source?: WebPoseSource) {
  const page = document.createElement('iframe');
  page.sandbox.add('allow-scripts');
  page.tabIndex = -1;
  page.ariaHidden = 'true';
  page.width = String(scene.width);
  page.height = String(scene.height);
  page.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;border:0;max-width:none';
  const session = new WebSession(crypto.randomUUID(), msg => page.contentWindow?.postMessage(msg, '*'));
  const receive = (event: MessageEvent) => { if (event.source === page.contentWindow) session.receive(event.data); };
  window.addEventListener('message', receive);
  let rejectLoad: (error: Error) => void;
  const loaded = new Promise<void>((resolve, reject) => {
    rejectLoad = reject;
    page.onload = () => resolve();
    page.onerror = () => reject(new Error('Web scene load failed.'));
  });
  const close = () => {
    rejectLoad(new Error('Object measurement cancelled.'));
    session.close();
  };
  const timer = setTimeout(() => rejectLoad(new Error('Web scene load timeout.')), 15000);
  signal.addEventListener('abort', close, { once: true });
  try {
    page.src = 'studio-web://' + scene.sourceHash + '/';
    canvas.before(page);
    if (signal.aborted) close();
    await loaded;
    signal.throwIfAborted();
    await session.request('scene.init', 'scene.ready');
    return await measureObjectPlane(frame, id, scene.width, scene.height, sample => session.render(sample, undefined, source));
  } finally {
    clearTimeout(timer);
    page.onload = page.onerror = null;
    signal.removeEventListener('abort', close);
    window.removeEventListener('message', receive);
    session.close();
    page.remove();
  }
}
