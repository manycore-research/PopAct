import type { ObjectPreviewPose } from './object-preview-pose';
import { createObjectPreviewPass, objectPreviewTile } from './object-preview-render';
import { captureParticleLayer } from '../export/particle-capture';
import { requestShotLens } from './shot-depth-of-field';
import type { ShootingView } from '../../shared/camera-focus';
import { ViewportGraphicsDevice } from '../viewport/playcanvas-app';
import { ShotRenderTarget, videoRenderTarget } from '../export/video-render-target';
import { encodeVideoPng } from '../export/video-png-encoder';
import type { CameraGuide, GuideCameraView } from '../camera/guides/camera-guides';
import { ASPECT_MANUAL, Vec2, Vec3, type AppBase, type Entity } from 'playcanvas';
import type { CameraView, Vector3, ViewportCaptureResult } from '../../shared/project';

import { videoFrameSize, type VideoFrameRequest, type VideoFramePng } from '../../shared/video-export';

export interface PreviewTile {
  canvasPan?: { x: number; y: number };
  cameraId?: string;
  binding?: import('../../shared/cinematography').CameraBindings;
  cover?: boolean;
  canvas: HTMLCanvasElement;
  view: ShootingView;
  aspect: number;
  showExterior?: boolean;
  onFrame?(): void;
}
export interface CameraPort {
  noteSurface?: import('./note-surface').NoteSurface;
  inspectObject?(id: string, canvas: HTMLCanvasElement, failed: (value: boolean) => void, setType: (kind: string) => void): {
    update(pose: ObjectPreviewPose): void;
    dispose(): void;
  };
  webViewport?(): NonNullable<import('../../shared/project').EditorSnapshot['webViewport']>;
  pickModelAsync?(clientX: number, clientY: number): Promise<string | undefined>;
  interacting?(): boolean;
  centerFocus?(view: CameraView): { id?: string; point: Vector3 } | undefined;
  pickGaze?(clientX: number, clientY: number, anchor: Vector3): { id?: string; point: Vector3 };
  pickModel?(clientX: number, clientY: number): string | undefined;
  shotMask?(view: ShootingView, aspect: number, parts?: string[], maxEdge?: number): import('./shot-picker').ShotMask | undefined;
  shotPivot?(view: ShootingView, aspect: number, point: { x: number; y: number }, ignoreSelection?: boolean): Vector3 | undefined;
  pickShot(view: ShootingView, aspect: number, point: { x: number; y: number }): import('../agents/agent-references').ReferenceTarget | undefined;
  referenceParts: ReturnType<typeof import('../viewport/placed-assets').placedAssets>['referenceParts'];
  pickReference(target: Element, x: number, y: number, explicit: boolean): import('../agents/agent-references').ReferenceTarget | null | undefined;
  objectControls?: Pick<ReturnType<typeof import('../viewport-controls/object-controls').objectControls>, 'hideInPreview' | 'highlightReference' | 'configure' | 'focus' | 'ground' | 'setToolbar' | 'moveToolbar'>;
  capturePreview?(canvas: HTMLCanvasElement): string;
  animate(frames: import('../../shared/object-animation').ObjectFrame[], timeMs: number, showEditor?: boolean,
    draftTracks?: import('../../shared/object-animation').ObjectTrack[]): void;
  guides(nodes: CameraGuide[]): void;
  updateGuideViews(cameras: GuideCameraView[]): void;
  zoomBounds?(): [number, number];
  read(): CameraView;
  contentPoints(scope?: 'objects' | 'boxZoom'): Vector3[];
  setEditorHidden?(ids: ReadonlySet<string>): void;
  hoverObject?(id?: string): void;
  setInspectionObject?(id?: string): void;
  // An undefined result means the page was replaced while measuring.
  focusWebObjects?(ids: string[], direction: 'front' | 'current'): Promise<boolean | undefined>;
  objectFront?(id: string, local: Vector3): Vector3 | undefined;
  objectPoints?(id: string): Vector3[];
  previewSoftbox?(id: string, position?: Vector3): void;
  showLightModels?(visible: boolean, only?: string[]): void;
  showNames(visible: boolean, keepSelected?: boolean): void;
  onOrientationChange(listener: () => void): () => void;
  captureReady(): boolean;
  exportPng(projectId: string, revision: number, view?: ShootingView, frame?: VideoFrameRequest): ViewportCaptureResult | undefined;
  apply(view: CameraView): void;
  preview(tiles: PreviewTile[]): void;
}
export type CameraReady = (port: CameraPort | null) => void;

export function positionCamera(camera: Entity, view: CameraView) {
  const yaw = view.yaw * Math.PI / 180;
  const pitch = view.pitch * Math.PI / 180;
  const target = new Vec3(...view.target);
  camera.setPosition(new Vec3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw))
    .mulScalar(view.distance).add(target));
  camera.lookAt(target, new Vec3(...(view.up ?? [0, 1, 0])));
}

// Both views share scene resources and post-processing. Only the render pass sees
// the shooting transform, so orbit input and object picking retain the editor pose.
export function withShotPose<T>(app: AppBase, camera: Entity, view: ShootingView, render: () => T, redrawEditor = true): T {
  const position = camera.getLocalPosition().clone();
  const rotation = camera.getLocalRotation().clone();
  const lens = camera.camera!;
  const far = lens.farClip, near = lens.nearClip, fov = lens.fov;
  const offset = view.rectified || view.projectionOffset ? lens.projectionOffset.clone() : undefined;
  const previousLens = requestShotLens(camera, view.depthOfField);
  try {
    positionCamera(camera, view);
    lens.fov = view.fov ?? fov;
    if (view.projectionOffset) lens.projectionOffset = new Vec2(...view.projectionOffset);
    // A level camera with a shifted lens keeps verticals parallel and the gaze centered.
    if (view.rectified && Math.abs(view.pitch) < 89.9) {
      const position = camera.getPosition();
      const yaw = view.yaw * Math.PI / 180;
      camera.lookAt(position.x - Math.sin(yaw), position.y, position.z - Math.cos(yaw));
      const shift = -Math.tan(view.pitch * Math.PI / 180) / Math.tan(lens.fov * Math.PI / 360);
      lens.projectionOffset = new Vec2(0, shift);
    }
    lens.nearClip = view.clippingEnabled === false ? Math.min(.01, (view.far ?? far) / 2) : view.near ?? near;
    lens.farClip = view.far ?? Math.max(far, view.distance * 2);
    return render();
  } finally {
    requestShotLens(camera, previousLens);
    camera.setLocalPosition(position);
    camera.setLocalRotation(rotation);
    lens.farClip = far; lens.nearClip = near; lens.fov = fov;
    if (offset) lens.projectionOffset = offset;
    if (redrawEditor) app.renderNextFrame = true;
  }
}

// Project the normalized image point through the same lens used by drawPreview.
// The editor canvas can have a different aspect ratio from the delivered frame.
export function pickShotReference<T>(app: AppBase, camera: Entity, pick: (x: number, y: number, distance: number, ignoreSelection?: boolean) => T) {
  return (view: ShootingView, aspect: number, point: { x: number; y: number }, ignoreSelection?: boolean) => {
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    return withShotLens(app, camera, view, aspect, () =>
      pick(Math.min(width - 1, point.x * width), Math.min(height - 1, point.y * height), view.distance, ignoreSelection));
  };
}

export function withShotLens<T>(app: AppBase, camera: Entity, view: ShootingView, aspect: number, sample: () => T) {
  const lens = camera.camera!;
  const mode = lens.aspectRatioMode, ratio = lens.aspectRatio;
  try {
    lens.aspectRatioMode = ASPECT_MANUAL;
    lens.aspectRatio = aspect;
    return withShotPose(app, camera, view, sample);
  } finally {
    lens.aspectRatio = ratio;
    lens.aspectRatioMode = mode;
  }
}

export function capturePng(app: AppBase, camera: Entity, renderedAt: number, view?: ShootingView, frame?: VideoFrameRequest,
  clean: <T>(render: () => T) => T = render => render()): ViewportCaptureResult {
  const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
  if (!frame) {
    const snapshot = () => clean(() => {
      // Restore guides on the next visible frame after capturing the clean framebuffer.
      app.renderNextFrame = true;
      app.render();
      return { png: canvas.toDataURL('image/png'), renderedAt };
    });
    return view ? withShotPose(app, camera, view, snapshot) : snapshot();
  }
  return captureVideoFrame(app, camera, renderedAt, frame, clean);
}

async function captureVideoFrame(app: AppBase, camera: Entity, renderedAt: number, frame: VideoFrameRequest,
  clean: <T>(render: () => T) => T): Promise<VideoFramePng> {
  const started = performance.now();
  const device = app.graphicsDevice;
  const { width, height } = videoFrameSize(frame, device.canvas.width, device.canvas.height);
  const surface = videoRenderTarget(app, width, height);
  const lens = camera.camera!, mode = lens.aspectRatioMode, ratio = lens.aspectRatio;
  let captured: ReturnType<typeof surface.capture>;
  let particles: Uint8ClampedArray<ArrayBuffer> | undefined;
  try {
    lens.aspectRatioMode = ASPECT_MANUAL;
    lens.aspectRatio = frame.shotAspect ?? width / height;
    captured = withShotPose(app, camera, frame.view, () => clean(() => {
      const layerCapture = frame.includeParticleLayer && app.once('postrender', () => {
        try {
          particles = captureParticleLayer(app, lens, surface.device, width, height);
        } catch {
          // Keep the regular screenshot available. Enhanced submission requires the layer.
          console.warn('[FrameRender] Could not capture the particle layer');
        }
      });
      try { return surface.capture(app); }
      finally { if (layerCapture) layerCapture.off(); }
    }), false);
  } finally {
    lens.aspectRatio = ratio;
    lens.aspectRatioMode = mode;
  }
  const submitStart = performance.now();
  const pending = encodeVideoPng(captured.pixels, width, height, frame.shotAspect);
  const submitted = performance.now();
  const [png, particleLayer] = await Promise.all([pending,
    particles && encodeVideoPng(particles, width, height, undefined, true).catch(() => {
      console.warn('[FrameRender] Could not encode the particle layer');
      return undefined;
    })]);
  return { png, particleLayer, renderedAt, timing: { renderMs: captured.rendered - started, readbackMs: captured.read - captured.rendered,
    restoreMs: submitStart - captured.read, syncMs: submitted - started,
    pngSubmitMs: submitted - submitStart, pngReadyMs: performance.now() - submitStart } };
}

export function createShotPreview(app: AppBase, camera: Entity,
  renderClean?: (render: () => void, showExterior: boolean) => void,
  entity?: (id: string) => Entity | undefined,
  withAuthoredVisibility = <T,>(render: () => T) => render()) {
  type Inspector = { id: string; canvas: HTMLCanvasElement; failed: (value: boolean) => void; pose?: ObjectPreviewPose };
  let inspector: Inspector | undefined;
  let objectPass: ReturnType<typeof createObjectPreviewPass> | undefined;
  let tiles: PreviewTile[] = [];
  const rendered = new WeakSet<HTMLCanvasElement>();
  let dirty = false;
  let lastPixelRatio = 0;
  const device = app.graphicsDevice as ViewportGraphicsDevice;
  const surfaces = new Map<string, ShotRenderTarget>();
  function releaseUnused(used: Set<string>) {
    for (const [key, surface] of surfaces) {
      if (used.has(key)) continue;
      surface.destroy();
      surfaces.delete(key);
    }
  }
  function invalidate() { dirty = true; }
  const restore = device.on('devicerestored', invalidate);
  app.once('destroy', () => {
    restore.off();
    releaseUnused(new Set());
  });
  function draw(capturing = false) {
    if (!tiles.length && !inspector) {
      if (surfaces.size) releaseUnused(new Set());
      return;
    }
    const pixelRatio = devicePixelRatio;
    if (!capturing && !dirty && pixelRatio === lastPixelRatio) return;
    const source = app.graphicsDevice.canvas as HTMLCanvasElement;
    const lens = camera.camera!;
    const mode = lens.aspectRatioMode, ratio = lens.aspectRatio;
    const used = new Set<string>();
    try {
      lens.aspectRatioMode = ASPECT_MANUAL;
      const subject = inspector && entity?.(inspector.id);
      const inspection = inspector;
      const objectTile = inspection && subject && withAuthoredVisibility(() => objectPreviewTile(subject, inspection.canvas, inspection.pose));
      inspector?.failed(!objectTile);
      const list: PreviewTile[] = objectTile ? [...tiles, objectTile] : tiles;
      for (const tile of list) {
        const { canvas, view, aspect, showExterior = true } = tile;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx || !source.width || !source.height || !canvas.clientWidth) continue;
        const limit = Math.min(device.maxTextureSize, device.maxRenderBufferSize);
        const nativeWidth = Math.min(canvas.clientWidth * pixelRatio, limit, limit * aspect);
        const width = Math.max(1, Math.round(nativeWidth));
        const height = Math.min(limit, Math.max(1, Math.round(width / aspect)));
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        const key = width + 'x' + height;
        used.add(key);
        let surface = surfaces.get(key);
        if (!surface) {
          surface = new ShotRenderTarget(device, width, height);
          surfaces.set(key, surface);
        }
        const render = () => {
          surface.drawPreview(app, ctx);
          rendered.add(canvas);
          if (!capturing) tile.onFrame?.();
        };
        if (tile === objectTile) {
          const pass = objectPass ??= createObjectPreviewPass(app, camera);
          withShotPose(app, pass.camera, view, () => withAuthoredVisibility(() => pass.draw(objectTile.subject, aspect, render)));
        } else {
          lens.aspectRatio = aspect;
          withShotPose(app, camera, view, () => renderClean ? renderClean(render, showExterior) : render());
        }
      }
    } finally {
      releaseUnused(used);
      lens.aspectRatio = ratio;
      lens.aspectRatioMode = mode;
    }
    lastPixelRatio = pixelRatio;
    dirty = false;
  }
  app.on('framerender', () => draw());
  return {
    coverCanvas() {
      const tile = tiles.find(tile => tile.cover);
      return tile && rendered.has(tile.canvas) ? tile.canvas : undefined;
    },
    capture(canvas: HTMLCanvasElement) {
      draw(true);
      return canvas.toDataURL('image/png');
    },
    inspectObject(id: string, canvas: HTMLCanvasElement, failed: (value: boolean) => void) {
      const request: Inspector = { id, canvas, failed };
      inspector = request;
      invalidate();
      return {
        update(pose: ObjectPreviewPose) {
          if (inspector !== request) return;
          request.pose = pose;
          invalidate();
        },
        dispose() {
          if (inspector !== request) return;
          inspector = undefined;
          invalidate();
        }
      };
    },
    setTiles(next: PreviewTile[]) { tiles = next; dirty = true; },
    invalidate
  };
}
