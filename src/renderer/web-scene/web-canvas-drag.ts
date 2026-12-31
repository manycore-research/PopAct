import { sampleCanvasObject, writeCanvasObjectKey } from '../../shared/web-canvas';
import { movementAt, objectPose, setObjectKey, type ObjectTrack } from '../../shared/object-animation';
import { editPropKey } from '../../shared/prop-keyframes';
import type { DisplayedProject, Vector3 } from '../../shared/project';
import type { WebObject } from '../../shared/web-scene';
import type { ObjectPlane } from './web-object-plane';
import type { CanvasOperation, CanvasRect } from './web-transform-handles';

interface RotationBox {
  id: string;
  at: number;
  revision: number;
  width: number;
  height: number;
  normal: number;
  winding: number;
  angle: number;
  scale: number;
}

interface Drag {
  pointer: number; project: DisplayedProject; revision: number; at: number; source: WebObject;
  operation: CanvasOperation; startX: number; startY: number; x: number; y: number;
  centerX: number; centerY: number; lastAngle: number; degrees: number;
  pixels: number; rect?: CanvasRect; current?: WebObject; plane?: ObjectPlane;
  waiting?: Promise<void>; abort: AbortController; miss?: boolean; picked?: string; moved: boolean; released: boolean; confirmed: boolean;
}

export function followsCanvasPath(track: ObjectTrack | undefined, at: number) {
  return track?.segments?.length ? movementAt(track.segments, at).facePath : track?.facePath;
}

async function saveDrag(d: Drag, current: WebObject) {
  const objectId = current.objectId, sequence = d.project.cinematography;
  const request = { projectId: d.project.projectId, expectedRevision: d.revision, expectedSelectedObjectIds: [objectId], requestId: crypto.randomUUID() };
  if (current.canvas) {
    if (sequence?.canvas?.objects?.some(t => t.id === objectId && t.keys.length)) {
      await window.studio.saveCinematography({ ...request, cinematography: {
        ...sequence, canvas: writeCanvasObjectKey(sequence.canvas, objectId, d.at, current.canvas)
      } });
    } else {
      const field = d.operation === 'move' ? 'position' : d.operation === 'rotate' ? 'rotation' : 'scale';
      await window.studio.moveObject({ ...request,
        webChanges: [{ objectId, canvas: { [field]: current.canvas[field] } }] });
    }
    return;
  }
  const track = sequence?.objects?.find(t => t.id === objectId && !t.part);
  if (sequence && track && (track.keys.length || track.segments?.length || track.pendingPositionKeys?.length)) {
    const { position, rotation, scale } = current;
    const pose = { position, rotation, ...(d.operation === 'scale' || objectPose(track, d.at)?.scale ? { scale } : {}) };
    const objects = sequence.objects!;
    const next = track.segments?.length || track.pendingPositionKeys?.length
      ? objects.map(t => t === track ? editPropKey(track, { time: d.at, ...pose }, {
        edit: 'write', channel: d.operation === 'rotate' ? 'rotation' : 'position', newId: crypto.randomUUID()
      }).track : t) : setObjectKey(objects, objectId, undefined, d.at, pose);
    await window.studio.saveCinematography({ ...request, cinematography: { ...sequence, objects: next } });
  } else {
    const field = d.operation === 'move' ? 'position' : d.operation === 'rotate' ? 'rotation' : 'scale';
    await window.studio.moveObject({ ...request, changes: [{ objectId, [field]: current[field] }] });
  }
}

function transformed(d: Drag): WebObject | undefined {
  const o = d.source, pose = o.canvas;
  if (d.operation === 'move') {
    const dx = (d.x - d.startX) / d.pixels, dy = (d.y - d.startY) / d.pixels;
    if (pose) return { ...o, canvas: { ...pose, position: [pose.position[0] + dx, pose.position[1] + dy] } };
    if (d.plane) return { ...o, position: d.plane.translate(o.position, dx, dy) };
  } else if (d.operation === 'rotate') {
    if (pose) return { ...o, canvas: { ...pose, rotation: pose.rotation + d.degrees } };
    if (d.plane) {
      const rotation: Vector3 = [...o.rotation];
      rotation[d.plane.normal] += d.degrees * d.plane.winding;
      return { ...o, rotation };
    }
  } else {
    const length = Math.hypot(d.startX - d.centerX, d.startY - d.centerY);
    const ratio = Math.max(0.001, Math.hypot(d.x - d.centerX, d.y - d.centerY) / Math.max(1, length));
    if (pose) return { ...o, canvas: { ...pose, scale: [pose.scale[0] * ratio, pose.scale[1] * ratio] } };
    const factor = Math.min(ratio, 10000 / Math.max(...o.scale));
    return { ...o, scale: o.scale.map(v => v * factor) as Vector3 };
  }
}

export function bindCanvasDrag(element: HTMLCanvasElement, options: {
  project(): DisplayedProject; editable(): boolean; time(): number;
  hit(x: number, y: number): string | undefined; pixelsPerUnit(): number;
  rect?(id: string): CanvasRect | undefined; pageScale?(): number;
  pick?(x: number, y: number): Promise<string | undefined>;
  plane?(id: string, signal: AbortSignal): Promise<ObjectPlane | undefined>;
  pan?(dx: number, dy: number): void; select?(id: string | null): void;
  redraw(): void; error(): void;
}) {
  const controller = new AbortController();
  const listen = { capture: true, signal: controller.signal };
  let drag: Drag | undefined;
  let saving: Drag | undefined;
  // Legacy pages expose a screen-aligned bound. Keep the box grabbed by the user
  // as the reference for subsequent turns at this playhead.
  let rotationBox: RotationBox | undefined;
  function cancel() {
    if (!drag) return;
    const { pointer, abort } = drag;
    drag = undefined;
    abort.abort();
    if (element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
    options.redraw();
  }
  function valid(d: Drag) {
    const scene = options.project();
    return options.editable() && !scene.generating && !scene.selectedObjectIds && scene.selectedObjectId === d.source.objectId &&
      scene.projectId === d.project.projectId && scene.revision === d.revision && Math.round(options.time()) === d.at;
  }
  function pendingSave() {
    if (saving && !valid(saving)) saving = undefined;
    return saving;
  }
  function refresh(d: Drag) {
    if (!d.moved || !d.confirmed || d.miss || !valid(d)) return;
    d.current = transformed(d);
    if (d.current && d.operation === 'rotate' && d.plane && d.rect && !d.source.canvas && !rotationBox) {
      const { normal, winding } = d.plane;
      rotationBox = { id: d.source.objectId, at: d.at, revision: d.revision, normal, winding,
        width: d.rect.width / d.pixels, height: d.rect.height / d.pixels, angle: d.source.rotation[normal], scale: d.source.scale[0] };
    }
    if (d.current) options.redraw();
  }
  function update(event: PointerEvent, d: Drag) {
    const x = event.clientX, y = event.clientY;
    if (!d.moved && Math.hypot(x - d.startX, y - d.startY) < 3) return;
    const angle = Math.atan2(y - d.centerY, x - d.centerX);
    const diff = angle - d.lastAngle;
    d.degrees += Math.atan2(Math.sin(diff), Math.cos(diff)) * 180 / Math.PI;
    d.lastAngle = angle;
    if (d.miss) options.pan?.(x - d.x, y - d.y);
    d.moved = true;
    d.x = x;
    d.y = y;
    if (d.confirmed && !d.waiting && !d.miss && !d.source.canvas && d.operation !== 'scale') wait(d);
    refresh(d);
  }
  function wait(d: Drag, hit?: Promise<string | undefined>) {
    d.waiting = prepare(d, hit).catch(() => { if (drag === d) { cancel(); options.error(); } });
  }
  async function prepare(d: Drag, hit?: Promise<string | undefined>) {
    if (hit) {
      const id = await hit;
      if (drag !== d || !valid(d)) return;
      if (id !== d.source.objectId) {
        d.miss = true;
        d.picked = id;
        if (d.moved) options.pan?.(d.x - d.startX, d.y - d.startY);
        return;
      }
    }
    d.confirmed = true;
    if (!d.moved) { d.waiting = undefined; return; }
    if (!d.source.canvas && d.operation !== 'scale') {
      d.plane = await options.plane?.(d.source.objectId, d.abort.signal);
      if (!d.plane && !d.abort.signal.aborted) throw new Error('No editable screen plane.');
    }
    if (drag === d) refresh(d);
  }
  function press(event: PointerEvent, handle?: CanvasOperation) {
    if (drag || pendingSave() || !options.editable() || !event.isPrimary || event.button !== 0 || event.defaultPrevented ||
        event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    const project = options.project(), id = project.selectedObjectId;
    if (!id || project.generating || project.selectedObjectIds) return;
    const object = project.webScene?.objects.find(o => o.objectId === id);
    const track = project.cinematography?.objects?.find(t => t.id === id && !t.part);
    if (!object?.transform || !object.visible || track?.hidden || (!object.canvas && project.webScene?.cameraSpace !== '2d')) return;
    const at = Math.round(options.time());
    if (handle === 'rotate' && followsCanvasPath(track, at)) return;
    const rect = options.rect?.(id);
    if (rotationBox && (rotationBox.id !== id || rotationBox.at !== at || rotationBox.revision !== project.revision)) rotationBox = undefined;
    const x = event.offsetX, y = event.offsetY;
    let hit: Promise<string | undefined> | undefined;
    if (!handle) {
      const cached = options.hit(x, y);
      if (cached && cached !== id) return;
      if (!cached) {
        if (!options.pick || !rect || x < rect.left || y < rect.top || x > rect.left + rect.width || y > rect.top + rect.height) return;
        hit = options.pick(x, y);
      }
    }
    const pixels = object.canvas ? options.pixelsPerUnit() : options.pageScale?.() ?? 0;
    if (!(pixels > 0)) return;
    const frame = track && objectPose(track, at);
    const keys = project.cinematography?.canvas?.objects?.find(t => t.id === id)?.keys;
    const source = object.canvas ? { ...object, canvas: sampleCanvasObject(object.canvas, keys, at) } :
      { ...object, position: frame?.position ?? object.position, rotation: frame?.rotation ?? object.rotation, scale: frame?.scale ?? object.scale };
    const viewport = rect && element.getBoundingClientRect();
    const centerX = rect && viewport ? viewport.left + rect.left + rect.width / 2 : event.clientX;
    const centerY = rect && viewport ? viewport.top + rect.top + rect.height / 2 : event.clientY;
    const d: Drag = { pointer: event.pointerId, project, revision: project.revision, at, source, operation: handle ?? 'move',
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, centerX, centerY, pixels, rect,
      lastAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX), degrees: 0, moved: false, released: false, confirmed: !hit, abort: new AbortController() };
    drag = d;
    element.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopImmediatePropagation();
    if (hit) wait(d, hit);
  }
  element.addEventListener('pointerdown', event => press(event), listen);
  element.addEventListener('pointermove', event => {
    if (!drag || drag.released || drag.pointer !== event.pointerId) return;
    if (valid(drag)) update(event, drag);
    else cancel();
    event.stopImmediatePropagation();
  }, listen);
  element.addEventListener('pointerup', async event => {
    const d = drag;
    if (!d || d.released || d.pointer !== event.pointerId) return;
    event.stopImmediatePropagation();
    d.released = true;
    update(event, d);
    if (d.waiting) await d.waiting;
    if (drag !== d) return;
    const active = valid(d);
    if (active && d.current) {
      saving = d;
      if (rotationBox) rotationBox.revision = d.revision + 1;
    }
    cancel();
    if (!active) return;
    if (d.miss && !d.moved) options.select?.(d.picked ?? null);
    if (!d.current) return;
    try {
      // IPC can complete before React publishes the new project to the viewport.
      // Keep drawing the release pose until that project replaces the edited revision.
      await saveDrag(d, d.current);
    } catch {
      if (saving === d) {
        saving = undefined;
        if (rotationBox) rotationBox.revision = d.revision;
      }
      if (controller.signal.aborted) return;
      options.error();
      options.redraw();
    }
  }, listen);
  const finish = (event: PointerEvent) => { if (drag?.pointer === event.pointerId) cancel(); };
  element.addEventListener('pointercancel', finish, listen);
  element.addEventListener('lostpointercapture', event => { if (!drag?.released) finish(event); }, listen);
  window.addEventListener('blur', cancel, listen);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') cancel(); }, listen);
  return {
    press,
    pose() {
      const d = drag ?? pendingSave();
      return d && valid(d) ? d.current : undefined;
    },
    legacyBox(object: WebObject, at: number, revision: number) {
      const basis = rotationBox;
      if (!basis || object.canvas || basis.id !== object.objectId || basis.at !== Math.round(at) || revision > basis.revision) return;
      const { normal, winding } = basis;
      const ratio = (options.pageScale?.() ?? 0) * object.scale[0] / basis.scale;
      return { width: basis.width * ratio, height: basis.height * ratio,
        rotation: (object.rotation[normal] - basis.angle) * winding };
    },
    dispose() {
      controller.abort();
      cancel();
      saving = undefined;
      rotationBox = undefined;
    }
  };
}
