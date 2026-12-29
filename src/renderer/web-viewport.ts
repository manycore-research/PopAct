import { Entity, Vec3, type AppBase } from 'playcanvas';
import type { CameraView, DisplayedProject, Vector3, WebCoverFrame, WebSurfaceState } from '../shared/project';
import type { WebScene } from '../shared/web-scene';
import type { WebFrame, WebPreviewSize } from '../shared/web-scene-protocol';
import { sameWebFrame } from '../shared/web-frame-message';
import { webObjectFrame, withWebCamera } from '../shared/web-frame';
import { webCamera } from '../shared/web-camera';
import { initialPreviewPose, type ObjectPreviewPose } from './object-preview-pose';
import { webObjectPreview } from './web-object-preview';
import { WebSession } from '../shared/web-session';
import type { PreviewTile } from './shot-preview';
import { setSubjectSize } from './viewport-controls/subject-bounds';

// Only anchors live in the editing layer. Geometry and materials stay in the document.
export function createWebAnchors(app: AppBase, project: DisplayedProject) {
  const anchors = new Map<string, Entity>();
  const center = new Vec3();
  function sync(next: DisplayedProject) {
    const objects = next.webScene!.objects;
    const present = new Set(objects.map(o => o.objectId));
    for (const [id, node] of anchors) {
      if (present.has(id)) continue;
      node.destroy();
      anchors.delete(id);
    }
    for (const object of objects) {
      const node = anchors.get(object.objectId) ?? new Entity(object.name, app);
      if (!node.parent) app.root.addChild(node);
      node.enabled = object.visible;
      node.name = object.name;
      node.setPosition(...object.position);
      node.setEulerAngles(...object.rotation);
      node.setLocalScale(...object.scale);
      setSubjectSize(node, object.size);
      anchors.set(object.objectId, node);
    }
  }
  sync(project);
  return {
    center, radius: 1, sync, entity: (id: string) => anchors.get(id),
    subjects: () => Array.from(anchors.values()).filter(node => node.enabled),
    destroy: () => anchors.forEach(node => node.destroy())
  };
}

function webSurface(canvas: HTMLCanvasElement, scene: WebScene, fail: (message: string) => void,
  onEditorCrop?: (visibleHeightRatio: number) => void, object?: { id: string; setType(kind: string): void }) {
  const inspector = object && webObjectPreview(object.id, scene.width / scene.height);
  let previewPose = initialPreviewPose;
  type Draw = { frame: WebFrame; onFrame?: () => void };
  let latestDraw: Draw | undefined;
  let previewType: string | undefined;
  let pageFit: number | undefined;
  const page = document.createElement('iframe');
  page.sandbox.add('allow-scripts');
  page.tabIndex = -1;
  page.title = canvas.getAttribute('aria-label') ?? 'PopAct';
  if (inspector) page.ariaHidden = 'true';
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;overflow:hidden;pointer-events:none';
  page.style.cssText = 'border:0;max-width:none;transform-origin:top left;display:block';
  page.width = String(scene.width);
  page.height = String(scene.height);
  if (inspector) host.style.opacity = '0';
  host.append(page);
  const outline = document.createElement('div');
  outline.style.cssText = 'position:absolute;border:1px solid #38bdf8;display:none';
  host.append(outline);
  let area = { left: 0, top: 0, width: 0, height: 0 };
  let crop = '';
  let resizePreview = false;
  let previewSize: WebPreviewSize | undefined;
  let displayedSize: WebPreviewSize | undefined;
  function transformPage() {
    page.style.transform = 'scale(' + area.width / scene.width + ')' + crop;
  }
  function positionInspector(frame: WebFrame, pose: ObjectPreviewPose, bounds: WebSurfaceState['bounds']) {
    // Page-controlled cameras keep their authored pose. Magnify the projected object in this tile only.
    crop = '';
    if (frame.camera !== 'studio') {
      const [x, y, right, bottom] = bounds ?? [0, 0, 1, 1];
      // Rotating a page-controlled object changes its projected bounds, not its magnification.
      pageFit ??= Math.max(1, Math.min(32, 0.86 / Math.max(right - x, bottom - y)));
      const zoom = pageFit * pose.zoom;
      const shift = (center: number) => zoom < 1
        ? (1 - zoom) * 50
        : Math.max(1 - zoom, Math.min(0, 0.5 - center * zoom)) * 100;
      const dx = shift((x + right) / 2) + pose.x * 100;
      const dy = shift((y + bottom) / 2) + pose.y * 100;
      crop = ' translate(' + dx + '%, ' + dy + '%) scale(' + zoom + ')';
    }
    transformPage();
  }
  function resize() {
    const { width: viewportWidth, height: viewportHeight } = canvas.getBoundingClientRect();
    if (!viewportWidth || !viewportHeight) return;
    const fit = onEditorCrop ? Math.max : Math.min;
    const scale = fit(viewportWidth / scene.width, viewportHeight / scene.height);
    const width = scene.width * scale;
    const height = scene.height * scale;
    area = { left: (viewportWidth - width) / 2, top: (viewportHeight - height) / 2, width, height };
    Object.assign(host.style, {
      width: width + 'px', height: height + 'px',
      left: canvas.offsetLeft + area.left + 'px',
      top: canvas.offsetTop + area.top + 'px'
    });
    transformPage();
    onEditorCrop?.(viewportHeight / height);
    if (resizePreview) {
      const ratio = Math.min(1, scale * Math.min(2, window.devicePixelRatio || 1));
      const width = Math.max(1, Math.round(scene.width * ratio));
      const height = Math.max(1, Math.round(scene.height * ratio));
      if (width !== previewSize?.width || height !== previewSize?.height) {
        previewSize = { width, height };
        next ??= latestDraw;
        void draw();
      }
    }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const session = new WebSession(crypto.randomUUID(), data => page.contentWindow?.postMessage(data, '*'), 15000, undefined, fail);
  let closed = false;
  let ready = false;
  let state: WebSurfaceState = { ready: false };
  let displayedFrame: WebFrame | undefined;
  let drawing = false;
  let next: Draw | undefined;
  type Hit = { x: number; y: number; resolve(id?: string): void };
  const clicks: Hit[] = [];
  let hover: Hit | undefined;
  function receive(event: MessageEvent) {
    if (event.source === page.contentWindow) session.receive(event.data);
  }
  async function draw() {
    if (drawing || !ready || closed) return;
    drawing = true;
    try {
      while (!closed && (next || clicks.length || hover)) {
        const hit = clicks.shift() ?? (!next ? hover : undefined);
        if (hit) {
          if (hit === hover) hover = undefined;
          try {
            const reply = await session.request('scene.pick', 'scene.picked', { x: hit.x, y: hit.y });
            hit.resolve(reply.objectId ?? undefined);
          } catch (error) {
            hit.resolve();
            throw error;
          }
          continue;
        }
        const source = next!;
        next = undefined;
        const pose = previewPose;
        const frame = inspector ? inspector.frame(source.frame, pose) : source.frame;
        if (!frame) continue;
        const size = previewSize;
        if (size === displayedSize && sameWebFrame(frame, displayedFrame)) {
          if (inspector) positionInspector(frame, pose, state.bounds);
          continue;
        }
        const reply = await session.render(frame, size);
        if (closed) return;
        if (inspector?.measure(frame, reply)) {
          // This frame was drawn before the inspector finished fitting its camera.
          displayedFrame = undefined;
          next ??= source;
          continue;
        }
        if (inspector) {
          if (reply.previewType && reply.previewType !== previewType) {
            previewType = reply.previewType;
            object?.setType(previewType);
          }
          host.style.opacity = '1';
          positionInspector(frame, pose, reply.bounds);
        }
        displayedFrame = frame;
        displayedSize = size;
        source.onFrame?.();
        state = {
          ready: true, revision: frame.revision, timeMs: frame.timeMs,
          selectedId: frame.previewObjectId ?? frame.selectedId, bounds: reply.bounds
        };
        outline.style.display = 'none';
        if (reply.bounds && frame.selectedId) {
          const [x, y, right, bottom] = reply.bounds;
          Object.assign(outline.style, { display: 'block', left: x * 100 + '%', top: y * 100 + '%',
            width: (right - x) * 100 + '%', height: (bottom - y) * 100 + '%' });
        }
      }
    } catch (error) {
      if (!closed) fail(String(error));
    } finally {
      drawing = false;
    }
  }
  const timer = setTimeout(() => fail('Web scene load timeout.'), 30000);
  page.onload = async () => {
    clearTimeout(timer);
    try {
      const reply = await session.request('scene.init', 'scene.ready');
      if (closed) return;
      resizePreview = !onEditorCrop && reply.previewResize === true;
      if (resizePreview) resize();
      ready = true;
      void draw();
    } catch (error) {
      if (!closed) fail(String(error));
    }
  };
  window.addEventListener('message', receive);
  page.src = 'studio-web://' + scene.sourceHash + '/';
  canvas.before(host);
  resize();
  return {
    state: () => state,
    coverFrame(): WebCoverFrame | undefined {
      if (!displayedFrame || closed) return;
      // The editor crops its iframe, while shooting previews can have letterboxing.
      const bounds = page.getBoundingClientRect();
      const viewport = canvas.getBoundingClientRect();
      const left = Math.max(0, bounds.left, viewport.left);
      const top = Math.max(0, bounds.top, viewport.top);
      const right = Math.min(window.innerWidth, bounds.right, viewport.right);
      const bottom = Math.min(window.innerHeight, bounds.bottom, viewport.bottom);
      if (right - left < 2 || bottom - top < 2) return;
      const width = bounds.right - bounds.left;
      const height = bounds.bottom - bounds.top;
      return { sourceHash: scene.sourceHash, frame: displayedFrame, crop: {
        left: (left - bounds.left) / width, top: (top - bounds.top) / height,
        right: (right - bounds.left) / width, bottom: (bottom - bounds.top) / height
      }};
    },
    update(pose: ObjectPreviewPose) {
      if (!inspector || closed) return;
      previewPose = pose;
      next = latestDraw;
      void draw();
    },
    render(frame: WebFrame, onFrame?: () => void) {
      latestDraw = next = { frame, onFrame };
      void draw();
    },
    pick(x: number, y: number, passive: boolean) {
      return new Promise<string | undefined>(resolve => {
        const { left, top, width, height } = area;
        if (!ready || closed || x < left || y < top || x >= left + width || y >= top + height) return resolve(undefined);
        const viewport = canvas.getBoundingClientRect();
        if (x < 0 || y < 0 || x >= viewport.width || y >= viewport.height) return resolve(undefined);
        const item = { x: (x - left) / width, y: (y - top) / height, resolve };
        hover?.resolve();
        hover = undefined;
        if (passive) hover = item;
        else clicks.push(item);
        void draw();
      });
    },
    destroy() {
      closed = true;
      hover?.resolve();
      for (const item of clicks) item.resolve();
      observer.disconnect();
      clearTimeout(timer);
      page.onload = null;
      window.removeEventListener('message', receive);
      session.close();
      host.remove();
    }
  };
}

export function createWebViewport(canvas: HTMLCanvasElement, scene: WebScene, project: () => DisplayedProject,
  read: () => CameraView, dragging: () => boolean, anchor: (id: string) => Entity | undefined,
  fail: (message: string) => void, onEditorCrop: (visibleHeightRatio: number) => void) {
  let hit: { x: number; y: number; id?: string } | undefined;
  let layoutRevision = 0;
  const editor = webSurface(canvas, scene, fail, visibleHeightRatio => {
    layoutRevision++;
    hit = undefined;
    onEditorCrop(visibleHeightRatio);
  });
  const surfaces = new Map<HTMLCanvasElement, ReturnType<typeof webSurface>>();
  let inspector: ReturnType<typeof webSurface> | undefined;
  let time = 0;
  let previewTracks: import('../shared/object-animation').ObjectTrack[] | undefined;
  let poses: import('../shared/object-animation').ObjectFrame[] | undefined;
  let tiles: PreviewTile[] = [];
  let editorVisible = true;
  let queued = false;
  let closed = false;
  function invalidate() {
    if (queued || closed) return;
    queued = true;
    // React clears the previous preview list before publishing its replacement.
    queueMicrotask(() => {
      queued = false;
      if (closed) return;
      const saved = project();
      const current = previewTracks && saved.cinematography
        ? { ...saved, cinematography: { ...saved.cinematography, objects: previewTracks } }
        : saved;
      hit = undefined;
      const frame = webObjectFrame(current, time, poses);
      if (dragging()) {
        const selected = new Set(current.selectedObjectIds ?? [current.selectedObjectId]);
        const vector = (v: Vec3): Vector3 => [v.x, v.y, v.z];
        frame.objects = frame.objects.map(object => {
          const node = object.transform && selected.has(object.objectId) && anchor(object.objectId);
          return node ? { ...object, position: vector(node.getPosition()), rotation: vector(node.getEulerAngles()),
            scale: vector(node.getLocalScale()) } : object;
        });
      }
      if (editorVisible || inspector) {
        const offset = scene.camera === 'offset' ? webCamera(current, time) : undefined;
        const editorFrame = withWebCamera(frame, offset?.view ?? read(), offset?.binding);
        if (editorVisible) editor.render({ ...editorFrame, selectedId: current.selectedObjectId });
        inspector?.render(editorFrame);
      }
      for (const [key, surface] of surfaces) {
        if (tiles.some(t => t.canvas === key)) continue;
        surface.destroy();
        surfaces.delete(key);
      }
      for (const tile of tiles) {
        const surface = surfaces.get(tile.canvas) ?? webSurface(tile.canvas, scene, fail);
        surfaces.set(tile.canvas, surface);
        surface.render(withWebCamera(frame, tile.view, tile.binding), tile.onFrame);
      }
    });
  }
  async function pick(x: number, y: number, passive = false) {
    const revision = project().revision;
    const layout = layoutRevision;
    const id = await editor.pick(x, y, passive);
    if (closed || project().revision !== revision || layout !== layoutRevision) return;
    const object = project().webScene?.objects.find(o => o.objectId === id && o.visible);
    hit = { x, y, id: object?.objectId };
    return hit.id;
  }
  return {
    coverFrame() {
      const tile = tiles.find(tile => tile.cover);
      const frame = tile && surfaces.get(tile.canvas)?.coverFrame();
      return frame ?? (editorVisible ? editor.coverFrame() : undefined);
    },
    snapshot: () => ({
      editor: editor.state(), previews: Array.from(surfaces.values(), surface => surface.state()),
      objectPreview: inspector?.state()
    }),
    inspectObject(id: string, target: HTMLCanvasElement, failed: (value: boolean) => void, setType: (kind: string) => void) {
      inspector?.destroy();
      const surface = webSurface(target, scene, () => failed(true), undefined, { id, setType });
      inspector = surface;
      invalidate();
      return {
        update: surface.update,
        dispose() {
          if (inspector !== surface) return;
          inspector = undefined;
          surface.destroy();
        }
      };
    },
    invalidate, pick,
    cached(x: number, y: number) {
      if (hit && Math.hypot(hit.x - x, hit.y - y) < 3) return hit.id;
      void pick(x, y, true);
    },
    animate(ms: number, frames: NonNullable<typeof poses>, showEditor = true, draftTracks?: typeof previewTracks) {
      previewTracks = draftTracks;
      editorVisible = showEditor;
      time = ms;
      poses = frames;
      invalidate();
    },
    preview(list: PreviewTile[]) { tiles = list; invalidate(); },
    destroy() {
      closed = true;
      editor.destroy();
      inspector?.destroy();
      inspector = undefined;
      surfaces.forEach(surface => surface.destroy());
    }
  };
}
