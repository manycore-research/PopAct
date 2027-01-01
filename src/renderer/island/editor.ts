import { editorVisibility, worldFront } from '../viewport/editor-visibility';
import type { ShootingView } from '../../shared/camera-focus';
import { ShotPicker, withPartPicks } from '../preview/shot-picker';
import { modelReference } from '../agents/agent-references';
import { setupShotLens } from '../preview/shot-depth-of-field';
import { sceneTargets, type TargetLookup } from '../../shared/camera-targets';
import { fitEditorSelection } from '../../shared/editor-framing';
import { transformedLight } from './light-transform';
import { createGround } from './continuous-ground';
import { cameraSurfacePicker } from '../camera/guides/camera-surface-pick';
import { objectControls } from '../viewport-controls/object-controls';
import { bindOrbitDrag } from '../viewport-controls/orbit-drag';
import { contentCorners, subjectBounds } from '../viewport-controls/subject-bounds';
import { animatedObjects } from '../viewport/animated-objects';
import { cameraGuides, type CameraGuide } from '../camera/guides/camera-guides';
import type { VideoFrameRequest } from '../../shared/video-export';
import { createViewportApp, trackViewportSize } from '../viewport/playcanvas-app';
import { pickShotReference, withShotLens, createShotPreview, capturePng } from '../preview/shot-preview';
import { encodeCover } from '../lib/cover-image';
import {
  AppBase, Color, Entity, LAYERID_WORLD, MeshInstance, Ray, Vec3
} from 'playcanvas';
import type { CameraView, DisplayedProject, Vector3, ViewPreset } from '../../shared/project';
import { modelObjectId } from './model-object';
import { placedAssets } from '../viewport/placed-assets';
import { studioSoftboxes } from './studio-softboxes';
import { outdoorEnvironment, studioEnvironment } from './environment';
import { editorObjects } from './editor-objects';

const views: Record<ViewPreset, Vector3> = {
  front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], isometric: [2.4, 1.5, 3.2]
};
const initialYaw = -150;

export function openSceneEditor(canvas: HTMLCanvasElement, studio: boolean,
  reportEditFailure: () => void, reportAssetFailure: (failed: boolean) => void) {
  const app = createViewportApp(canvas, true);
  try {
    return mountEditor(app, canvas, studio, reportEditFailure, reportAssetFailure);
  } catch (error) {
    app.destroy();
    throw error;
  }
}

function mountEditor(app: AppBase, canvas: HTMLCanvasElement, studio: boolean, reportEditFailure: () => void, reportAssetFailure: (failed: boolean) => void) {
  app.autoRender = false;
  const camera = new Entity('Scene view');
  camera.addComponent('camera', { fov: 50, nearClip: 0.08, farClip: 1600 });
  app.root.addChild(camera);
  let lightTargets: TargetLookup | undefined;
  const studioLighting = studio ? studioEnvironment(app, camera) : undefined;
  const rig = studioSoftboxes(app, (id, time) => lightTargets?.(id, time));
  let showLights = true;
  const target = new Vec3(0, 0.9, -1.8);
  let yaw = initialYaw, pitch = 13, distance = 12, maxDistance = 45;
  let minDistance = 2;
  let hasEditorView = false;
  let fitted = false;
  let viewBeforeInspection: CameraView | null = null;
  function orbit() {
    const h = yaw * Math.PI / 180, v = pitch * Math.PI / 180;
    camera.setPosition(target.x + distance * Math.cos(v) * Math.sin(h), target.y + distance * Math.sin(v),
      target.z + distance * Math.cos(v) * Math.cos(h));
    camera.lookAt(target);
    studioLighting?.setOrbitDistance(distance);
    app.renderNextFrame = true;
  }
  orbit();
  const outdoor = studioLighting ? undefined : outdoorEnvironment(app, camera);
  const getFrame = setupShotLens(app, camera, outdoor?.frame);
  const clearColor = camera.camera!.clearColor.clone();
  let underwater: NonNullable<DisplayedProject['modeling']>['underwater'];
  function syncUnderwater(settings: typeof underwater) {
    if (!underwater && !settings) return;
    underwater = settings;
    const fog = getFrame().volumetricFog;
    fog.enabled = !!settings;
    camera.camera!.clearColor = settings ? Color.BLACK : clearColor;
    if (!settings) return;
    fog.tint.linear(new Color().fromString(settings.color));
    fog.density = 1 / settings.attenuationDistance;
    fog.heightFalloff = 0;
    fog.ambientIntensity = 1;
    fog.maxDistance = 6 * settings.attenuationDistance;
    fog.localSpotLights = true;
  }
  const objects = editorObjects(app, () => timelineTime, failed => {
    if (failed) reportAssetFailure(true);
    app.renderNextFrame = true;
    preview.invalidate();
  });
  const { entities, objectIds, syncObject, syncTransform } = objects;
  let ground: ReturnType<typeof createGround> | undefined;
  const visibility = editorVisibility(id => entities.get(id));
  const visibleEntities = () => Array.from(entities.values()).filter(node => node.enabled);
  const actors = animatedObjects((id, part) => part ? objects.part(id, part) : entities.get(id));
  let timelineTime = 0;
  function sampleEnvironment(timeMs: number) {
    rig.setTime(timeMs, controls.draggingLightId);
    objects.sample(timeMs);
  }
  const picker = new ShotPicker(app, 1, 1);
  const world = app.scene.layers.getLayerById(LAYERID_WORLD)!;
  let latest: DisplayedProject;
  let viewSequence: number | undefined;
  function pickMesh(x: number, y: number) {
    picker.resize(canvas.clientWidth, canvas.clientHeight);
    picker.prepare(camera.camera!, app.scene, [world]);
    const hit = picker.getSelection(x, y)[0];
    return hit instanceof MeshInstance ? hit : undefined;
  }
  function meshOwner(hit?: MeshInstance) {
    return hit ? modelObjectId(hit.node, objectIds) ?? modelObjectId(hit.node, rig.ids) : undefined;
  }
  const materialPicker = cameraSurfacePicker(() => entities.values());
  const pick = (x: number, y: number) => meshOwner(pickMesh(x, y));
  function partAt(id: string, mesh: MeshInstance | undefined, x: number, y: number) {
    if (!mesh) return;
    const part = placed.partAt(id, mesh) ?? objects.partAt(id, mesh);
    if (part) return part;
    const root = entities.get(id);
    if (!root || !objects.hasParts(id)) return;
    const origin = camera.getPosition();
    const direction = camera.camera!.screenToWorld(x, y, 1).sub(origin).normalize();
    const hit = materialPicker(new Ray(origin, direction), [root], mesh);
    return hit && objects.partAt(id, hit.instance, hit.index);
  }
  function pickModelReference(x: number, y: number) {
    const mesh = pickMesh(x, y);
    const id = meshOwner(mesh);
    return modelReference(id, id ? partAt(id, mesh, x, y) : undefined);
  }
  const controls = objectControls(app, camera, canvas, {
    project: () => latest, entity: id => visibility.entity(id) ?? (showLights ? rig.panel(id) : undefined),
    subjects: visibleEntities, pick, pickMesh, pickModelReference,
    lights: {
      previewMove: rig.updatePose,
      transform: (box, entity, operation) => transformedLight(box, entity, operation, Math.round(timelineTime), lightTargets),
      save(box, revision) {
        return window.studio.saveSoftboxes({ projectId: latest.projectId, expectedRevision: revision,
          expectedSelectedObjectId: box.objectId, requestId: crypto.randomUUID(), environment: {
            softboxes: latest.modeling!.softboxes!.map(item => item.objectId === box.objectId ? box : item)
          } });
      }
    },
    materialAt: (id, x, y) => partAt(id, pickMesh(x, y), x, y),
    retainOutlines: objects.retainOutlines,
    materialSurface(selection, subtree) {
      if (selection && !visibility.entity(selection.objectId)) return;
      const branch = subtree && selection && objects.part(selection.objectId, selection.part);
      if (branch) return branch;
      const modeled = objects.materialSurface(selection);
      return modeled ?? (selection && placed.surface(selection.objectId, selection.part));
    },
    view: readCamera, focus: applyCamera, error: reportEditFailure, invalidate: () => preview.invalidate()
  });
  const placed = placedAssets(app, {
    add(id, entity) { entities.set(id, entity); objectIds.set(entity, id); },
    loaded() {
      visibility.sync();
      controls.sync();
      preview.invalidate();
      fitModels();
    },
    remove(id) { entities.delete(id); },
    error: reportAssetFailure
  });
  let renderedAt = 0;
  function readCamera(): CameraView {
    return { fov: camera.camera!.fov, near: camera.camera!.nearClip, far: camera.camera!.farClip, target: [target.x, target.y, target.z], yaw, pitch, distance };
  }
  function readEditorView() {
    return viewBeforeInspection ?? (hasEditorView ? readCamera() : null);
  }
  function rememberEditorView() {
    viewBeforeInspection = null;
    hasEditorView = true;
  }
  function moveCamera(view: CameraView) {
    camera.camera!.fov = view.fov ?? camera.camera!.fov;
    target.set(...view.target);
    ({ yaw, pitch, distance } = view);
    minDistance = Math.min(minDistance, distance);
    maxDistance = Math.max(maxDistance, distance);
    camera.camera!.farClip = Math.max(camera.camera!.farClip, view.far ?? 0, distance * 2);
    orbit();
  }
  function applyCamera(view: CameraView) {
    moveCamera(view);
    rememberEditorView();
  }
  function sync(project: DisplayedProject, initialCamera?: CameraView | null) {
    const opening = !latest;
    const completed = latest?.generating && !project.generating;
    if (completed) fitted = false;
    const sceneChanged = !latest || latest.revision !== project.revision;
    if (sceneChanged) {
      lightTargets = project.modeling?.softboxes?.some(box => box.follow || box.lookAt) ? sceneTargets(project) : undefined;
      renderedAt = 0;
      app.once('postrender', () => { if (latest.revision === project.revision) renderedAt = Date.now(); });
    }
    const attenuationDistance = project.modeling?.underwater?.attenuationDistance;
    const delta = latest?.projectId === project.projectId &&
      latest.modeling?.underwater?.attenuationDistance === attenuationDistance &&
      project.objectEdit?.baseRevision === latest.revision ? project.objectEdit : undefined;
    if (sceneChanged || latest?.selectedObjectId !== project.selectedObjectId || project.generating) controls.cancel();
    controls.sceneChanged(project);
    latest = project;
    const scene = project.modeling ?? project.island;
    const sceneObjects = scene?.objects ?? [];
    if (sceneChanged) actors.resync(() => {
      preview.invalidate();
      const updatedObjects = delta ? delta.indices.map(index => sceneObjects[index]) : sceneObjects;
      if (delta?.transformsOnly) {
        for (const object of updatedObjects) syncTransform(object, entities.get(object.objectId)!);
        return;
      }
      if (!delta) {
        placed.sync(project);
        const ids = new Set([...sceneObjects, ...(project.assetInstances ?? [])].map(object => object.objectId));
        for (const [id, entity] of entities) {
          if (ids.has(id)) continue;
          objects.remove(id, entity);
        }
      }
      const trackedParts = new Set(project.cinematography?.objects?.filter(track => track.part).map(track => track.id));
      for (const object of updatedObjects) syncObject(object, trackedParts, attenuationDistance);
    });
    visibility.sync();
    rig.sync(project.modeling?.softboxes, project.modeling?.pointLightFalloff);
    outdoor?.apply(project.modeling ?? (project.island ? { ...project.island, waterLevel: -0.62 }
      : { hour: 12, cloudCoverage: 0.2 }));
    if (sceneChanged) {
      syncUnderwater(project.modeling?.underwater);
      const modeling = project.modeling;
      studioLighting?.apply(modeling?.reflectionEnvironment, !!modeling?.softboxes?.some(light =>
        light.type === 'sun' && (modeling.underwater || light.objectId === 'imported-water-key')));
    }
    const surface = project.modeling?.ground;
    if (surface) {
      ground ??= createGround(app, camera);
      ground.apply(surface);
    } else if (ground) {
      ground.destroy();
      ground = undefined;
    }
    if (initialCamera) {
      camera.camera!.nearClip = initialCamera.near ?? camera.camera!.nearClip;
      camera.camera!.farClip = initialCamera.far ?? camera.camera!.farClip;
      applyCamera(initialCamera);
    }
    if (!project.generating && viewBeforeInspection) applyCamera(viewBeforeInspection);
    const view = project.requestedView;
    if ((opening && project.modeling && !project.generating) || completed) viewSequence = view?.sequence;
    if (view && viewSequence !== view.sequence) {
      viewSequence = view.sequence;
      if (project.generating) viewBeforeInspection = readEditorView();
      const [x, y, z] = views[view.preset];
      yaw = Math.atan2(x, z) * 180 / Math.PI;
      pitch = Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI;
      if (view.framing) {
        target.set(...view.framing.target);
        distance = view.framing.distance;
      }
      orbit();
      if (!project.generating) rememberEditorView();
    }
    fitModels();
    // Far scenery extends the clipping range independently of the subject framing.
    if (sceneChanged && project.modeling) {
      for (const model of project.modeling.objects) {
        if (model.role !== 'surroundings') continue;
        const bounds = subjectBounds(entities.get(model.objectId)!);
        if (bounds) camera.camera!.farClip = Math.max(camera.camera!.farClip,
          bounds.center.distance(target) + bounds.halfExtents.length() + maxDistance);
      }
    }
    controls.sync();
    app.renderNextFrame = true;
  }

  function fitModels() {
    if (latest.generating || !latest.modeling || hasEditorView || fitted || !placed.ready) return;
    const subjects = [...objects.framingEntities(latest)];
    let largest = 0;
    let front = new Vec3(0, 0, 1);
    for (const subject of subjects) {
      const size = subjectBounds(subject, false, true)?.halfExtents.lengthSq() ?? 0;
      if (size > largest) {
        largest = size;
        front = subject.getRotation().transformVector(new Vec3(0, 0, 1));
      }
    }
    const view = fitEditorSelection({ ...readCamera(),
      yaw: Math.atan2(front.x, front.z) * 180 / Math.PI,
      pitch: Math.atan2(front.y, Math.hypot(front.x, front.z)) * 180 / Math.PI
    }, contentCorners(subjects), { width: canvas.clientWidth, height: canvas.clientHeight });
    if (!view) return;
    maxDistance = Math.max(45, view.distance * 4);
    view.far = Math.max(view.far ?? 1600, maxDistance * 2);
    moveCamera(view);
    fitted = true;
  }

  const guides = cameraGuides(app, camera, visibleEntities, entity => objectIds.get(entity), controls, {
    selected: () => latest?.selectedObjectId ? visibility.entity(latest.selectedObjectId) ?? rig.panel(latest.selectedObjectId) : undefined,
    isSelected: controls.isSelected,
    isHovered: controls.isHovered,
    select(entity) {
      const id = objectIds.get(entity) ?? rig.ids.get(entity);
      if (id) controls.select(id);
    }
  }, function* () { yield* visibleEntities(); yield* rig.panels(); });
  controls.bindInput();
  const preview = createShotPreview(app, camera, (render, exterior) => withoutGizmos(render, exterior, true), id => {
    const binding = latest.modeling?.softboxes?.find(box => box.objectId === id)?.meshBinding;
    return entities.get(binding?.objectId ?? id) ?? rig.panel(id);
  }, visibility.withAuthoredVisibility);
  const events = new AbortController();
  const listen = { signal: events.signal };
  bindOrbitDrag(canvas, { read: readCamera, apply: applyCamera, orbitPivot: controls.orbitPivot }, events.signal);
  canvas.parentElement!.addEventListener('wheel', event => {
    if (event.target !== canvas && !(event.target instanceof Element && event.target.closest('.model-name-label'))) return;
    event.preventDefault();
    if (controls.draggingLightId) return;
    distance = Math.min(maxDistance, Math.max(minDistance, distance * Math.exp(event.deltaY * 0.001)));
    orbit();
    rememberEditorView();
  }, { ...listen, passive: false });

  const viewportSize = trackViewportSize(app, canvas, 1.5);
  app.start();
  function withoutGizmos<T>(read: () => T, showExterior = true, reviewing = false) {
    return visibility.withAuthoredVisibility(() => renderWithoutGizmos(read, showExterior, reviewing));
  }
  function renderWithoutGizmos<T>(read: () => T, showExterior: boolean, reviewing: boolean) {
    const hidden: Entity[] = [];
    if (!showExterior) {
      if (ground?.entity.enabled) hidden.push(ground.entity);
      for (const model of latest.modeling?.objects ?? []) {
        const entity = entities.get(model.objectId);
        if (model.role === 'surroundings' && entity?.enabled) hidden.push(entity);
      }
    }
    try {
      for (const entity of hidden) entity.enabled = false;
      return controls.clean(() => guides.clean(() => rig.withoutModels(() => !showExterior && outdoor ? outdoor.withoutExterior(read) : read())), reviewing);
    } finally {
      for (const entity of hidden) entity.enabled = true;
    }
  }

  return {
    sync,
    readEditorView,
    get assetsReady() { return placed.ready && objects.decalsReady; },
    cameraPort: {
      referenceParts: placed.referenceParts,
      shotMask: (view: ShootingView, aspect: number, parts?: string[], maxEdge?: number) =>
        withShotLens(app, camera, view, aspect, () => withoutGizmos(() => {
          const capture = (keys?: Map<MeshInstance, string>) => picker.snapshot(app, camera.camera!, world, aspect, mesh => {
            const id = meshOwner(mesh);
            return modelReference(id, id ? keys?.get(mesh) ?? placed.partAt(id, mesh) ?? objects.partAt(id, mesh) : undefined);
          }, maxEdge);
          if (!parts?.length) return capture();
          const owners = new Set(parts);
          return withPartPicks(world, mesh => {
            const id = meshOwner(mesh);
            return id && owners.has(id) ? objects.batchRanges(id, mesh) : undefined;
          }, capture);
        }, true, true)),
      shotPivot: pickShotReference(app, camera, (x, y, distance, ignoreSelection) => withoutGizmos(() => controls.orbitPivot(x, y, distance, ignoreSelection), true, true)),
      pickShot: pickShotReference(app, camera, (x, y) => withoutGizmos(() => pickModelReference(x, y), true, true)),
      pickReference: (target: Element, x: number, y: number, explicit: boolean) => controls.saving || latest.generating ? undefined : guides.pickReference(target, x, y, explicit, pickModelReference),
      interacting: () => guides.interacting() || controls.interacting(),
      objectControls: controls,
      pickModel(clientX: number, clientY: number) {
        const rect = canvas.getBoundingClientRect();
        return pick(clientX - rect.left, clientY - rect.top);
      },
      guides(nodes: CameraGuide[]) {
        controls.pathEditing(nodes.some(n => n.trajectory === 'character' && n.active && n.interactive));
        guides.update(nodes);
      },
      animate(frames: import('../../shared/object-animation').ObjectFrame[], timeMs: number) {
        timelineTime = timeMs;
        sampleEnvironment(timeMs);
        actors.apply(frames);
        controls.animate();
        preview.invalidate();
        app.renderNextFrame = true;
      },
      previewSoftbox(id: string, position?: Vector3) {
        rig.updatePose(id, position);
        preview.invalidate();
        app.renderNextFrame = true;
      },
      capturePreview(tile: HTMLCanvasElement) {
        viewportSize.resize();
        return preview.capture(tile);
      },
      read: readCamera,
      contentPoints: (scope: 'objects' | 'boxZoom') => contentCorners(scope === 'objects'
        ? visibleEntities()
        : [...objects.framingEntities(latest), ...rig.panels()]),
      setEditorHidden(ids: ReadonlySet<string>) {
        visibility.set(ids);
        controls.sync();
        app.renderNextFrame = true;
      },
      setInspectionObject: controls.setInspectionObject,
      hoverObject(id?: string) {
        controls.highlightReference(id ? { kind: 'object', id } : undefined);
      },
      objectFront: (id: string, local: Vector3) => worldFront(entities.get(id), local),
      objectPoints(id: string) {
        const meshLight = latest.modeling?.softboxes?.find(light => light.objectId === id)?.meshBinding;
        const entity = entities.get(meshLight?.objectId ?? id) ?? rig.panel(id);
        return entity ? contentCorners([entity]) : [];
      },
      updateGuideViews: guides.updateViews,
      showNames: guides.showNames,
      showLightModels(visible: boolean) {
        showLights = visible;
        rig.modelsVisible(visible);
        controls.sync();
        app.renderNextFrame = true;
      },
      onOrientationChange: guides.onOrientationChange,
      captureReady: () => !!renderedAt && placed.ready && objects.decalsReady,
      exportPng(id: string, revision: number, pose?: CameraView, frame?: VideoFrameRequest) {
        if (!renderedAt || !placed.ready || !objects.decalsReady || latest.projectId !== id || latest.revision !== revision) return;
        if (frame?.sceneTimeMs !== undefined) sampleEnvironment(frame.sceneTimeMs);
        try {
          viewportSize.resize();
          return actors.withFrames(frame?.objects, () =>
            capturePng(app, camera, renderedAt, pose, frame, render => withoutGizmos(render, frame?.showExterior)));
        } finally {
          if (frame?.sceneTimeMs !== undefined) sampleEnvironment(timelineTime);
        }
      },
      apply: applyCamera,
      inspectObject: preview.inspectObject,
      preview: preview.setTiles
    },
    captureCover() {
      app.update(0);
      const camera = readEditorView() ?? (latest.generating ? null : readCamera());
      const tile = preview.coverCanvas();
      if (tile) return { image: encodeCover(tile), camera };
      viewportSize.resize();
      return withoutGizmos(() => {
        app.render();
        return { image: encodeCover(canvas), camera };
      });
    },
    destroy() {
      controls.destroy();
      placed.destroy();
      events.abort();
      guides.destroy();
      picker.destroy();
      ground?.destroy();
      rig.destroy();
      studioLighting?.destroy();
      outdoor?.destroy();
      objects.destroy();
      app.destroy();
    }
  };
}
