import type { WebContent, WebObject } from '../shared/web-scene';
import type { WebFrame } from '../shared/web-scene-protocol';

// Injected into the scene document alongside installWebSDK. Keep runtime dependencies local.
export function createContentLayer() {
  type Draw = (ctx: CanvasRenderingContext2D, timeMs: number, frame: WebFrame) => void | Promise<void>;
  const entries = new Map<string, {
    host: HTMLDivElement; source: WebContent; draw?: Draw; ctx?: CanvasRenderingContext2D
  }>();
  const owners = new WeakMap<Element, string>();
  let layer: HTMLDivElement | undefined;

  function mount(id: string, content: WebContent) {
    if (!layer) {
      layer = document.createElement('div');
      layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:hidden;pointer-events:none';
      document.body.append(layer);
    }
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;top:50%;left:50%;pointer-events:auto';
    const root = host.attachShadow({ mode: 'closed' });
    let draw: Draw | undefined;
    let ctx: CanvasRenderingContext2D | undefined;
    if (content.type === 'canvas') {
      const canvas = document.createElement('canvas');
      canvas.width = content.width;
      canvas.height = content.height;
      ctx = canvas.getContext('2d') ?? undefined;
      if (!ctx) throw new Error('Missing Canvas 2D context.');
      // Compile once inside the same sandbox and inline-script policy as the authored page.
      const script = document.createElement('script') as HTMLScriptElement & { draw?: Draw };
      script.textContent = 'document.currentScript.draw = function(ctx, timeMs, frame) {\n' + content.source + '\n};';
      document.head.append(script);
      draw = script.draw;
      script.remove();
      if (!draw) throw new Error('Cannot initialize Canvas drawing for ' + id);
      root.append(canvas);
    } else {
      root.innerHTML = content.source;
      if (content.type === 'svg') {
        const svg = root.firstElementChild;
        if (!(svg instanceof SVGSVGElement)) throw new Error('Expected an SVG root for ' + id);
        svg.style.width = '100%';
        svg.style.height = '100%';
      }
    }
    const previous = entries.get(id);
    if (previous) previous.host.replaceWith(host);
    else layer.append(host);
    const entry = { host, source: content, draw, ctx };
    owners.set(host, id);
    entries.set(id, entry);
    return entry;
  }

  function cameraTransform(frame: WebFrame) {
    const view = frame.camera === 'studio' ? frame.view : undefined;
    const rad = Math.PI / 180;
    const yaw = (view?.yaw ?? 0) * rad;
    const pitch = (view?.pitch ?? 0) * rad;
    const focal = innerHeight / (2 * Math.tan((view?.fov ?? 45) * rad / 2));
    const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    const up = view?.up ?? [0, 1, 0];
    const cross = (a: number[], b: number[]) => [
      a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
    ];
    const axis = cross(up, back);
    const length = Math.hypot(...axis);
    const right = length > 1e-8 ? axis.map(value => value / length) : [Math.cos(yaw), 0, -Math.sin(yaw)];
    const vertical = cross(back, right);
    const matrix = [right[0], -vertical[0], back[0], 0, -right[1], vertical[1], -back[1], 0,
      right[2], -vertical[2], back[2], 0, 0, 0, 0, 1];
    const [x, y, z] = view?.target ?? [0, 0, 0];
    return 'translate(-50%, -50%) perspective(' + focal + 'px) translateZ(' + (focal - (view?.distance ?? 5) * 100) +
      'px) matrix3d(' + matrix.join(',') + ') translate3d(' + [-x * 100, y * 100, -z * 100].map(v => v + 'px').join(',') + ')';
  }

  function transform(object: Extract<WebObject, { position: unknown }>, camera: string) {
    const [x, y, z] = object.position;
    const [rx, ry, rz] = object.rotation;
    return camera + ' translate3d(' + [x * 100, -y * 100, z * 100].map(v => v + 'px').join(',') +
      ') rotateX(' + -rx + 'deg) rotateY(' + ry + 'deg) rotateZ(' + -rz + 'deg) scale3d(' + object.scale.join(',') + ')';
  }

  async function render(frame: WebFrame) {
    const live = new Set<string>();
    if (layer && layer.parentElement !== document.body) document.body.append(layer);
    const camera = cameraTransform(frame);
    for (const object of frame.objects) {
      const content = object.content;
      if (!content) continue;
      const id = object.objectId;
      live.add(id);
      let entry = entries.get(id);
      if (!entry || entry.source.type !== content.type || entry.source.source !== content.source ||
          entry.source.width !== content.width || entry.source.height !== content.height) entry = mount(id, content);
      Object.assign(entry.host.style, {
        display: object.visible ? 'block' : 'none', width: content.width + 'px', height: content.height + 'px',
        transform: transform(object, camera)
      });
      if (object.visible && entry.draw && entry.ctx) {
        entry.ctx.reset();
        await entry.draw(entry.ctx, frame.timeMs, frame);
      }
    }
    for (const [id, entry] of entries) {
      if (live.has(id)) continue;
      entry.host.remove();
      entries.delete(id);
    }
    if (layer) layer.style.backgroundColor = frame.previewObjectId && live.has(frame.previewObjectId) ? '#f4f4f5' : 'transparent';
    if (!entries.size) dispose();
  }

  function dispose() {
    layer?.remove();
    layer = undefined;
    entries.clear();
  }

  return {
    render, dispose,
    pick(x: number, y: number) {
      if (!layer) return;
      const hit = document.elementFromPoint(x * innerWidth, y * innerHeight);
      return hit ? owners.get(hit) : undefined;
    },
    bounds(id: string): [number, number, number, number] | undefined {
      const host = entries.get(id)?.host;
      if (!host || host.style.display === 'none') return;
      const rect = host.getBoundingClientRect();
      return [rect.left / innerWidth, rect.top / innerHeight, rect.right / innerWidth, rect.bottom / innerHeight];
    }
  };
}
