import {
  BoundingBox, Color, Entity, Gizmo, Layer, MeshInstance, LAYERID_IMMEDIATE, OutlineRenderer, Quat, Ray,
  ScaleGizmo, TransformGizmo, Vec3, type AppBase
} from 'playcanvas';
import type { ReferenceTarget } from '../agents/agent-references';
import { isSpatialObject, sceneObjects, type CameraView, type DisplayedProject, type Vector3 } from '../../shared/project';
import { sceneSelection } from '../../shared/object-selection';
import { canScaleLight } from '../../shared/studio-light';
import type { Softbox } from '../../shared/softbox-motion';
import { configureScaleHandles, dragReadout, isolateDraggedHandle, transformDelta, transformGizmos, type TransformOperation } from './transform-gizmos';
import { hoverRGB, selectedRGB } from './selection-colors';
import { positionViewportToolbar } from './toolbar-position';
import { bindModelClicks, bindPartModifier } from './model-clicks';
import { cameraSurfacePicker } from '../camera/guides/camera-surface-pick';
import { subjectBounds, contentCorners } from './subject-bounds';
import { fitEditorSelection } from '../../shared/editor-framing';

export type ObjectMode = 'combined' | 'simple' | 'move' | 'rotate' | 'scale';
interface Options {
  project(): DisplayedProject;
  entity(id: string): Entity | undefined;
  subjects(): Iterable<Entity>;
  pickMesh?(x: number, y: number): MeshInstance | undefined;
  pick(x: number, y: number): string | undefined;
  pickModelReference(x: number, y: number): ReferenceTarget | undefined;
  pickAsync?(x: number, y: number): Promise<string | undefined>;
  materialAt?(id: string, x: number, y: number): string | undefined;
  retainOutlines?(targets: ReturnType<typeof sceneSelection>): void;
  materialSurface?(selection: DisplayedProject['selectedMaterial'], subtree?: boolean): Entity | MeshInstance | undefined;
  lights?: {
    previewMove(id: string, position: Vector3): void;
    transform(box: Softbox, entity: Entity, operation: TransformOperation): Softbox;
    save(box: Softbox, revision: number): Promise<unknown>;
  };
  focus(view: CameraView): void;
  view(): CameraView;
  invalidate(): void;
  error(): void;
}
const tuple = (v: Vec3): Vector3 => [v.x, v.y, v.z];
const selectedColor = new Color(selectedRGB[0] / 255, selectedRGB[1] / 255, selectedRGB[2] / 255);
const hoverColor = new Color(hoverRGB[0] / 255, hoverRGB[1] / 255, hoverRGB[2] / 255);
function boundsOf(nodes: Entity[], visibleMeshesOnly = false) {
  let box: BoundingBox | undefined;
  for (const node of nodes) {
    const bounds = subjectBounds(node, visibleMeshesOnly);
    if (box && bounds) box.add(bounds);
    else if (bounds) box = bounds;
  }
  return box;
}
function pose(entity: Entity) {
  return { entity, position: entity.getPosition().clone(), rotation: entity.getRotation().clone(), scale: entity.getLocalScale().clone() };
}
type Pose = ReturnType<typeof pose>;

// Model gestures own a temporary pivot. One release submits one revision-checked edit for the whole selection.
export function objectControls(app: AppBase, camera: Entity, canvas: HTMLCanvasElement, options: Options) {
  const layer = Gizmo.createLayer(app);
  const pivot = new Entity('Object transform pivot', app);
  app.root.addChild(pivot);
  const gizmos = {
    ...transformGizmos(camera.camera!, layer),
    scale: new ScaleGizmo(camera.camera!, layer)
  };
  gizmos.scale.setTheme(gizmos.move.theme);
  gizmos.scale.lowerBoundScale.set(0.00001, 0.00001, 0.00001);
  const outlineLayer = new Layer({ name: 'Object outlines' });
  app.scene.layers.push(outlineLayer);
  const outline = new OutlineRenderer(app, outlineLayer);
  const overlay = app.scene.layers.getLayerById(LAYERID_IMMEDIATE)!;
  const events = new AbortController();
  const listen = { signal: events.signal };
  const readout = dragReadout(canvas);
  isolateDraggedHandle(Object.values(gizmos));
  let mode: ObjectMode = 'simple';
  let proportional = false;
  let ids: string[] = [], nodes: Entity[] = [];
  let visibleSelection: Entity[] = [];
  let hover: string | undefined, locked = false, pathEditing = false, saving = false, disposed = false, cleaning = false;
  let light: Softbox | undefined;
  let edit: { operation: TransformOperation; revision: number; ids: string[]; nodes: Pose[]; pivot: Pose } | undefined;
  let press: { id: number; x: number; y: number; objectId: string } | undefined;
  let clicks: ReturnType<typeof bindModelClicks> | undefined;
  let hoverPart: string | undefined;
  let partMode = false;
  let hoverFrame = 0;
  let hoverX = 0, hoverY = 0;
  const redraw = () => { options.invalidate(); app.renderNextFrame = true; };
  const unavailable = () => locked || pathEditing || options.project()?.generating;
  const supportPicker = cameraSurfacePicker(() => Array.from(options.subjects()).filter(entity => !nodes.includes(entity)));

  let inspectionId: string | undefined;
  let previewHidden: readonly string[] = [];
  let reference: ReferenceTarget | undefined;
  function outlineSurface(surface: Entity | MeshInstance, color: Color, recursive = true) {
    if (surface instanceof MeshInstance) {
      const entity = surface.node as Entity;
      outline.addEntity(entity, color, false);
      outline.removeMeshInstances(entity.render!.meshInstances.filter(mesh => mesh !== surface));
    } else outline.addEntity(surface, color, recursive);
  }
  function refreshOutline() {
    outline.removeAllEntities();
    if (options.project()?.generating) {
      const inspected = inspectionId && options.entity(inspectionId);
      if (inspected && inspected.enabled) outline.addEntity(inspected, selectedColor);
    } else if (!unavailable()) {
      if (reference) {
        const part = reference.ownerId && (reference.kind === 'part' || reference.kind === 'node')
          ? { objectId: reference.ownerId, part: reference.id } : undefined;
        options.retainOutlines?.(part ? [part] : []);
        const surface = reference.kind === 'object' ? options.entity(reference.id) : options.materialSurface?.(part, true);
        if (surface) outlineSurface(surface, hoverColor);
      } else {
        const project = options.project();
        const hovered = hover && options.entity(hover);
        const targets = sceneSelection(project);
        const part = hover && hoverPart ? { objectId: hover, part: hoverPart } : undefined;
        options.retainOutlines?.(part ? [...targets, part] : targets);
        const child = part && options.materialSurface?.(part, true);
        if (child) outlineSurface(child, hoverColor);
        else if (hovered && (!visibleSelection.includes(hovered) || project.selectedTargets?.some(t => t.objectId === hover && t.part)))
          outlineSurface(hovered, hoverColor);
        // A whole-object outline would cover the smaller hover target.
        for (const target of targets) {
          if (child && target.objectId === hover && !target.part) continue;
          const surface = target.part ? options.materialSurface?.({ objectId: target.objectId, part: target.part }, !project.selectedMaterial) : options.entity(target.objectId);
          if (surface) outlineSurface(surface, selectedColor, !project.selectedMaterial);
        }
      }
    }
    outline.outlineCameraEntity.enabled = outline.outlinedMeshInstances.size > 0;
    app.renderNextFrame = true;
  }
  outline.outlineCameraEntity.enabled = false;
  function updatePivot() {
    if (!nodes.length || edit) return;
    const first = nodes[0];
    pivot.setPosition(nodes.length === 1 ? first.getPosition() : boundsOf(nodes)?.center ?? first.getPosition());
    pivot.setRotation(nodes.length === 1 ? first.getRotation() : Quat.IDENTITY);
    pivot.setLocalScale(1, 1, 1);
  }
  let previewMode = false;
  function attach() {
    const combined = mode === 'combined' || mode === 'simple' || (mode === 'scale' && nodes.length > 1);
    const uniformScale = nodes.length === 1 && (mode === 'combined' || (mode === 'scale' && !!light));
    const canScale = !light || canScaleLight(light);
    configureScaleHandles(gizmos.scale, uniformScale, mode === 'scale' && proportional);
    for (const [name, gizmo] of Object.entries(gizmos)) {
      const supported = light?.type !== 'mesh' && (name !== 'rotate' || !light?.lookAt) && (name !== 'scale' || canScale);
      const enabled = !previewMode && supported && nodes.length > 0 && !unavailable() && !saving && (combined ? name !== 'scale' || uniformScale : name === mode);
      if (enabled && !gizmo.nodes.length) gizmo.attach(pivot);
      if (!enabled && gizmo.nodes.length) gizmo.detach();
    }
  }
  function sync() {
    const project = options.project();
    const selection = project?.selectedTargets?.some(target => target.part) ? [] : project?.selectedObjectIds ?? (project?.selectedObjectId ? [project.selectedObjectId] : []);
    if (press && (selection.length !== 1 || selection[0] !== press.objectId || !options.entity(press.objectId))) cancel();
    if (edit && (edit.revision !== project.revision || unavailable() || edit.ids.length !== selection.length ||
        edit.ids.some((id, i) => id !== selection[i] || !options.entity(id)))) cancel();
    // A transform commits against the full selection, including temporarily hidden members.
    visibleSelection = selection.map(id => options.entity(id)).filter(entity => entity !== undefined);
    ids = visibleSelection.length === selection.length ? selection : [];
    if (project.webScene && ids.length) {
      const scene = project.webScene;
      const editable = scene.cameraSpace !== '2d' && scene.camera === 'studio' &&
        ids.every(id => scene.objects.some(o => o.objectId === id && o.transform && o.visible));
      if (!editable) {
        ids = [];
        visibleSelection = [];
      }
    }
    nodes = ids.length ? visibleSelection : [];
    light = options.lights && project?.modeling?.softboxes?.find(box => box.objectId === ids[0]);
    updatePivot();
    attach();
    refreshOutline();
  }
  function begin(operation: TransformOperation = 'move') {
    if (!nodes.length || edit || saving || unavailable()) return false;
    edit = { operation, revision: options.project().revision, ids: [...ids], nodes: nodes.map(pose), pivot: pose(pivot) };
    return true;
  }
  function applyPivot() {
    if (!edit) return;
    const origin = edit.pivot;
    const rotation = new Quat().mul2(pivot.getRotation(), origin.rotation.clone().invert());
    for (const start of edit.nodes) {
      const offset = start.position.clone().sub(origin.position);
      start.entity.setPosition(rotation.transformVector(offset).add(pivot.getPosition()));
      start.entity.setRotation(new Quat().mul2(rotation, start.rotation));
      start.entity.setLocalScale(start.scale.clone().mul(pivot.getLocalScale()));
    }
    if (light && edit.operation === 'move') options.lights?.previewMove(edit.ids[0], tuple(pivot.getPosition()));
    redraw();
  }
  function restore(start: Pose) {
    start.entity.setPosition(start.position);
    start.entity.setRotation(start.rotation);
    start.entity.setLocalScale(start.scale);
  }
  function cancel() {
    const previous = edit;
    edit = undefined;
    const pointer = press;
    press = undefined;
    if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
    readout.hide();
    if (!previous) return;
    for (const start of previous.nodes) restore(start);
    restore(previous.pivot);
    for (const gizmo of Object.values(gizmos)) if (gizmo.nodes.length) gizmo.detach();
    attach();
    redraw();
  }
  function modelChanges(previous: NonNullable<typeof edit>, project: DisplayedProject) {
    const objects = new Map(sceneObjects(project).filter(isSpatialObject).map(object => [object.objectId, object]));
    return previous.nodes.flatMap((start, i) => {
      const objectId = previous.ids[i], object = objects.get(objectId);
      if (!object) return [];
      const { entity } = start;
      const position = entity.getPosition(), rotation = entity.getRotation(), scale = entity.getLocalScale();
      const change: { objectId: string; position?: Vector3; rotation?: Vector3; scale?: Vector3; size?: Vector3 } = { objectId };
      // Apply the same world-space rigid transform to the authored anchor and to its keyed path.
      // Rotating about an evaluated pose can move the anchor even if that pose stays stationary.
      const turn = new Quat().mul2(rotation, start.rotation.clone().invert());
      const delta = turn.transformVector(new Vec3(...object.position).sub(start.position)).add(position);
      if (!delta.equalsApprox(new Vec3(...object.position))) change.position = tuple(delta);
      if (!rotation.equalsApprox(start.rotation)) {
        const base = new Quat().setFromEulerAngles(...(object.rotation ?? [0, 0, 0] as const));
        change.rotation = tuple(turn.mul(base).getEulerAngles());
      }
      if (!scale.equalsApprox(start.scale)) change['size' in object && !('scale' in object) ? 'size' : 'scale'] = tuple(scale);
      return Object.keys(change).length > 1 ? [change] : [];
    });
  }
  async function commit() {
    if (!edit) return;
    const previous = edit;
    const project = options.project();
    edit = undefined;
    readout.hide();
    const start = previous.nodes[0];
    let submit: () => Promise<unknown>;
    if (light && options.lights) {
      const { entity } = start;
      const changed = previous.operation === 'move' ? !entity.getPosition().equalsApprox(start.position)
        : previous.operation === 'rotate' ? !entity.getRotation().equalsApprox(start.rotation)
        : !entity.getLocalScale().equalsApprox(start.scale);
      if (!changed) { updatePivot(); return; }
      const lights = options.lights;
      const updated = lights.transform(light, entity, previous.operation);
      submit = () => lights.save(updated, previous.revision);
    } else {
      const changes = modelChanges(previous, project);
      if (!changes.length) { updatePivot(); return; }
      submit = () => window.studio.moveObject({ projectId: project.projectId, expectedRevision: previous.revision,
        expectedSelectedObjectId: previous.ids[previous.ids.length - 1], expectedSelectedObjectIds: previous.ids,
        requestId: crypto.randomUUID(), changes });
    }
    for (const node of previous.nodes) restore(node);
    saving = true;
    attach();
    try {
      await submit();
    } catch { if (!disposed) options.error(); }
    finally { saving = false; if (!disposed) { sync(); redraw(); } }
  }

  let feedback = '';
  for (const name of ['move', 'rotate', 'scale'] as const) {
    const gizmo = gizmos[name];
    gizmo.mouseButtons.splice(0, 3, true, false, false);
    gizmo.readout = false;
    gizmo.on(Gizmo.EVENT_RENDERUPDATE, () => { app.renderNextFrame = true; });
    gizmo.on(TransformGizmo.EVENT_TRANSFORMSTART, (_point: Vec3, x: number, y: number) => {
      if (begin(name)) readout.show(feedback, x, y);
    });
    gizmo.on(TransformGizmo.EVENT_TRANSFORMREADOUT, (axis: string, _plane: boolean, value: Vec3 | number) => {
      if (edit && name === 'scale' && mode === 'scale' && proportional && (axis === 'x' || axis === 'y' || axis === 'z')) {
        const factor = pivot.getLocalScale()[axis];
        pivot.setLocalScale(factor, factor, factor);
        value = pivot.getLocalScale();
      }
      feedback = name === 'scale' && typeof value !== 'number' ? tuple(value).map((v, i) =>
        'XYZ'[i] + ' ' + v.toFixed(2) + '×').join('  ') : transformDelta(axis, value);
    });
    gizmo.on(TransformGizmo.EVENT_TRANSFORMMOVE, (_: unknown, x: number, y: number) => {
      if (edit) { applyPivot(); readout.show(feedback, x, y); }
    });
    gizmo.on(TransformGizmo.EVENT_TRANSFORMEND, () => { void commit(); });
  }

  // Use the horizontal plane through the picked surface, preserving the original grab offset.
  function planePoint(x: number, y: number, height: number) {
    const origin = camera.getPosition(), direction = camera.camera!.screenToWorld(x, y, 1).sub(origin);
    if (Math.abs(direction.y) < 1e-5) return;
    const t = (height - origin.y) / direction.y;
    if (t > 0 && t < camera.camera!.farClip) return origin.clone().addScaled(direction, t);
  }
  let grabHeight = 0;
  function bodyMove(dx: number, dy: number, x: number, y: number) {
    if (!edit) return;
    const origin = edit.pivot.position;
    const from = planePoint(x, y, grabHeight), to = planePoint(x + dx, y + dy, grabHeight);
    const units = 2 * Math.tan(camera.camera!.fov * Math.PI / 360) *
      Math.max(0.01, origin.clone().sub(camera.getPosition()).dot(camera.forward)) / Math.max(1, canvas.clientHeight);
    const shift = from && to ? to.sub(from) : camera.right.clone().mulScalar(dx * units).addScaled(camera.forward, -dy * units);
    shift.y = 0;
    pivot.setPosition(origin.clone().add(shift));
    applyPivot();
    feedback = Math.round(shift.length() * 1000) + ' mm';
    readout.show(feedback, x + dx, y + dy);
  }
  const pickSelectedSurface = cameraSurfacePicker(() => nodes);
  function clearHover() {
    cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    if (hover !== undefined) {
      hover = hoverPart = undefined;
      refreshOutline();
    }
  }
  function orbitPivot(x: number, y: number, distance = options.view().distance, ignoreSelection = false): Vector3 {
    const project = options.project();
    let selection: BoundingBox | undefined;
    for (const { objectId, part } of ignoreSelection ? [] : sceneSelection(project)) {
      const surface = (part && options.materialSurface?.({ objectId, part }, true)) || options.entity(objectId);
      if (!surface) continue;
      const bounds = surface instanceof MeshInstance ? surface.aabb :
        surface.enabled ? subjectBounds(surface, true) ?? new BoundingBox(surface.getPosition(), Vec3.ZERO) : undefined;
      if (!bounds) continue;
      if (selection) selection.add(bounds);
      else selection = bounds.clone();
    }
    if (selection) return tuple(selection.center);

    const origin = camera.getPosition();
    const direction = camera.camera!.screenToWorld(x, y, 1).sub(origin).normalize();
    const ray = new Ray(origin, direction);
    const mesh = options.pickMesh?.(x, y);
    if (mesh || !options.pickMesh) {
      const roots = mesh?.node instanceof Entity && mesh.node.render ? [mesh.node] : options.subjects();
      const hit = supportPicker(ray, roots, mesh);
      if (hit) return tuple(hit.point);
    }
    // Empty space has no depth. Intersect the cursor ray with the plane
    // through the current view target, parallel to the image.
    const depth = distance / Math.max(1e-6, direction.dot(camera.forward));
    return tuple(direction.mulScalar(depth).add(origin));
  }
  function scheduleHover() {
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      if (unavailable() || press || edit) return;
      const hit = partMode ? options.pickModelReference(hoverX, hoverY) : undefined;
      const next = partMode ? hit?.ownerId ?? hit?.id : options.pick(hoverX, hoverY);
      const part = hit?.ownerId ? hit.id : undefined;
      if (hover === next && hoverPart === part) return;
      hover = next;
      hoverPart = part;
      refreshOutline();
    });
  }
  function bindInput() {
    bindPartModifier(active => {
      if (partMode === active) return;
      partMode = active;
      if (hover) scheduleHover();
    }, events.signal);
    window.addEventListener('blur', clearHover, listen);
    canvas.addEventListener('pointerdown', e => {
      if (edit && e.defaultPrevented) { e.stopImmediatePropagation(); return; }
      if (unavailable() || saving || e.defaultPrevented || e.button !== 0 || !e.isPrimary || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey) return;
      const id = options.pick(e.offsetX, e.offsetY);
      if (!id || ids.length !== 1 || id !== ids[0]) return;
      if (options.project().modeling?.objects.some(model => model.objectId === id && model.role === 'surroundings')) return;
      press = { id: e.pointerId, x: e.offsetX, y: e.offsetY, objectId: id };
      const origin = camera.getPosition();
      const ray = new Ray(origin, camera.camera!.screenToWorld(e.offsetX, e.offsetY, 1).sub(origin).normalize());
      grabHeight = pickSelectedSurface(ray)?.point.y ?? pivot.getPosition().y;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopImmediatePropagation();
    }, listen);
    canvas.addEventListener('pointermove', e => {
      if (press && press.id === e.pointerId) {
        const dx = e.offsetX - press.x, dy = e.offsetY - press.y;
        if (edit || (Math.hypot(dx, dy) >= 4 && begin())) bodyMove(dx, dy, press.x, press.y);
        e.preventDefault();
        e.stopImmediatePropagation();
      } else if (e.defaultPrevented) {
        clearHover();
      } else if (!e.buttons && !unavailable()) {
        hoverX = e.offsetX;
        hoverY = e.offsetY;
        partMode = e.altKey;
        scheduleHover();
      }
    }, listen);
    canvas.addEventListener('pointerup', e => {
      if (press?.id !== e.pointerId) return;
      const { x, y, objectId } = press;
      const dx = e.offsetX - x, dy = e.offsetY - y;
      if (!edit && Math.hypot(dx, dy) >= 4) begin();
      if (edit) { bodyMove(dx, dy, x, y); void commit(); }
      else clicks?.click(objectId, e);
      press = undefined;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      e.stopImmediatePropagation();
    }, listen);
    canvas.addEventListener('pointerleave', clearHover, listen);
    canvas.addEventListener('pointercancel', cancel, { ...listen, capture: true });
    canvas.addEventListener('lostpointercapture', () => { if (press || edit) cancel(); }, listen);
    clicks = bindModelClicks(canvas, {
      blocked: () => locked || saving || !!options.project()?.generating,
      pick: options.pick, pickAsync: options.pickAsync,
      select(id, additive) {
        const project = options.project();
        if (!id) return select(null);
        if (pathEditing && !additive && project.selectedObjectId === id) return select(id);
        void window.studio.selectTargets(project.projectId, [{ objectId: id }], additive ? 'toggle' : 'pick').catch(options.error);
      },
      selectPart(id, additive, x, y) {
        const part = options.materialAt?.(id, x, y);
        const target = part ? { objectId: id, part } : { objectId: id };
        void window.studio.selectTargets(options.project().projectId, [target], additive ? 'toggle' : 'pick').catch(options.error);
      },
      clearModels() {
        if (options.project().selectedObjectId || options.project().selectedMaterial || options.project().selectedTargets?.length) select(null);
      },
      doubleClick(id, toggle, x, y) {
        const model = options.project().modeling?.objects.find(object => object.objectId === id);
        const asset = options.project().assetInstances?.some(instance => instance.objectId === id);
        if (model?.role !== 'surroundings' && (!asset || toggle)) { select(id, toggle); return; }
        const part = !toggle && options.materialAt?.(id, x, y);
        if (part) {
          void window.studio.selectObject(options.project().projectId, id, false, part).catch(options.error);
        } else select(null);
      }
    }, events.signal);
    window.addEventListener('blur', cancel, listen);
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (edit || press) { e.preventDefault(); cancel(); return; }
      if (e.target !== canvas && e.target !== canvas.ownerDocument?.body) return;
      const project = options.project();
      if (project.selectedObjectId || project.selectedTargets?.length || project.selectedMaterial) select(null);
    }, listen);
  }
  function select(id: string | null, toggle = false) {
    clicks?.cancelPending();
    if (!locked && !saving && !options.project().generating)
      void window.studio.selectObject(options.project().projectId, id, toggle).catch(options.error);
  }
  let toolbar: HTMLDivElement | null = null;
  const toolbarOffset = { x: 0, y: 0 };
  function visibleToolbarBounds(box: BoundingBox) {
    const min = box.getMin(), max = box.getMax();
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const lens = camera.camera!;
    const world = new Vec3(), screen = new Vec3();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
      world.set(x, y, z);
      if (lens.viewMatrix.transformPoint(world, screen).z > -lens.nearClip) continue;
      lens.worldToScreen(world, screen, width, height);
      left = Math.min(left, screen.x); right = Math.max(right, screen.x);
      top = Math.min(top, screen.y); bottom = Math.max(bottom, screen.y);
    }
    if (right < 0 || left > width || bottom < 0 || top > height) return;
    return { left: Math.max(0, left), right: Math.min(width, right), top: Math.max(0, top), bottom: Math.min(height, bottom) };
  }
  function placeToolbar(bounds: BoundingBox | undefined) {
    if (!toolbar) return;
    if (!bounds || edit || saving) { toolbar.style.visibility = 'hidden'; return; }
    const handles = boundsOf(Object.values(gizmos).filter(gizmo => gizmo.root.enabled).map(gizmo => gizmo.root), true);
    const anchor = handles && visibleToolbarBounds(handles);
    if (anchor) {
      const x = camera.camera!.worldToScreen(pivot.getPosition()).x;
      positionViewportToolbar(toolbar, canvas, { ...anchor, centerX: Math.max(anchor.left, Math.min(anchor.right, x)) }, toolbarOffset);
    } else {
      positionViewportToolbar(toolbar, canvas, visibleToolbarBounds(bounds), toolbarOffset);
    }
  }
  const frame = app.on('prerender', () => {
    if (cleaning) return;
    if (toolbar && !previewMode) placeToolbar(boundsOf(nodes));
    if (!outline.outlineCameraEntity.enabled) return;
    outline.frameUpdate(camera, overlay, true);
  });
  return {
    sync, cancel, select, bindInput, clearHover, orbitPivot,
    setInspectionObject(id?: string) {
      if (disposed || inspectionId === id) return;
      inspectionId = id;
      refreshOutline();
    },
    highlightReference(next?: ReferenceTarget) {
      if (disposed || (reference?.kind === next?.kind && reference?.id === next?.id && reference?.ownerId === next?.ownerId)) return;
      reference = next;
      refreshOutline();
    },
    gizmos: Object.values(gizmos),
    canEdit: () => !unavailable() && !saving,
    get saving() { return saving; },
    get dragging() { return !!edit; },
    get draggingLightId() { return edit && light?.objectId; },
    interacting: () => !!edit || !!press || saving || !!clicks?.pending(),
    sceneChanged(next: DisplayedProject) {
      const last = options.project();
      if (!last || next.generating || next.revision !== last.revision ||
          next.requestedView?.sequence !== last.requestedView?.sequence) clicks?.reset();
      else if (next.objectSelectionSequence !== last.objectSelectionSequence ||
          next.requestedCameraSelection?.sequence !== last.requestedCameraSelection?.sequence) clicks?.cancelPending();
    },
    setToolbar(element: HTMLDivElement | null) { toolbar = element; toolbarOffset.x = toolbarOffset.y = 0; app.renderNextFrame = true; },
    moveToolbar(dx: number, dy: number) { toolbarOffset.x += dx; toolbarOffset.y += dy; redraw(); },
    isHovered: (entity: Entity) => !!hover && options.entity(hover) === entity,
    isSelected: (entity: Entity) => visibleSelection.includes(entity),
    configure(next: ObjectMode, disabled: boolean, equalRatio = false, preview = false) {
      if (next === mode && disabled === locked && proportional === equalRatio && previewMode === preview) return;
      if (disabled) clicks?.reset();
      cancel();
      mode = next;
      locked = disabled;
      proportional = equalRatio;
      previewMode = preview;
      sync();
      redraw();
    },
    pathEditing(value: boolean) {
      if (value !== pathEditing) { cancel(); pathEditing = value; sync(); }
    },
    focus() {
      const view = fitEditorSelection(options.view(), contentCorners(nodes), { width: canvas.clientWidth, height: canvas.clientHeight });
      if (view && !unavailable()) options.focus(view);
    },
    ground() {
      const bounds = boundsOf(nodes);
      if (!bounds || !begin()) return;
      const bottom = bounds.getMin().y;
      const origin = new Vec3(bounds.center.x, bottom + 0.00001, bounds.center.z);
      const surface = supportPicker(new Ray(origin, new Vec3(0, -1, 0)));
      const ground = options.project().modeling?.ground?.level;
      const y = surface ? Math.max(surface.point.y, ground ?? -Infinity) : ground ?? 0;
      pivot.translate(0, y - bottom, 0);
      applyPivot();
      void commit();
    },
    hideInPreview(ids: readonly string[]) {
      previewHidden = ids;
      options.invalidate();
    },
    clean<T>(render: () => T, preview = false): T {
      const hidden = preview ? previewHidden.map(id => options.entity(id)).filter((node): node is Entity => !!node?.enabled) : [];
      const enabled = Object.values(gizmos).filter(gizmo => gizmo.root.enabled);
      const outlined = outline.outlineCameraEntity.enabled;
      const previous = cleaning;
      cleaning = true;
      for (const gizmo of enabled) gizmo.root.enabled = false;
      outline.outlineCameraEntity.enabled = false;
      try {
        for (const node of hidden) node.enabled = false;
        return render();
      } finally {
        for (const node of hidden) node.enabled = true;
        cleaning = previous;
        outline.outlineCameraEntity.enabled = outlined;
        for (const gizmo of enabled) gizmo.root.enabled = true;
      }
    },
    animate() { if (nodes.length && !edit) updatePivot(); },
    destroy() {
      cancel(); disposed = true; cancelAnimationFrame(hoverFrame); events.abort(); frame.off();
      for (const gizmo of Object.values(gizmos)) gizmo.destroy();
      outline.destroy(); app.scene.layers.remove(outlineLayer); app.scene.layers.remove(layer);
      pivot.destroy(); readout.destroy();
    }
  };
}
