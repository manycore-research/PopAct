import {
  AppBase, Asset, BoundingBox, Color, ContainerResource, Entity, type EventHandle, RenderComponent, Vec2, Vec3
} from 'playcanvas';
import { CameraControls } from 'playcanvas/scripts/esm/camera-controls.mjs';
import type { ModelFormat } from './asset-library';
import { encodeCover } from '../lib/cover-image';
import { createViewportApp } from '../viewport/playcanvas-app';
import { trackMaterialRefraction } from '../viewport/material-refraction';
import { loadLocalAsset } from '../viewport/local-container';

async function previewFile(file: File, format: ModelFormat): Promise<File> {
  const extension = file.name.split('.').pop()!.toLowerCase();
  if (['glb', 'gltf', 'ply'].includes(extension)) return file;
  const bytes = await window.studio.convertAsset(extension, await file.arrayBuffer());
  return new File([bytes], format === 'Mesh' ? 'preview.glb' : 'preview.ply');
}

function placeAsset(app: AppBase, asset: Asset, splats: boolean) {
  if (splats) {
    const cloud = new Entity('Asset', app);
    cloud.setLocalEulerAngles(180, 0, 0);
    cloud.addComponent('gsplat', { asset, castShadows: false });
    app.root.addChild(cloud);
    const bounds = cloud.gsplat!.customAabb;
    if (!bounds) throw new Error('Missing splat bounds');
    const worldBounds = new BoundingBox();
    worldBounds.setFromTransformedAabb(bounds, cloud.getWorldTransform());
    return worldBounds;
  }

  const model = (asset.resource as ContainerResource).instantiateRenderEntity();
  app.root.addChild(model);
  let bounds: BoundingBox | undefined;
  for (const render of model.findComponents('render') as RenderComponent[]) {
    for (const mesh of render.meshInstances) {
      if (bounds) bounds.add(mesh.aabb);
      else bounds = mesh.aabb.clone();
    }
  }
  if (!bounds) throw new Error('Empty mesh');
  app.scene.ambientLight = new Color(0.36, 0.38, 0.40);
  const key = new Entity('Key light', app);
  key.addComponent('light', { type: 'directional', color: new Color(1, 0.95, 0.88), intensity: 0.9 });
  key.setLocalEulerAngles(45, 30, 0);
  app.root.addChild(key);
  return bounds;
}

async function firstSplatFrame(app: AppBase, signal?: AbortSignal) {
  // Sorting runs asynchronously. A rendered background alone is not a valid cover.
  const until = AbortSignal.timeout(30000);
  const stop = signal ? AbortSignal.any([signal, until]) : until;
  stop.throwIfAborted();
  let ready: EventHandle | undefined;
  const listeners = new AbortController();
  try {
    await new Promise<void>((resolve, reject) => {
      stop.addEventListener('abort', () => reject(stop.reason), { once: true, signal: listeners.signal });
      ready = app.systems.gsplat!.on('frame:ready', (_camera, _layer, sorted, loading) => {
        if (sorted && !loading) resolve();
      });
      app.start();
    });
  } finally { ready?.off(); listeners.abort(); }
}

export async function openAssetViewport(canvas: HTMLCanvasElement, file: File, format: ModelFormat, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const source = await previewFile(file, format);
  signal?.throwIfAborted();
  const splats = format === '3DGS';
  canvas.width = 640;
  canvas.height = 360;
  canvas.id ||= 'asset-' + crypto.randomUUID();
  const app = createViewportApp(canvas, !splats, splats);
  const context = canvas.getContext('webgl2');
  function dispose() {
    app.destroy();
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  try {
    const asset = await loadLocalAsset(app, source, splats, signal);
    signal?.throwIfAborted();
    const bounds = placeAsset(app, asset, splats);
    const radius = bounds.halfExtents.length();
    if (!Number.isFinite(radius) || radius <= 0) throw new Error('Empty geometry');
    const camera = new Entity('Preview camera', app);
    camera.addComponent('camera', { fov: 36, nearClip: radius / 1000, farClip: radius * 120,
      clearColor: new Color().fromString('#e9eef0') });
    const distance = radius * 1.07 / Math.sin(Math.PI / 10);
    app.root.addChild(camera);
    camera.setPosition(new Vec3(1, 0.62, 1.45).normalize().mulScalar(distance).add(bounds.center));
    camera.lookAt(bounds.center);
    if (!splats) trackMaterialRefraction(app, camera.camera!);
    if (splats) await firstSplatFrame(app, signal);
    else app.start();
    app.autoRender = false;
    return {
      cover() { app.render(); return encodeCover(canvas); },
      interact() {
        camera.addComponent('script');
        camera.script!.create(CameraControls, { properties: {
          enableFly: false, enablePan: false, rightButton: 'orbit', moveDamping: 0, rotateDamping: 0, zoomDamping: 0,
          focusPoint: bounds.center.clone(), zoomRange: new Vec2(radius * 0.04, radius * 50)
        } });
        const previous = camera.getWorldTransform().clone();
        app.on('update', () => {
          const pose = camera.getWorldTransform();
          if (!pose.equals(previous)) { previous.copy(pose); app.renderNextFrame = true; }
        });
        app.systems.gsplat?.on('frame:request', () => { app.renderNextFrame = true; });
        app.renderNextFrame = true;
      },
      dispose
    };
  } catch (error) { dispose(); throw error; }
}

export async function createAssetCover(file: File, format: ModelFormat) {
  const viewport = await openAssetViewport(document.createElement('canvas'), file, format);
  try { return viewport.cover(); } finally { viewport.dispose(); }
}
