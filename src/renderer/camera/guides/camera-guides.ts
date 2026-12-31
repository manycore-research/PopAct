import { Entity, type Gizmo, Mat4, Vec3, type AppBase } from 'playcanvas';
import type { ReferenceTarget } from '../../agents/agent-references';
import { cameraGuideTransform, type GuidePoint, type GuideTransform } from './camera-guide-edit';
import { bindStationPlacementInput, type StationPlacement } from '../../viewport-controls/station-placement-input';
import { placementTail } from '../../viewport-controls/station-placement-preview';
import type { ToolbarAnchor } from '../../viewport-controls/toolbar-position';
import { contentCorners, subjectBounds } from '../../viewport-controls/subject-bounds';
import type { ModelLabelActions } from '../../viewport-controls/model-labels';
import { cameraGuideLabels } from './camera-guide-labels';
import { cameraGuideVisuals } from './camera-guide-visuals';
import type { WebGuideOcclusion } from '../../web-scene/web-guide-occlusion';
import { cameraSurfacePicker } from './camera-surface-pick';
import { shotPlacementPoint } from '../../../shared/station-placement';
import { cameraPalette } from '../../../shared/camera-palette';
import { eye } from '../../../shared/camera-geometry';
import type { CameraView, Vector3 } from '../../../shared/project';
import { visibleSegment, type ModeStation, type ScreenSegment, type ShotScreenRect } from '../../viewport-controls/path-mode-position';
import { cameraGuidePicking, midpointObscures, hitsTransformHandle, type GuideHit } from './camera-guide-picking';

export type GuideCameraView = { id: string; view: CameraView; aspect?: number };

export interface CameraGuide {
  trajectory?: 'character' | 'light';
  id: string;
  name: string;
  colorSlot: number;
  view: CameraView;
  paths: Vector3[][];
  pathActive: boolean[];
  pathIds: string[];
  pathGroups: string[];
  previewGroup?: string;
  points: GuidePoint[];
  active: boolean;
  interactive: boolean;
  whole: boolean;
  modeAnchor?(canvas: HTMLCanvasElement, stations: ModeStation[], segments: ScreenSegment[], obstacles: ShotScreenRect[]): void;
  showFrustum: boolean;
  mergeStation: boolean;
  stationLabel?: string;
  transform?: GuideTransform;
  bodyAnchor?(anchor: ToolbarAnchor | undefined, canvas: HTMLCanvasElement): void;
  stationAnchor?(rect: { left: number; top: number; width: number; height: number } | undefined, canvas: HTMLCanvasElement,
    project: (p: Vector3) => { x: number; y: number } | undefined, moving: boolean): void;
  controlAnchors?(canvas: HTMLCanvasElement, project: (point: Vector3) => { x: number; y: number } | undefined): void;
  placement?: StationPlacement;
  aspect: number;
  context: object;
  base: object;
  selectCamera?(): void;
  cancel(): void;
  body?: GuidePoint;
  pathTarget?(index: number, point: Vector3, segment: number): GuidePoint;
}

export function cameraGuides(
  app: AppBase, editor: Entity, subjects: () => Iterable<Entity>, objectId: (entity: Entity) => string | undefined,
  modelControls: { gizmos: Gizmo[]; clearHover(): void }, modelActions?: ModelLabelActions, visibleSubjects = subjects,
  pageLabels?: { read(): { entity: string; name: string; selected: boolean; x: number; y: number }[];
    select(id: string): void; show(visible: boolean): void }, occlusion?: WebGuideOcclusion
) {
  const root = new Entity('Camera guides', app);
  app.root.addChild(root);
  const visuals = cameraGuideVisuals(app, editor, root, occlusion);
  const transform = cameraGuideTransform(app, editor);
  const gizmos = [...modelControls.gizmos, ...transform.gizmos];
  const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
  const labels = cameraGuideLabels(canvas, pressLabel, modelActions && {
    selected: modelActions.selected,
    isSelected: entity => typeof entity !== 'string' && !!modelActions.isSelected?.(entity),
    select: entity => typeof entity === 'string' ? pageLabels?.select(entity) : modelActions.select(entity)
  });
  const pickSurface = cameraSurfacePicker(subjects);
  const events = new AbortController();
  let current: CameraGuide[] = [];
  let namesVisible = true;
  let hover: string | undefined;
  let previewFrame: number | undefined;

  function clearPreviewFrame() {
    if (previewFrame !== undefined) cancelAnimationFrame(previewFrame);
    previewFrame = undefined;
  }
  let lastClick: string | undefined;
  let doubleClick: string | undefined;
  let pressed:
    | {
        id: number;
        guide: CameraGuide;
        target: GuidePoint;
        x: number;
        y: number;
        stepX: Vec3;
        stepY: Vec3;
        choices?: {label: string; select(): void}[];
        selecting?: boolean;
        warned?: boolean;
        fromLabel: boolean;
        next?: Vector3;
        hitObjectId?: string;
        cursor?: { x: number; y: number };
      }
    | undefined;

  const { project, projectSegment, depth, stationRects, screenRay, pointerRay, hitPoint, hitPath, hit, placementPoint } =
    cameraGuidePicking(editor, canvas, visuals, ray => pickSurface(ray, visibleSubjects()), occlusion?.hidden);
  let placement: StationPlacement | undefined;
  const input = bindStationPlacementInput(canvas, () => root.enabled ? placement : undefined, placementPoint,
    () => { app.renderNextFrame = true; }, events.signal, e => {
      const picked = hitPoint(current.filter(g => !g.trajectory && g.interactive), e.offsetX, e.offsetY);
      if (!picked?.target.station || !picked.target.activateOnPress && !picked.choices) return false;
      placement?.finish(false);
      beginPress(e, picked, e.offsetX, e.offsetY);
      return true;
    });
  let playbackFrame = false;
  let staticOverlayValid = false;
  const overlayCamera = new Mat4(), overlayProjection = new Mat4();
  const listener = app.on('prerender', () => {
    if (!root.enabled) return;
    // The 2D canvas can keep its trajectory markers while the editor camera is still.
    // Model names drawn on this same canvas and moving ground drops need a fresh layer.
    const staticOverlay = playbackFrame && (!namesVisible || !!modelActions) && !hover && !pressed &&
      !current.some(g => g.showFrustum && g.whole);
    const world = editor.getWorldTransform(), projection = editor.camera!.projectionMatrix;
    const redraw = labels.begin(!(staticOverlay && staticOverlayValid && overlayCamera.equals(world) &&
      overlayProjection.equals(projection)));
    staticOverlayValid = staticOverlay;
    if (staticOverlay && redraw) {
      overlayCamera.copy(world);
      overlayProjection.copy(projection);
    }
    stationRects.clear();
    if (namesVisible && pageLabels) labels.models(pageLabels.read(), !placement);
    else if (namesVisible) {
      const models = [];
      const selected = modelActions?.selected();
      for (const subject of visibleSubjects()) {
        const bounds = subjectBounds(subject);
        if (!bounds) continue;
        const anchor = project([bounds.center.x, bounds.getMax().y, bounds.center.z]);
        if (anchor) models.push({ entity: subject, x: anchor.x, y: anchor.y, name: subject.name, selected: subject === selected });
      }
      labels.models(models, !placement);
    }
    for (const g of current) {
      const stations = g.placement?.points;
      const last = stations?.at(-1);
      const candidate = g.placement && input.preview(g.placement);
      if (candidate) g.placement?.previewPoint?.(candidate);
      const rect = visuals.frame(g, g.transform ? transform.moving : undefined, candidate ?? last);
      if (stations && last) {
        const knots = g.placement?.previewPoints ?? stations;
        const tail = g.placement?.linear ? [...knots.slice(-2), ...(candidate ? [candidate] : [])]
          : placementTail(knots, candidate, g.placement?.previewTimes);
        labels.placementPath(tail.map(project));
      }
      if (g.bodyAnchor) {
        let anchor: ToolbarAnchor | undefined;
        if (rect && !pressed?.next && !transform.moving) {
          anchor = { left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height };
          const handles = transform.gizmos.filter(gizmo => gizmo.enabled && gizmo.root.enabled);
          for (const point of contentCorners(handles.map(gizmo => gizmo.root))) {
            const p = project(point);
            if (!p) continue;
            anchor.left = Math.min(anchor.left, p.x);
            anchor.top = Math.min(anchor.top, p.y);
            anchor.right = Math.max(anchor.right, p.x);
            anchor.bottom = Math.max(anchor.bottom, p.y);
          }
        }
        g.bodyAnchor(anchor, canvas);
      }
      g.controlAnchors?.(canvas, project);
      g.stationAnchor?.(rect, canvas, project, !!pressed?.next || !!transform.moving);
      if (rect && g.stationLabel) stationRects.set(g.id, rect);
      if (g.showFrustum && !g.stationLabel && (g.whole || hover === g.id || (g.transform && transform.moving))) {
        const [x, y, z] = eye(g.view), a = project([x, y, z]), b = project([x, 0, z]);
        if (a && b) labels.groundDrop(a, b, cameraPalette[g.colorSlot].color);
      }
      if (g.modeAnchor) {
        const stations = g.points.flatMap(marker => {
          const p = marker.station && marker.active && project(marker.point);
          return p ? [{ id: marker.id, x: p.x, y: p.y, first: marker.station === 1 }] : [];
        });
        const segments: ScreenSegment[] = [];
        for (const [index, path] of g.paths.entries()) {
          if (!g.pathActive[index]) continue;
          for (let i = 1; i < path.length; i++) {
            const line = projectSegment(path[i - 1], path[i]);
            if (!line) continue;
            const segment = visibleSegment(g.pathIds[index] + '/' + i, line.pa, line.pb, canvas.clientWidth, canvas.clientHeight);
            if (segment) segments.push(segment);
          }
        }
        const obstacles = current.flatMap(guide => guide.points.flatMap(marker => {
          if (!marker.station && !(guide === g && marker.active)) return [];
          const p = project(marker.point);
          if (!p) return [];
          const width = marker.station ? 38 : 20, height = marker.station ? 32 : 20;
          return [{ left: p.x - width / 2, top: p.y - height / 2, width, height }];
        }));
        if (rect) obstacles.push(rect);
        g.modeAnchor(canvas, stations, segments, obstacles);
      }
      if (rect && !placement && (namesVisible || g.stationLabel)) labels.camera(g, rect);
      if (!redraw) continue;
      const insert = g.points.find(marker => marker.insert);
      const midpoint = insert && project(insert.point);
      for (const marker of g.points) {
        if (marker.station && marker.selected && g.stationLabel) continue;
        const p = project(marker.point);
        if (p && !midpointObscures(marker, p, insert, midpoint))
          labels.point(g, marker, p, marker.connect && project(marker.connect), hover === marker.id && !pressed?.next);
      }
    }
    if (pressed?.next && pressed.cursor) {
      const { target, next, cursor, hitObjectId } = pressed;
      const hint = target.dragLabel?.(next, hitObjectId);
      if (hint) {
        labels.pointerHint(hint, cursor.x, cursor.y);
      } else {
        const delta = next.map((v, i) => (v - target.point[i]) * 1000);
        labels.delta(
          [`X  ${Math.round(delta[0])} mm`, `Y  ${Math.round(-delta[2])} mm`, `Z  ${Math.round(delta[1])} mm`],
          cursor.x,
          cursor.y
        );
      }
    }
    labels.end();
  });

  function cancel() {
    clearPreviewFrame();
    labels.closeMenu();
    lastClick = doubleClick = undefined;
    const drag = pressed;
    pressed = undefined;
    input.reset();
    hover = undefined;
    visuals.hover();
    canvas.style.cursor = '';
    if (drag) {
      drag.guide.cancel();
      if (canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    }
    transform.cancel();
    app.renderNextFrame = true;
  }
  function update(guides: CameraGuide[]) {
    playbackFrame = false;
    staticOverlayValid = false;
    if (pressed) {
      const next = guides.find((g) => g.interactive && g.id === pressed!.guide.id && g.base === pressed!.guide.base);
      if (!next || (!pressed.selecting && next.context !== pressed.guide.context)) cancel();
      else if (pressed.selecting && next.context !== pressed.guide.context) {
        pressed.guide = next;
        pressed.selecting = false;
      }
    }
    if (!guides.length || current[0]?.context !== guides[0]?.context) {
      labels.closeMenu();
    }
    const nextPlacement = guides.find(g => g.placement)?.placement;
    if (placement && !nextPlacement) input.reset();
    if (!placement && nextPlacement) {
      modelControls.clearHover();
      hover = undefined;
      visuals.hover();
    }
    placement = nextPlacement;
    current = guides;
    visuals.update(guides);
    transform.update(guides.find((g) => g.transform)?.transform);
  }
  function beginPress(e: PointerEvent, picked: GuideHit, x: number, y: number, fromLabel = false) {
    const startRay = screenRay(x, y);
    const anchorDepth = depth(new Vec3(...picked.target.point));
    pressed = {
      ...picked,
      id: e.pointerId,
      x, y, fromLabel,
      stepX: screenRay(x + 1, y).sub(startRay).mulScalar(anchorDepth),
      stepY: screenRay(x, y + 1).sub(startRay).mulScalar(anchorDepth)
    };
    if (picked.target.activateOnPress) {
      pressed.selecting = true;
      picked.target.select();
    }
    canvas.focus?.({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function pressLabel(id: string, e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || pressed || transform.moving || !root.enabled || !namesVisible) return;
    const guide = current.find(g => g.id === id);
    if (!guide?.interactive || !guide.selectCamera) return;
    const target: GuidePoint = {
      id,
      point: guide.body?.point ?? eye(guide.view),
      select: guide.selectCamera,
      change: guide.whole ? guide.body?.change : undefined
    };
    // Capture on the viewport so the gesture continues even if the label moves offscreen.
    const rect = canvas.getBoundingClientRect();
    beginPress(e, { guide, target }, e.clientX - rect.left, e.clientY - rect.top, true);
  }

  // Native gizmos register first and preventDefault when a handle wins the press.
  const options = { signal: events.signal };
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.defaultPrevented && transform.moving) {
        e.stopImmediatePropagation();
        return;
      }
      if (e.button !== 0 || e.defaultPrevented || !root.enabled || pressed) return;
      if (placement) return;
      const picked = hit(current, e.offsetX, e.offsetY);
      if (!picked || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) {
        lastClick = doubleClick = undefined;
        return;
      }
      beginPress(e, picked, e.offsetX, e.offsetY);
    },
    options
  );

  const captured = { ...options, capture: true };
  // A key can lie under the fixture's move gizmo, even when the playhead is at another time.
  canvas.addEventListener('pointerdown', e => {
    if (!root.enabled || pressed || !e.isPrimary || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const light = current.find(g => g.trajectory === 'light' && g.interactive);
    const picked = light && hitPoint([light], e.offsetX, e.offsetY);
    if (picked) beginPress(e, picked, e.offsetX, e.offsetY);
  }, captured);
  function dragTo(x: number, y: number) {
    const d = pressed;
    const threshold = d?.target.station ? 3 : 4;
    if (d?.target.blockedDrag && Math.hypot(x - d.x, y - d.y) >= 3) {
      canvas.style.cursor = 'not-allowed';
      if (!d.warned) d.target.blockedDrag();
      d.warned = true;
      return;
    }
    if (!d?.target.change || (!d.next && Math.hypot(x - d.x, y - d.y) < threshold)) return;
    if (!d.next && d.target.selectOnDrag) {
      d.selecting = true;
      d.target.select();
    }
    const surface = d.target.snapToScene && pickSurface(pointerRay(x, y));
    d.hitObjectId = surface ? objectId(surface.entity) : undefined;
    const p = surface
      ? surface.point
      : new Vec3(...d.target.point).addScaled(d.stepX, x - d.x).addScaled(d.stepY, y - d.y);
    if (d.guide.trajectory === 'character') {
      const origin = editor.getPosition(), height = d.target.point[1];
      const from = shotPlacementPoint(origin, screenRay(d.x, d.y), height);
      const to = shotPlacementPoint(origin, screenRay(x, y), height);
      if (from && to) p.set(d.target.point[0] + to.x - from.x, height, d.target.point[2] + to.z - from.z);
      else p.y = height;
    }
    d.cursor = { x, y };
    d.next = [p.x, p.y, p.z];
    return d.next;
  }
  canvas.addEventListener(
    'dblclick',
    (e) => {
      if (e.button !== 0 || e.defaultPrevented || !root.enabled) return;
      const picked = hit(current, e.offsetX, e.offsetY);
      if (picked?.target.doubleSelect && picked.target.id === doubleClick) {
        picked.target.doubleSelect();
        e.stopImmediatePropagation();
      }
    },
    options
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (placement && !pressed) return;
      if (pressed?.id === e.pointerId) {
        const p = dragTo(e.offsetX, e.offsetY);
        if (p) {
          if (previewFrame === undefined)
            previewFrame = requestAnimationFrame(() => {
              previewFrame = undefined;
              if (pressed?.next) pressed.target.change?.(pressed.next, true, pressed.hitObjectId);
            });
          canvas.style.cursor = 'grabbing';
          app.renderNextFrame = true;
        }
        e.stopImmediatePropagation();
      } else if (!e.buttons && current.length) {
        const picked = hit(current, e.offsetX, e.offsetY, 'hover');
        if (picked !== undefined) e.preventDefault();
        const next = picked?.target.id;
        if (next !== hover) {
          hover = next;
          visuals.hover(next);
          app.renderNextFrame = true;
        }
        canvas.style.cursor = picked ? (picked.target.insert ? 'crosshair' : picked.target.change ? 'grab' : 'pointer') : '';
      }
    },
    captured
  );
  canvas.addEventListener(
    'pointerup',
    (e) => {
      const d = pressed;
      if (!d || d.id !== e.pointerId) return;
      clearPreviewFrame();
      const next = dragTo(e.offsetX, e.offsetY);
      const clicked = !d.warned && !next && Math.hypot(e.offsetX - d.x, e.offsetY - d.y) < 4;
      doubleClick = clicked && lastClick === d.target.id ? d.target.id : undefined;
      lastClick = clicked ? d.target.id : undefined;
      pressed = undefined;
      if (next) {
        hover = undefined;
        visuals.hover();
      }
      canvas.style.cursor = '';
      e.stopImmediatePropagation();
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (next && next.some((v, i) => Math.abs(v - d.target.point[i]) > 1e-8)) d.target.change!(next, false, d.hitObjectId);
      else if (next) d.guide.cancel();
      else if (clicked && d.choices) labels.choose(d.choices, e.clientX, e.clientY);
      else if (!d.target.activateOnPress && clicked) d.target.select();
      app.renderNextFrame = true;
    },
    captured
  );
  canvas.addEventListener(
    'lostpointercapture',
    (e) => {
      if (pressed?.id === e.pointerId || transform.moving) cancel();
    },
    captured
  );
  canvas.addEventListener('pointercancel', cancel, captured);
  canvas.addEventListener(
    'pointerleave',
    () => {
      if (!pressed) {
        hover = undefined;
        visuals.hover();
        canvas.style.cursor = '';
        app.renderNextFrame = true;
      }
    },
    options
  );
  window.addEventListener('blur', cancel, options);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && (pressed || transform.moving)) { e.preventDefault(); cancel(); }
    },
    captured
  );
  return {
    interacting: () => !!pressed || !!transform.moving,
    update,
    pickReference(target: Element, clientX: number, clientY: number, explicit: boolean,
      pickModel: (x: number, y: number) => ReferenceTarget | undefined) {
      if (target !== canvas && !labels.containsModelLabel(target)) return;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left, y = clientY - rect.top;
      const ray = pointerRay(x, y);
      if (!explicit && hitsTransformHandle(ray, gizmos)) return;
      const guides = current.filter(g => g.interactive);
      const marker = hitPoint(guides, x, y);
      if (marker) {
        if (!marker.guide.trajectory && marker.target.station) return { kind: 'camera' as const, id: marker.guide.id };
        return;
      }
      const body = guides.length && visuals.pick(ray);
      const cameraId = body && visuals.modelId(body.entity);
      if (cameraId && guides.some(g => !g.trajectory && g.id === cameraId)) return { kind: 'camera' as const, id: cameraId };
      if (hitPath(guides, x, y, ray)) return;
      return pickModel(x, y) ?? null;
    },
    updateViews(cameras: GuideCameraView[]) {
      playbackFrame = true;
      visuals.updateViews(cameras);
    },
    showNames(visible: boolean) {
      namesVisible = visible;
      pageLabels?.show(visible);
      if (!visible) {
        if (pressed?.fromLabel) cancel();
        labels.clearNames();
      }
      app.renderNextFrame = true;
    },
    onOrientationChange(listener: () => void) {
      const last = editor.getRotation().clone();
      const subscription = app.on('frameend', () => {
        const rotation = editor.getRotation();
        if (last.equals(rotation)) return;
        last.copy(rotation);
        listener();
      });
      return () => subscription.off();
    },
    clean<T>(read: () => T): T {
      const previous = root.enabled;
      root.enabled = false;
      visuals.visible(false);
      try {
        return transform.clean(read);
      } finally {
        root.enabled = previous;
        visuals.visible(previous);
      }
    },
    destroy() {
      cancel();
      events.abort();
      listener.off();
      labels.destroy();
      transform.destroy();
      visuals.destroy();
      canvas.style.cursor = '';
    }
  };
}
