import { fitWebObjectFront } from './web-object-focus';
import { webNoteSurface } from './web-note-surface';
import { readObjectPlane } from './web-object-plane';
import { canvasHandleBox, webTransformHandles, type CanvasOperation } from './web-transform-handles';
import { bindCanvasDrag, followsCanvasPath } from './web-canvas-drag';
import { Entity, Vec3, type AppBase } from 'playcanvas';
import type { CameraView, DisplayedProject, Vector3, WebCoverFrame, WebSurfaceState } from '../../shared/project';
import type { WebScene } from '../../shared/web-scene';
import type { WebFrame, WebGuideDepth, WebPreviewSize, WebReply } from '../../shared/web-scene-protocol';
import type { WebPoseSource } from '../../shared/web-pose-history';
import { sameWebFrame } from '../../shared/web-frame-message';
import { panCanvasFrame, webObjectFrame, withWebCamera } from '../../shared/web-frame';
import { sampleCanvasView } from '../../shared/web-canvas';
import { webCamera } from '../../shared/web-camera';
import { initialPreviewPose, wheelPixels, wheelZoom, type ObjectPreviewPose } from '../preview/object-preview-pose';
import { webObjectPreview } from './web-object-preview';
import { WebSession } from '../../shared/web-session';
import type { PreviewTile } from '../preview/shot-preview';
import { setSubjectSize } from '../viewport-controls/subject-bounds';

// Only anchors live in the editing layer. Geometry and materials stay in the document.
export function createWebAnchors(app: AppBase, project: DisplayedProject) {
  const anchors = new Map<string, Entity>();
  const center = new Vec3();
  function sync(next: DisplayedProject) {
    const objects = next.webScene!.objects.filter(o => !o.canvas);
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

type EditorCrop = (visibleHeightRatio: number, area: { left: number; top: number; width: number; height: number }) => void;
type WebFrameReady = (frame: WebFrame, depth?: WebGuideDepth) => void;

function webSurface(canvas: HTMLCanvasElement, scene: WebScene, fail: (message: string) => void,
  onEditorCrop?: EditorCrop, object?: { id: string; setType(kind: string): void }) {
  const inspector = object && webObjectPreview(object.id, scene.width / scene.height);
  let previewPose = initialPreviewPose;
  type Draw = { selected?: string; highlight?: string; frame: WebFrame; project: WebPoseSource; onFrame?: WebFrameReady };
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
  const pan = { x: 0, y: 0 };
  let editorZoom = 1;
  type FocusRequest = {
    ids: string[]; current(frame: WebFrame): boolean; fit(reply: WebReply, frame: WebFrame): boolean;
  };
  let focus: (FocusRequest & { resolve(ok: boolean | undefined): void }) | undefined;
  function fitPage(bounds?: [number, number, number, number]) {
    if (!bounds || !area.width || !area.height) return false;
    const [x, y, right, bottom] = bounds;
    const width = (right - x) * area.width, height = (bottom - y) * area.height;
    if (width <= 0 || height <= 0) return false;
    const rect = canvas.getBoundingClientRect();
    const scale = 0.8 * Math.min(rect.width / width, rect.height / height);
    editorZoom = Math.max(0.02, Math.min(64, editorZoom * scale));
    const baseScale = Math.max(rect.width / scene.width, rect.height / scene.height) * editorZoom;
    pan.x = (1 - x - right) * scene.width * baseScale / 2;
    pan.y = (1 - y - bottom) * scene.height * baseScale / 2;
    resize();
    return true;
  }
  let labelAnchors: { id: string; name: string; x: number; y: number }[] = [];
  let crop = '';
  let resizePreview = false;
  let previewSize: WebPreviewSize | undefined;
  let displayedHighlight: string | undefined;
  let displayedSelection: string | undefined;
  let changingFrame = false;
  let displayedSize: WebPreviewSize | undefined;
  function transformPage() {
    page.style.transform = 'scale(' + area.width / scene.width + ')' + crop;
  }
  function positionInspector(frame: WebFrame, pose: ObjectPreviewPose, bounds: WebSurfaceState['bounds']) {
    // Page-controlled cameras keep their authored pose. Magnify the projected object in this tile only.
    crop = '';
    if (frame.cameraSpace === '2d' || frame.camera !== 'studio') {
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
    const scale = fit(viewportWidth / scene.width, viewportHeight / scene.height) * editorZoom;
    const width = scene.width * scale;
    const height = scene.height * scale;
    area = { left: (viewportWidth - width) / 2 + pan.x, top: (viewportHeight - height) / 2 + pan.y, width, height };
    Object.assign(host.style, {
      width: width + 'px', height: height + 'px',
      left: canvas.offsetLeft + area.left + 'px',
      top: canvas.offsetTop + area.top + 'px'
    });
    transformPage();
    onEditorCrop?.(viewportHeight / height, area);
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
  const wheelTarget = canvas.parentElement ?? canvas;
  function zoomAtPointer(event: WheelEvent) {
    if (event.target !== canvas && !(event.target instanceof Element && event.target.closest('.model-name-label, .web-transform-handles [data-operation]'))) return;
    if (event.defaultPrevented || !event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.buttons || !area.width) return;
    const viewport = canvas.getBoundingClientRect();
    const next = wheelZoom(editorZoom, wheelPixels(event, viewport.height));
    if (next === editorZoom) return;
    // Keep the same point on the page under the cursor, including after a pan.
    const ratio = next / editorZoom;
    const x = event.clientX - viewport.left - viewport.width / 2;
    const y = event.clientY - viewport.top - viewport.height / 2;
    pan.x = x + (pan.x - x) * ratio;
    pan.y = y + (pan.y - y) * ratio;
    editorZoom = next;
    resize();
  }
  const planarEditor = onEditorCrop && scene.cameraSpace === '2d';
  const wheelOptions = { capture: true, passive: false };
  if (planarEditor) wheelTarget.addEventListener('wheel', zoomAtPointer, wheelOptions);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const session = new WebSession(crypto.randomUUID(), data => page.contentWindow?.postMessage(data, '*'), 15000, undefined, failSurface);
  let closed = false;
  let ready = false;
  let failed = false;
  let state: WebSurfaceState = { ready: false };
  let displayedFrame: WebFrame | undefined;
  let displayedProject: WebPoseSource | undefined;
  let drawing = false;
  let next: Draw | undefined;
  type Hit = { x: number; y: number; resolve(id?: string): void };
  const clicks: Hit[] = [];
  let hover: Hit | undefined;
  function receive(event: MessageEvent) {
    if (event.source === page.contentWindow) session.receive(event.data);
  }
  async function draw() {
    if (drawing || !ready || closed || failed) return;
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
        const pendingFocus = focus;
        const frame = inspector ? inspector.frame(source.frame, pose)
          : pendingFocus ? { ...source.frame, focusIds: pendingFocus.ids } : source.frame;
        if (!frame) continue;
        const size = previewSize;
        const samePicture = sameWebFrame(frame, displayedFrame);
        if (!pendingFocus && source.highlight === displayedHighlight && source.selected === displayedSelection &&
            size === displayedSize && session.hasPoseSource(source.project) && samePicture) {
          if (inspector) positionInspector(frame, pose, state.bounds);
          continue;
        }
        // Ask the same adapter for projected bounds as the editor. Keep the
        // transient highlight out of the frame used for covers and note images.
        const subject = source.highlight ?? frame.selectedId;
        changingFrame = !samePicture;
        const reply = await session.render(source.highlight ? { ...frame, selectedId: subject } : frame, size, source.project);
        if (closed) return;
        if (pendingFocus && pendingFocus === focus && pendingFocus.current(frame)) {
          focus = undefined;
          pendingFocus.resolve(pendingFocus.fit(reply, frame));
        }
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
        if (reply.labelAnchors?.length) {
          const names = new Map(frame.objects.map(o => [o.objectId, o.name]));
          labelAnchors = reply.labelAnchors.flatMap(([id, x, y]) => {
            const name = names.get(id);
            return name === undefined ? [] : [{ id, name, x, y }];
          });
        } else labelAnchors = [];
        changingFrame = false;
        displayedSelection = source.selected;
        displayedHighlight = source.highlight;
        displayedFrame = frame;
        displayedProject = source.project;
        displayedSize = size;
        state = {
          ready: true, revision: frame.revision, timeMs: frame.timeMs,
          selectedId: frame.previewObjectId ?? subject, bounds: reply.bounds
        };
        outline.style.display = 'none';
        if (reply.bounds && subject) {
          const [x, y, right, bottom] = reply.bounds;
          Object.assign(outline.style, { display: 'block', left: x * 100 + '%', top: y * 100 + '%',
            width: (right - x) * 100 + '%', height: (bottom - y) * 100 + '%', transform: '' });
          const pose = source.highlight && frame.objects.find(o => o.objectId === subject && o.transform)?.canvas;
          if (pose && pose.rotation && source.selected === subject) {
            const box = canvasHandleBox(pose, { left: x * scene.width, top: y * scene.height,
              width: (right - x) * scene.width, height: (bottom - y) * scene.height });
            if (box) {
              const w = box.width / scene.width, h = box.height / scene.height;
              Object.assign(outline.style, { left: (x + right - w) * 50 + '%', top: (y + bottom - h) * 50 + '%',
                width: w * 100 + '%', height: h * 100 + '%', transform: 'rotate(' + box.rotation + 'deg)' });
            }
          }
        }
        source.onFrame?.(frame, reply.guideDepth);
      }
    } catch (error) {
      focus?.resolve(false);
      focus = undefined;
      if (!closed && !failed) fail(String(error));
    } finally {
      drawing = false;
    }
  }
  function failSurface(message: string) {
    if (closed || failed) return;
    failed = true;
    focus?.resolve(false);
    focus = undefined;
    fail(message);
  }
  const timer = setTimeout(() => failSurface('Web scene load timeout.'), 30000);
  page.onload = async () => {
    clearTimeout(timer);
    try {
      const reply = await session.request('scene.init', 'scene.ready');
      if (closed) return;
      resizePreview = !onEditorCrop && reply.previewResize === true;
      if (resizePreview) resize();
      ready = true;
      failed = false;
      void draw();
    } catch (error) {
      failSurface(String(error));
    }
  };
  window.addEventListener('message', receive);
  page.src = 'studio-web://' + scene.sourceHash + '/';
  canvas.before(host);
  resize();
  return {
    fitPage,
    focusObjects(request: FocusRequest) {
      focus?.resolve(false);
      if (closed) return Promise.resolve(undefined);
      if (failed) return Promise.resolve(false);
      return new Promise<boolean | undefined>(resolve => {
        focus = { ...request, resolve };
        next = latestDraw;
        void draw();
      });
    },
    resetPageView() {
      if (editorZoom === 1 && !pan.x && !pan.y) return;
      editorZoom = 1;
      pan.x = pan.y = 0;
      resize();
    },
    currentFrame() {
      return !closed && !failed && !changingFrame && latestDraw && sameWebFrame(latestDraw.frame, displayedFrame) ? displayedFrame : undefined;
    },
    state: () => state,
    frame: () => displayedFrame,
    project: () => displayedProject,
    pageScale: () => area.width / scene.width,
    showOutline(visible: boolean) { outline.style.visibility = visible ? 'visible' : 'hidden'; },
    rect(id: string) {
      if (!state.bounds || state.selectedId !== id) return;
      const [x, y, right, bottom] = state.bounds;
      return { left: area.left + x * area.width, top: area.top + y * area.height,
        width: (right - x) * area.width, height: (bottom - y) * area.height };
    },
    pan(dx: number, dy: number) {
      pan.x += dx;
      pan.y += dy;
      resize();
    },
    labels(selection: Set<string | undefined>) {
      return labelAnchors.map(({ id, name, x, y }) => ({
        entity: id, name, selected: selection.has(id), x: area.left + x * area.width, y: area.top + y * area.height
      }));
    },
    pixelsPerUnit: () => area.width / scene.width * (displayedFrame?.canvasView?.zoom ?? 1),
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
      const authored = new Map(displayedProject?.webScene?.objects.map(o => [o.objectId, o.visible]));
      const frame = onEditorCrop ? { ...displayedFrame, guideDepth: undefined, focusIds: undefined, selectedId: undefined,
        objects: displayedFrame.objects.map(o => ({ ...o, visible: authored.get(o.objectId) ?? o.visible })) } : displayedFrame;
      // A note screenshot follows the reviewer. The project cover follows the film.
      const cover = !onEditorCrop && frame.canvasView
        ? { ...frame, canvasView: sampleCanvasView(scene, displayedProject?.cinematography?.canvas?.camera, frame.timeMs) }
        : frame;
      return { sourceHash: scene.sourceHash, frame: cover, crop: {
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
    render(frame: WebFrame, project: WebPoseSource, onFrame?: WebFrameReady, highlight?: string, selected?: string) {
      latestDraw = next = { frame, project, onFrame, highlight, selected };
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
      focus?.resolve(undefined);
      focus = undefined;
      hover?.resolve();
      for (const item of clicks) item.resolve();
      if (planarEditor) wheelTarget.removeEventListener('wheel', zoomAtPointer, wheelOptions);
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
  fail: (message: string) => void, onEditorCrop: EditorCrop,
  canvasEdit?: { editable(): boolean; error(): void; select?(id: string | null): void; names?: Record<CanvasOperation, string> }, onEditorFrame?: WebFrameReady) {
  let hit: { x: number; y: number; id?: string } | undefined;
  let layoutRevision = 0;
  let refreshHandles = () => {};
  const editor = webSurface(canvas, scene, fail, (visibleHeightRatio, area) => {
    layoutRevision++;
    hit = undefined;
    onEditorCrop(visibleHeightRatio, area);
    refreshHandles();
  });
  const surfaces = new Map<HTMLCanvasElement, ReturnType<typeof webSurface>>();
  let inspector: ReturnType<typeof webSurface> | undefined;
  let time = 0;
  let previewTracks: import('../../shared/object-animation').ObjectTrack[] | undefined;
  let poses: import('../../shared/object-animation').ObjectFrame[] | undefined;
  let tiles: PreviewTile[] = [];
  let editorVisible = true;
  let showGuideDepth = false;
  let inspectCamera = false;
  let inspectionId: string | undefined;
  let hidden: ReadonlySet<string> = new Set();
  let hovered: string | undefined;
  let reviewHighlight: { cameraId: string; id: string } | undefined;
  let namesVisible = scene.cameraSpace === '2d';
  let queued = false;
  let closed = false;
  const planar = scene.cameraSpace === '2d';
  const canvasDrag = canvasEdit && (planar || scene.objects.some(o => o.canvas)) ? bindCanvasDrag(canvas, {
    ...canvasEdit, project, time: () => time, redraw: invalidate, pixelsPerUnit: editor.pixelsPerUnit,
    rect: editor.rect, pick, pan: planar ? editor.pan : undefined, pageScale: editor.pageScale,
    plane(id, signal) {
      const frame = editor.frame();
      if (!frame || frame.revision !== project().revision || Math.round(frame.timeMs) !== Math.round(time)) return Promise.resolve(undefined);
      return readObjectPlane(canvas, scene, frame, id, signal, editor.project());
    },
    hit: (x, y) => hit && Math.hypot(hit.x - x, hit.y - y) < 3 ? hit.id : undefined
  }) : undefined;
  const handles = canvasDrag && canvasEdit?.names && webTransformHandles(canvas, canvasEdit.names, canvasDrag.press);
  refreshHandles = () => {
    if (!handles) return;
    const current = project(), id = current.selectedObjectId;
    const object = current.webScene?.objects.find(o => o.objectId === id);
    const track = current.cinematography?.objects?.find(t => t.id === id && !t.part);
    const enabled = editorVisible && !current.selectedObjectIds && !current.generating && canvasEdit?.editable() &&
      object?.transform && object.visible && !hidden.has(object.objectId) && (planar || !!object.canvas) && !track?.hidden;
    const rect = enabled && id ? editor.rect(id) : undefined;
    const frame = editor.frame();
    const rendered = rect && frame?.objects.find(o => o.objectId === id);
    const box = rendered?.canvas && rect ? canvasHandleBox(rendered.canvas, rect)
      : rendered && frame ? canvasDrag.legacyBox(rendered, frame.timeMs, frame.revision) : undefined;
    handles.update(rect, !followsCanvasPath(track, time), box);
    editor.showOutline(!rect);
  };
  function invalidate() {
    if (queued || closed) return;
    queued = true;
    // React clears the previous preview list before publishing its replacement.
    queueMicrotask(() => {
      queued = false;
      if (closed) return;
      refreshHandles();
      const saved = project();
      const current = previewTracks && saved.cinematography
        ? { ...saved, cinematography: { ...saved.cinematography, objects: previewTracks } }
        : saved;
      hit = undefined;
      const frame = webObjectFrame(current, time, poses);
      const draft = canvasDrag?.pose();
      if (draft) frame.objects = frame.objects.map(o => o.objectId === draft.objectId ? draft : o);
      if (dragging()) {
        const selected = new Set(current.selectedObjectIds ?? [current.selectedObjectId]);
        const vector = (v: Vec3): Vector3 => [v.x, v.y, v.z];
        frame.objects = frame.objects.map(object => {
          const node = !object.canvas && object.transform && selected.has(object.objectId) && anchor(object.objectId);
          return node ? { ...object, position: vector(node.getPosition()), rotation: vector(node.getEulerAngles()),
            scale: vector(node.getLocalScale()) } : object;
        });
      }
      if (editorVisible || inspector) {
        const offset = scene.camera === 'offset' ? webCamera(current, time) : undefined;
        const editorFrame = inspectCamera ? withWebCamera({ ...frame, camera: 'studio' }, read())
          : withWebCamera(frame, offset?.view ?? read(), offset?.binding);
        const selectedId = current.generating ? inspectionId : hovered ?? current.selectedObjectId;
        if (editorVisible) editor.render({ ...editorFrame,
          objects: hidden.size ? editorFrame.objects.map(o => hidden.has(o.objectId) ? { ...o, visible: false } : o) : editorFrame.objects,
          selectedId: selectedId && !hidden.has(selectedId) ? selectedId : undefined,
          ...(showGuideDepth && editorFrame.view && editorFrame.camera === 'studio' && { guideDepth: true as const }),
          ...(namesVisible && { showObjectNames: true as const }) }, current, (frame, depth) => { refreshHandles(); onEditorFrame?.(frame, depth); });
        inspector?.render(editorFrame, current);
      }
      for (const [key, surface] of surfaces) {
        if (tiles.some(t => t.canvas === key)) continue;
        surface.destroy();
        surfaces.delete(key);
      }
      for (const tile of tiles) {
        const surface = surfaces.get(tile.canvas) ?? webSurface(tile.canvas, scene, fail);
        surfaces.set(tile.canvas, surface);
        const preview = withWebCamera(frame, tile.view, tile.binding);
        const highlight = tile.cover && reviewHighlight && reviewHighlight.cameraId === tile.cameraId ? reviewHighlight.id : undefined;
        surface.render(panCanvasFrame(preview, scene, tile.canvasPan), current, tile.onFrame, highlight, highlight ? current.selectedObjectId : undefined);
      }
    });
  }
  async function pick(x: number, y: number, passive = false) {
    const revision = project().revision;
    const layout = layoutRevision;
    const id = await editor.pick(x, y, passive);
    if (closed || project().revision !== revision || layout !== layoutRevision) return;
    const object = project().webScene?.objects.find(o => o.objectId === id && o.visible && !hidden.has(o.objectId));
    hit = { x, y, id: object?.objectId };
    return hit.id;
  }
  return {
    noteSurface: {
      highlight(cameraId: string, id?: string) {
        if (!id && reviewHighlight?.cameraId !== cameraId) return;
        reviewHighlight = id ? { cameraId, id } : undefined;
        invalidate();
      },
      ...webNoteSurface(scene, project, cameraId => {
        if (queued || closed) return;
        const tile = tiles.find(t => t.cover && t.cameraId === cameraId);
        const surface = tile && surfaces.get(tile.canvas);
        const frame = surface?.currentFrame();
        if (tile && surface && frame) return { tile, frame, pick: surface.pick };
      })
    },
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
    invalidate, pick, pan: editor.pan,
    focusObjects(ids: string[], apply: (pose: CameraView) => void, direction: 'front' | 'current') {
      invalidate();
      return editor.focusObjects({
        ids,
        current(frame) {
          if (project().revision === frame.revision && time === frame.timeMs) return true;
          // Leave the request pending for the frame containing the new poses.
          invalidate();
          return false;
        },
        fit(reply, frame) {
          const object = frame.objects.find(o => o.objectId === ids[0]);
          if (direction === 'front' && !object?.visible) return false;
          const members = new Set(ids);
          const visible = frame.objects.filter(o => o.visible && members.has(o.objectId));
          if (!visible.length) return false;
          const projection = direction === 'current' && (frame.camera !== 'studio' || frame.lookAt ||
            frame.follow || visible.some(o => o.canvas));
          if (!projection && reply.focusCamera && !planar && !object?.canvas) {
            const view = fitWebObjectFront(reply, ids, object?.frontDirection, anchor, read(), canvas, scene.width / scene.height, direction);
            if (view) {
              editor.resetPageView();
              inspectCamera = true;
              apply(view);
              invalidate();
              return true;
            }
          }
          return editor.fitPage(reply.focusBounds);
        }
      });
    },
    setInspectionObject(id?: string) {
      if (inspectionId === id) return;
      inspectionId = id;
      invalidate();
    },
    hover(id?: string) { hovered = id; invalidate(); },
    setHidden(ids: ReadonlySet<string>) {
      hidden = ids;
      hit = undefined;
      layoutRevision++;
      invalidate();
    },
    showNames(visible: boolean) {
      if (namesVisible === visible) return;
      namesVisible = visible;
      invalidate();
    },
    showGuideDepth(visible: boolean) {
      if (showGuideDepth === visible) return;
      showGuideDepth = visible;
      invalidate();
    },
    labels: editor.labels,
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
      handles?.destroy();
      canvasDrag?.dispose();
      editor.destroy();
      inspector?.destroy();
      inspector = undefined;
      surfaces.forEach(surface => surface.destroy());
    }
  };
}
