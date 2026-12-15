import { modelReference } from './agent-references';
import { setupShotLens } from './shot-depth-of-field';
import { objectControls } from './viewport-controls/object-controls';
import { bindOrbitDrag } from './viewport-controls/orbit-drag';
import { contentCorners } from './viewport-controls/subject-bounds';
import {animatedObjects} from './animated-objects';
import { cameraGuides } from './camera-guides';
import { Color, Entity, LAYERID_WORLD, MeshInstance, Picker, type RenderComponent, Vec2, Vec3 } from 'playcanvas';
import { placedAssets } from './placed-assets';
import { createShotPreview, positionCamera, capturePng, type CameraReady } from './shot-preview';
import { CameraControls } from 'playcanvas/scripts/esm/camera-controls.mjs';
import { createViewportApp, trackViewportSize } from './playcanvas-app';
import { encodeCover } from './cover-image';
import { useExitCover } from './use-exit-cover';
import { useLanguage } from './language';
import { Alert, AlertDescription } from './components/ui/alert';
import { useEffect, useRef, useState } from 'react';
import { createBoxScene } from './box-scene';
import type { CameraView, DisplayedProject, ViewPreset, Vector3 } from '../shared/project';

const directions: Record<ViewPreset, Vector3> = {
  front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], isometric: [2.4, 1.5, 3.2]
};

export default function Viewport({ project, initialCamera, onCameraReady, onCaptureError }: {
  project: DisplayedProject; initialCamera: CameraView | null; onCameraReady: CameraReady; onCaptureError?(message: string): void;
}) {
  const { t } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const initial = useRef({ project, camera: initialCamera });
  const capture = useExitCover(project.projectId);
  const sync = useRef<((scene: DisplayedProject) => void) | null>(null);
  const updateLighting = useRef<((enabled: boolean) => void) | null>(null);
  const [lightingEnabled, setLightingEnabled] = useState(true);
  const [failed, setFailed] = useState(false);
  const [editFailed, setEditFailed] = useState(false);
  const [assetFailed, setAssetFailed] = useState(false);
  useEffect(() => {
    if (assetFailed) onCaptureError?.('Could not load a snapshot model.');
  }, [assetFailed, onCaptureError]);
  useEffect(() => {
    const element = canvas.current!;
    let app: ReturnType<typeof createViewportApp>;
    try {
      app = createViewportApp(element, true);
    } catch {
      onCaptureError?.('Could not initialize the video viewport.');
      setFailed(true);
      return;
    }
    const { project: initialProject, camera: savedCamera } = initial.current;
    const view = createBoxScene(app, initialProject);
    const { radius, center } = view;
    let latest = initialProject;
    const roots = new Map<string, Entity>();
    const owners = new WeakMap<MeshInstance, string>();
    const subjects = () => [...view.subjects(), ...roots.values()];
    const actors=animatedObjects((id,part)=>!part?(view.entity(id) ?? roots.get(id)):undefined);
    const camera = new Entity('Orbit camera', app);
    camera.addComponent('camera', { fov: savedCamera?.fov ?? 38, nearClip: savedCamera?.near ?? radius / 100,
      farClip: savedCamera?.far ?? radius * 100,
      clearColor: new Color().fromString('#edf0f0') });
    app.root.addChild(camera);
    const target = savedCamera ? new Vec3(...savedCamera.target) : center.clone();
    const aspect = Math.max(1, element.clientWidth) / Math.max(1, element.clientHeight);
    const direction = new Vec3(...directions.front).mulScalar(radius * 3.2 / Math.min(1, aspect));
    if (savedCamera) {
      const yaw = savedCamera.yaw * Math.PI / 180, pitch = savedCamera.pitch * Math.PI / 180;
      direction.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw))
        .mulScalar(savedCamera.distance);
    }
    camera.setPosition(direction.add(target));
    camera.lookAt(target);
    const entityId = (entity: Entity) =>
      latest.boxes.find(box => box.objectId && view.entity(box.objectId) === entity)?.objectId ??
      latest.assetInstances?.find(instance => roots.get(instance.objectId) === entity)?.objectId;
    const picker = new Picker(app, 1, 1);
    function pickMesh(x: number, y: number) {
      picker.resize(element.clientWidth, element.clientHeight);
      picker.prepare(camera.camera!, app.scene, [app.scene.layers.getLayerById(LAYERID_WORLD)!]);
      const mesh = picker.getSelection(x, y)[0];
      return mesh instanceof MeshInstance ? mesh : undefined;
    }
    function meshOwner(mesh?: MeshInstance) {
      return mesh ? owners.get(mesh) ?? entityId(mesh.node as Entity) : undefined;
    }
    const pick = (x: number, y: number) => meshOwner(pickMesh(x, y));
    function pickModelReference(x: number, y: number) {
      const mesh = pickMesh(x, y);
      const id = meshOwner(mesh);
      return modelReference(id, id ? placed.partAt(id, mesh) : undefined);
    }
    const models = objectControls(app, camera, element, {
      project: () => latest, entity: id => view.entity(id) ?? roots.get(id), subjects, pick,
      materialAt: (id, x, y) => placed.partAt(id, pickMesh(x, y)),
      materialSurface: selection => selection && placed.surface(selection.objectId, selection.part),
      view: readCamera, focus: applyCamera, invalidate: () => preview.invalidate(), error: () => setEditFailed(true)
    });
    const guides = cameraGuides(app, camera, subjects, entityId, models, {
      selected: () => latest.selectedObjectId ? view.entity(latest.selectedObjectId) ?? roots.get(latest.selectedObjectId) : undefined,
      isSelected: models.isSelected,
      select(entity) {
        const id = entityId(entity);
        if (!id || latest.generating) return;
        models.select(id);
      }
    });
    models.bindInput();
    camera.addComponent('script');
    const controls = camera.script!.create(CameraControls, { properties: {
      enableFly: false, leftButton: 'none', middleButton: 'none', rightButton: 'none',
      moveDamping: 0, rotateDamping: 0, zoomDamping: 0,
      zoomRange: new Vec2(Math.min(radius * 0.35, savedCamera?.distance ?? Infinity),
        Math.max(radius * 25, savedCamera?.distance ?? 0)), focusPoint: target
    } })!;
    const orbitEvents = new AbortController();
    bindOrbitDrag(element, { read: readCamera, apply: applyCamera }, orbitEvents.signal, event => {
      if (event.pointerType !== 'mouse') return false;
      controls.leftButton = event.shiftKey ? 'pan' : 'none';
      return !event.shiftKey;
    });
    let revision = initialProject.revision;
    let renderedAt = 0;
    app.on('postrender', () => { if (!renderedAt) renderedAt = Date.now(); });
    setupShotLens(app, camera);
    const clean = <T,>(render: () => T) => models.clean(() => guides.clean(render));
    const preview = createShotPreview(app, camera, clean);
    const placed = placedAssets(app, {
      add(id, root) { roots.set(id, root); },
      loaded(id, root) {
        for (const render of root.findComponents('render') as RenderComponent[])
          for (const mesh of render.meshInstances) owners.set(mesh, id);
        models.sync();
        preview.invalidate();
      },
      remove(id) { roots.delete(id); },
      error: setAssetFailed
    });
    placed.sync(latest);
    models.sync();
    let sequence: number | undefined;
    sync.current = project => {
      if (project.revision !== revision || project.selectedObjectId !== latest.selectedObjectId || project.generating) models.cancel();
      models.sceneChanged(project);
      latest = project;
      if (project.revision !== revision) {
        actors.resync(()=>{ view.sync(project); placed.sync(project); });
        preview.invalidate();
        revision = project.revision;
        renderedAt = 0;
      }
      models.sync();
      const request = project.requestedView;
      if (!request || request.sequence === sequence) return;
      sequence = request.sequence;
      const distance = request.framing?.distance ?? camera.getPosition().distance(controls.focusPoint);
      const target = request.framing ? new Vec3(...request.framing.target) : view.center;
      camera.setPosition(new Vec3(...directions[request.preset]).normalize().mulScalar(distance).add(target));
      camera.lookAt(target);
      controls.focusPoint = target;
      app.renderNextFrame = true;
    };
    updateLighting.current = enabled => {
      view.setLighting(initialProject.projectId === 'product-demo' && enabled);
      preview.invalidate();
    };
    // Input updates keep running while the static scene redraws only on camera or scene changes.
    app.autoRender = false;
    const previousPose = camera.getWorldTransform().clone();
    app.on('update', () => {
      const pose = camera.getWorldTransform();
      if (!previousPose.equals(pose)) {
        previousPose.copy(pose);
        app.renderNextFrame = true;
      }
    });
    trackViewportSize(app, element, 2);
    app.start();
    function readCamera(): CameraView {
      const focus = controls.focusPoint.clone();
      const offset = new Vec3().sub2(camera.getPosition(), focus);
      return {
        fov: camera.camera!.fov, near: camera.camera!.nearClip, far: camera.camera!.farClip,
        target: [focus.x, focus.y, focus.z], distance: offset.length(),
        yaw: Math.atan2(offset.x, offset.z) * 180 / Math.PI,
        pitch: Math.atan2(offset.y, Math.hypot(offset.x, offset.z)) * 180 / Math.PI
      };
    }
    function applyCamera(pose: CameraView) {
      positionCamera(camera, pose);
      camera.camera!.fov = pose.fov ?? camera.camera!.fov;
      controls.zoomRange = new Vec2(Math.min(controls.zoomRange.x, pose.distance), Math.max(controls.zoomRange.y, pose.distance));
      controls.focusPoint = new Vec3(...pose.target);
      camera.camera!.farClip = Math.max(camera.camera!.farClip, pose.far ?? 0, pose.distance * 2);
      app.renderNextFrame = true;
    }
    onCameraReady({
      referenceParts: placed.referenceParts,
      pickReference: (target, x, y, explicit) => latest.generating ? undefined : guides.pickReference(target, x, y, explicit, pickModelReference),
      interacting: () => guides.interacting() || models.interacting(),
      objectControls: models,
      guides(nodes) {
        models.pathEditing(nodes.some(n => n.trajectory === 'character' && n.active && n.interactive));
        guides.update(nodes);
      },
      animate(frames) { actors.apply(frames); models.animate(); preview.invalidate(); app.renderNextFrame = true; },
      read: readCamera,
      contentPoints: () => contentCorners(subjects()),
      objectPoints(id) {
        const entity = view.entity(id) ?? roots.get(id);
        return entity ? contentCorners([entity]) : [];
      },
      updateGuideViews: guides.updateViews,
      showNames: guides.showNames,
      onOrientationChange: guides.onOrientationChange,
      captureReady: () => !!renderedAt && placed.ready,
      exportPng(id, expectedRevision, pose, frame) {
        if (!renderedAt || !placed.ready || id !== initialProject.projectId || revision !== expectedRevision) return;
        return actors.withFrames(frame?.objects,()=>capturePng(app, camera, renderedAt, pose, frame, clean));
      },
      apply: applyCamera,
      preview: preview.setTiles
    });
    capture.current = () => clean(() => {
      app.render();
      return { image: encodeCover(element), camera: readCamera() };
    });
    return () => {
      onCameraReady(null);
      capture.current = null;
      sync.current = null;
      updateLighting.current = null;
      orbitEvents.abort();
      models.destroy();
      picker.destroy();
      placed.destroy();
      guides.destroy();
      view.destroy();
      app.destroy();
    };
  }, [capture, onCameraReady]);
  useEffect(() => { sync.current?.(project); }, [project]);
  useEffect(() => { updateLighting.current?.(lightingEnabled); }, [lightingEnabled]);
  return <div className="relative flex min-h-0 flex-1 items-center justify-center bg-muted" aria-label={t('viewport.title')}>
    <canvas ref={canvas} tabIndex={-1} className="absolute inset-0 size-full touch-none" hidden={failed} />
    {project.projectId === 'product-demo' && !failed && <label className="absolute right-3 top-3 z-10 flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-card-foreground shadow-sm">
      {t('projects.speakerLighting')}
      <input type="checkbox" role="switch" className="peer sr-only" checked={lightingEnabled} onChange={event => setLightingEnabled(event.target.checked)} />
      <span aria-hidden="true" className="flex h-5 w-9 items-center rounded-full bg-muted-foreground p-0.5 peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
        <span className={`size-4 rounded-full bg-white shadow-sm transition-transform ${lightingEnabled ? 'translate-x-4' : ''}`} />
      </span>
    </label>}
    {editFailed && <button role="alert" className="absolute bottom-10 rounded bg-card p-2 text-sm" onClick={() => setEditFailed(false)}>{t('scene.editNotSaved')}</button>}
    {assetFailed && <Alert variant="destructive" className="mx-4 max-w-md">
      <AlertDescription>{t('assets.previewFailed')}</AlertDescription>
    </Alert>}
    {failed && <Alert variant="destructive" className="mx-4 max-w-md">
      <AlertDescription>{t('viewport.webglFailed')}</AlertDescription>
    </Alert>}
  </div>;
}
