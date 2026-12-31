import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { createPoseSampler } from './pose-sampler';
import { createContentLayer } from './content-layer';
import { sampleGuideDepth } from './guide-depth';
import type { WebFrame, WebGuideDepth, WebPreviewSize } from '../shared/web-scene-protocol';
import type { WebFrameMessage } from '../shared/web-frame-message';
import type { WebScene } from '../shared/web-scene';

type AsyncResult = void | Promise<void>;
type Bounds = [number, number, number, number];
type Binding = (object: WebFrame['objects'][number], frame: WebFrame) => AsyncResult;
interface ThreeBounds {
  min: Record<string, number>; max: Record<string, number>;
  isEmpty(): boolean;
  clone(): ThreeBounds;
  applyMatrix4(matrix: { elements: number[] }): ThreeBounds;
}
interface ThreeNode {
  type?: string;
  isLight?: boolean;
  isScene?: boolean;
  children: ThreeNode[];
  layers: { mask: number };
  matrixWorld?: { elements: number[] };
  boundingBox?: ThreeBounds | null;
  computeBoundingBox?(): void;
  geometry?: { boundingBox: ThreeBounds | null; computeBoundingBox(): void };
  visible: boolean;
  parent?: ThreeNode;
  quaternion: { x: number; y: number; z: number; w: number };
  position: { set(...args: number[]): void };
  updateMatrixWorld(): void;
  rotation: { set(...args: number[]): void };
  scale: { set(...args: number[]): void };
}
interface ThreeScene extends ThreeNode {
  background: unknown;
  environment: unknown;
  fog: unknown;
  onBeforeRender(...args: unknown[]): void;
  add(...nodes: ThreeNode[]): void;
  remove(...nodes: ThreeNode[]): void;
}
interface ThreeVector {
  x: number; y: number; z: number;
  project(camera: unknown): ThreeVector;
  applyQuaternion(rotation: ThreeNode['quaternion']): ThreeVector;
}
interface ThreeAPI {
  Color: new (color: number) => unknown;
  AmbientLight: new (color: number, intensity: number) => ThreeNode;
  DirectionalLight: new (color: number, intensity: number) => ThreeNode;
  Raycaster: new () => {
    setFromCamera(point: { x: number; y: number }, camera: unknown): void;
    intersectObjects(nodes: ThreeNode[], recursive: boolean): { object?: ThreeNode }[];
  };
  Box3: new () => { setFromObject(node: ThreeNode): {
    min: Record<string, number>; max: Record<string, number>; isEmpty(): boolean
  } };
  Vector3: new (x: number, y: number, z: number) => ThreeVector;
}
interface WebAdapter {
  guideDepth?(): WebGuideDepth | undefined;
  poseHistory?: boolean;
  target?(id: string, frame: WebFrame): number[] | undefined;
  pick?(x: number, y: number): string | null;
  bounds?(id: string): Bounds | undefined;
  reset?(): AsyncResult;
  step?(timeMs: number, deltaMs: number): AsyncResult;
  ready?(): AsyncResult;
  resizePreview?(width: number, height: number): AsyncResult;
  renderAt(timeMs: number, frame: WebFrame): AsyncResult;
  dispose?(): void;
}

// This function is injected before author scripts in an opaque-origin sandbox.
// Keep all runtime dependencies inside it so the same SDK works offline.
export function installWebSDK(mode: WebScene['mode'], createLayer?: typeof createContentLayer, makeSampler?: typeof createPoseSampler,
  sampleDepth?: typeof sampleGuideDepth) {
  let adapter: WebAdapter | undefined;
  let session = '';
  let tick = -1;
  let revision = -1;
  let samplePose: ReturnType<typeof createPoseSampler> | undefined;
  let failed = '';
  let objectState: WebFrame['objects'] = [];
  let objectRevision: number | undefined;
  let previewSize: WebPreviewSize | undefined;
  let resources: Map<string, string> | undefined;
  const ready = new Promise<void>(resolve => window.addEventListener('load', () => resolve(), { once: true }));
  const errorText = (error: unknown) => String(error).slice(0, 500);
  function send(requestId: number, type: string, fields = {}) {
    window.parent.postMessage({ version: 1, session, requestId, type, ...fields }, '*');
  }
  function fail(error: unknown) {
    failed = errorText(error);
    if (session) send(0, 'scene.error', { message: failed });
  }
  function frameFromMessage(input: WebFrameMessage): WebFrame {
    if ('objectUpdates' in input) {
      if (objectRevision !== input.frame.revision) throw new Error('Missing Web frame baseline.');
      for (const [index, fields] of input.objectUpdates) {
        if (!objectState[index]) throw new Error('Unknown Web frame object.');
        objectState[index] = Object.assign({ ...objectState[index] }, fields);
      }
    } else {
      objectRevision = input.frame.revision;
      objectState = input.frame.objects;
    }
    // Author callbacks receive a fresh frame. Their mutations must not leak into subsequent samples.
    const objects = objectState.map(object => {
      const copy = { ...object };
      if (copy.canvas) {
        const pose = copy.canvas;
        copy.canvas = { ...pose, position: [...pose.position], size: [...pose.size], scale: [...pose.scale] };
      } else {
        for (const key of ['position', 'rotation', 'scale', 'size'] as const) {
          if (copy[key]) copy[key] = [...copy[key]];
        }
      }
      if (object.content) copy.content = { ...object.content };
      if (object.properties) copy.properties = object.properties.map(property => ({ ...property }));
      if (object.actions) copy.actions = object.actions.map(action => ({ ...action }));
      return copy;
    });
    return { ...input.frame, objects };
  }
  window.addEventListener('error', event => fail(event.message || 'Resource load failed'), true);
  window.addEventListener('unhandledrejection', event => fail(event.reason));
  window.addEventListener('webglcontextlost', () => fail('WebGL context lost'), true);
  let contentLayer: ReturnType<typeof createContentLayer> | undefined;
  window.addEventListener('pagehide', () => {
    contentLayer?.dispose();
    adapter?.dispose?.();
  }, { once: true });
  const actions = new Map<string, (action: WebFrame['actions'][number] | null) => AsyncResult>();
  const bindings = new Map<string, Binding>();
  const nodes = new Map<string, ThreeNode>();
  const ids = new Map<ThreeNode, string>();
  let pick: WebAdapter['pick'];
  let bounds: ((id: string, box?: number[][]) => Bounds | undefined) | undefined;
  let worldFront: ((node: ThreeNode, local: [number, number, number]) => number[]) | undefined;
  let visibleBox: ((id: string) => number[][] | undefined) | undefined;
  let previewBox: ((id: string) => number[][] | undefined) | undefined;
  let isolate: ReturnType<typeof threePreview> | undefined;
  function threePreview(THREE: ThreeAPI) {
    let lights: ThreeNode[] | undefined;
    return (node: ThreeNode) => {
      let root = node;
      while (root.parent && !root.isScene) root = root.parent;
      if (!root.isScene) return;
      const scene = root as ThreeScene;
      const before = scene.onBeforeRender;
      const hidden: ThreeNode[] = [];
      const masks = new Map<ThreeNode, number>();
      let saved: Pick<ThreeScene, 'background' | 'environment' | 'fog'> | undefined;
      // Wait for renderAt to animate the scene, including any updates to fog and sky.
      scene.onBeforeRender = function (...args) {
        before.apply(this, args);
        if (saved) return;
        saved = { background: scene.background, environment: scene.environment, fog: scene.fog };
        scene.background = new THREE.Color(0xf4f4f5);
        scene.environment = null;
        scene.fog = null;
        // Keep parent transforms, but exclude their own geometry and unbound siblings.
        for (let child = node; child !== scene && child.parent; child = child.parent) {
          const parent = child.parent;
          if (parent !== scene) {
            masks.set(parent, parent.layers.mask);
            parent.layers.mask = 0;
          }
          for (const other of parent.children) {
            if (other === child || !other.visible) continue;
            hidden.push(other);
            other.visible = false;
          }
        }
        if (!lights) {
          const key = new THREE.DirectionalLight(0xffffff, 2);
          key.position.set(4, 6, 5);
          // Three updates world matrices before invoking the scene hook.
          key.updateMatrixWorld();
          lights = [new THREE.AmbientLight(0xffffff, 1.8), key];
        }
        scene.add(...lights);
      };
      return () => {
        scene.onBeforeRender = before;
        if (!saved) return;
        if (lights) scene.remove(...lights);
        Object.assign(scene, saved);
        for (const other of hidden) other.visible = true;
        for (const [parent, mask] of masks) parent.layers.mask = mask;
      };
    };
  }

  function previewType(id: string) {
    const node = nodes.get(id);
    if (!node) return 'custom';
    if (node.isLight) return 'light';
    return node.type && /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(node.type) ? node.type.toLowerCase() : 'object3d';
  }
  function bindObject(id: string, update: Binding) {
    if (bindings.has(id)) throw new Error('Duplicate object binding: ' + id);
    bindings.set(id, update);
  }
  // Without a custom binding the SDK frames the whole authored viewport. Evaluate logical
  // pick/bounds with the framing stylesheet disabled, including DOM-based adapters.
  let framingStyle: HTMLStyleElement | undefined;
  let projection: { x: number; y: number; zoom: number } | undefined;
  function frameCanvas(view: NonNullable<WebFrame['canvasView']>) {
    const { center, zoom } = view;
    const x = innerWidth / 2 - center[0] * zoom;
    const y = innerHeight / 2 - center[1] * zoom;
    if (!x && !y && zoom === 1) {
      if (framingStyle) framingStyle.disabled = true;
      projection = undefined;
      return;
    }
    if (!framingStyle) {
      framingStyle = document.createElement('style');
      document.head.append(framingStyle);
    }
    const css = ':root{transform-origin:0 0!important;translate:' + x + 'px ' + y + 'px!important;scale:' + zoom + '!important}';
    if (framingStyle.textContent !== css) framingStyle.textContent = css;
    framingStyle.disabled = false;
    projection = { x: x / innerWidth, y: y / innerHeight, zoom };
  }
  function logical<T>(read: () => T) {
    if (!projection || !framingStyle) return read();
    framingStyle.disabled = true;
    try { return read(); } finally { framingStyle.disabled = false; }
  }
  type CanvasPose = NonNullable<WebFrame['objects'][number]['canvas']>;
  function canvasGeometry(pose: CanvasPose) {
    const radians = pose.rotation * Math.PI / 180;
    return { w: pose.size[0] * pose.scale[0] / 2, h: pose.size[1] * pose.scale[1] / 2,
      cos: Math.cos(radians), sin: Math.sin(radians) };
  }
  function canvasBounds(pose: CanvasPose): Bounds {
    const { w, h, cos, sin } = canvasGeometry(pose);
    const dx = Math.abs(w * cos) + Math.abs(h * sin), dy = Math.abs(w * sin) + Math.abs(h * cos);
    const [x, y] = pose.position;
    return [(x - dx) / innerWidth, (y - dy) / innerHeight, (x + dx) / innerWidth, (y + dy) / innerHeight];
  }
  function pickCanvas(x: number, y: number) {
    let layer = -Infinity, id: string | null = null;
    if (canvasCameraBinding) return null;
    for (const object of objectState) {
      const pose = object.canvas;
      if (!object.visible || !pose || pose.layer < layer) continue;
      const { w, h, sin, cos } = canvasGeometry(pose);
      const dx = x * innerWidth - pose.position[0], dy = y * innerHeight - pose.position[1];
      if (Math.abs(dx * cos + dy * sin) <= w && Math.abs(dy * cos - dx * sin) <= h) {
        id = object.objectId;
        layer = pose.layer;
      }
    }
    return id;
  }
  function pickPoint(x: number, y: number) {
    const hit = (px: number, py: number) => {
      const content = contentLayer?.pick(px, py);
      if (content) return content;
      if (adapter?.pick) return adapter.pick(px, py);
      return pickCanvas(px, py) ?? pick?.(px, py) ?? null;
    };
    const p = projection;
    return p ? logical(() => hit((x - p.x) / p.zoom, (y - p.y) / p.zoom)) : hit(x, y);
  }
  window.addEventListener('click', event => {
    if (session && (contentLayer || adapter?.pick || pick || objectState.some(o => o.canvas))) send(0, 'scene.picked', { objectId: pickPoint(event.clientX / innerWidth, event.clientY / innerHeight) });
  });
  type CameraBinding = (view: NonNullable<WebFrame['view']>, frame: WebFrame) => AsyncResult;
  let cameraBinding: CameraBinding | undefined;
  let canvasCameraBinding: ((view: NonNullable<WebFrame['canvasView']>, frame: WebFrame) => AsyncResult) | undefined;
  const sdk = {
    bindCanvasCamera(apply: NonNullable<typeof canvasCameraBinding>) {
      canvasCameraBinding = apply;
    },
    bindCamera(apply: CameraBinding) {
      cameraBinding = apply;
    },
    samplePose(objectId: string, timeMs: number) {
      if (!samplePose) throw new Error('Register poseHistory: true and sample during rendering.');
      return samplePose(objectId, timeMs);
    },
    bindObject,
    bindAction(objectId: string, actionId: string, apply: (typeof actions extends Map<string, infer T> ? T : never)) {
      actions.set(JSON.stringify([objectId, actionId]), apply);
    },
    three(THREE: ThreeAPI, camera: {
      position: ThreeNode['position']; fov: number; lookAt(...point: number[]): void; updateProjectionMatrix(): void;
      up?: ThreeNode['position'];
    }) {
      isolate = threePreview(THREE);
      worldFront = (node, local) => {
        const direction = new THREE.Vector3(...local);
        for (let owner: ThreeNode | undefined = node; owner; owner = owner.parent) direction.applyQuaternion(owner.quaternion);
        return [direction.x, direction.y, direction.z];
      };
      cameraBinding = (view, frame) => {
        if (frame.camera !== 'studio') return;
        const yaw = view.yaw * Math.PI / 180;
        const pitch = view.pitch * Math.PI / 180;
        const radius = view.distance * Math.cos(pitch);
        const [x, y, z] = view.target;
        camera.position.set(x + radius * Math.sin(yaw), y + view.distance * Math.sin(pitch), z + radius * Math.cos(yaw));
        camera.up?.set(...(view.up ?? [0, 1, 0]));
        camera.lookAt(...view.target);
        camera.fov = view.fov ?? 45;
        camera.updateProjectionMatrix();
      };
      const ray = new THREE.Raycaster();
      pick = (x, y) => {
        ray.setFromCamera({ x: x * 2 - 1, y: 1 - y * 2 }, camera);
        for (const hit of ray.intersectObjects([...nodes.values()], true)) {
          let id: string | undefined;
          let node = hit.object;
          for (; node?.visible; node = node.parent) id ??= ids.get(node);
          if (!node && id) return id;
        }
        return null;
      };
      previewBox = id => {
        const node = nodes.get(id);
        if (!node) return;
        const box = new THREE.Box3().setFromObject(node);
        if (box.isEmpty()) return;
        return [box.min, box.max].map(p => [p.x, p.y, p.z]);
      };
      // Box3.setFromObject includes invisible descendants. Measure the geometry
      // actually drawn by the editor when framing a partially hidden assembly.
      visibleBox = id => {
        const root = nodes.get(id);
        if (!root?.visible) return;
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        const pending = [root];
        while (pending.length) {
          const node = pending.pop()!;
          if (!node.visible) continue;
          for (const child of node.children) pending.push(child);
          if (!node.geometry || !node.matrixWorld) continue;
          node.computeBoundingBox?.();
          if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
          const box = (node.boundingBox ?? node.geometry.boundingBox)?.clone().applyMatrix4(node.matrixWorld);
          if (!box || box.isEmpty()) continue;
          for (const [i, axis] of ['x', 'y', 'z'].entries()) {
            min[i] = Math.min(min[i], box.min[axis]);
            max[i] = Math.max(max[i], box.max[axis]);
          }
        }
        if (min.every(Number.isFinite) && max.every(Number.isFinite)) return [min, max];
      };
      bounds = (id, box = previewBox?.(id)) => {
        if (!nodes.get(id)?.visible) return;
        if (!box) return;
        const xs: number[] = [];
        const ys: number[] = [];
        for (const [x] of box) for (const [, y] of box) {
          for (const [, , z] of box) {
            const point = new THREE.Vector3(x, y, z).project(camera);
            xs.push((point.x + 1) / 2);
            ys.push((1 - point.y) / 2);
          }
        }
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      };
      return (id: string, node: ThreeNode) => {
        bindObject(id, object => {
          node.visible = object.visible;
          if (object.canvas) throw new Error('Use bindObject for canvas objects.');
          if (!object.transform) return;
          node.position.set(...object.position);
          node.rotation.set(...object.rotation.map(value => value * Math.PI / 180));
          node.scale.set(...object.scale);
        });
        nodes.set(id, node);
        ids.set(node, id);
      };
    },
    version: 1,
    gsap(timeline: { pause(): void; seek(seconds: number): void }) {
      timeline.pause();
      return (timeMs: number) => timeline.seek(timeMs / 1000);
    },
    mixer(mixer: { setTime(seconds: number): void }) {
      return (timeMs: number) => mixer.setTime(timeMs / 1000);
    },
    register(value: WebAdapter) {
      if (adapter || typeof value?.renderAt !== 'function') throw new Error('Expected one renderAt adapter.');
      adapter = value;
    },
    resource(path: string) {
      if (!resources) {
        const data = document.getElementById('popact-resources')?.textContent;
        resources = new Map<string, string>(JSON.parse(data || '[]'));
      }
      const url = resources.get(path);
      if (!url) throw new Error('Missing resource: ' + path);
      return url;
    }
  };
  Object.defineProperty(window, 'PopAct', { value: sdk });
  window.addEventListener('message', async event => {
    const input = event.data;
    if (event.source !== window.parent || input?.version !== 1 || !input.session) return;
    if (!session && input.type === 'scene.init') session = input.session;
    if (input.session !== session) return;
    const id = input.requestId;
    try {
      await ready;
      if (failed) throw new Error(failed);
      if (input.type === 'scene.init') {
        if (!adapter && mode !== 'preview') throw new Error('Missing PopAct.register().');
        await adapter?.ready?.();
        await document.fonts.ready;
        send(id, 'scene.ready', { ...(adapter?.resizePreview && { previewResize: true }),
          ...(adapter?.poseHistory && { poseHistory: true }) });
      } else if (input.type === 'scene.pick') {
        send(id, 'scene.picked', { objectId: pickPoint(input.x, input.y) });
      } else if (input.type === 'frame.render') {
        if (input.poseHistory && makeSampler) {
          samplePose = makeSampler(input.poseHistory);
          tick = -1;
        }
        const frame = frameFromMessage(input);
        const contentObjects = frame.objects.filter((object): object is Extract<typeof object, { position: unknown }> => !!object.content);
        // Existing pages can iterate every declared object and look up their own nodes by ID.
        const pageFrame = contentObjects.length ? { ...frame, objects: frame.objects.filter(object => !object.content) } : frame;
        const size: WebPreviewSize | undefined = input.previewSize;
        if (size && adapter?.resizePreview && (size.width !== previewSize?.width || size.height !== previewSize?.height)) {
          await adapter.resizePreview(size.width, size.height);
          previewSize = size;
        }
        if (mode === 'sequential') {
          if (!adapter?.step || !adapter.reset) throw new Error('Sequential scenes require reset and step.');
          const target = Math.floor(frame.timeMs * 60 / 1000);
          if (tick < 0 || target < tick || frame.revision !== revision) {
            await adapter.reset();
            revision = frame.revision;
            tick = 0;
          }
          while (tick < target) await adapter.step(++tick * 1000 / 60, 1000 / 60);
        }
        for (const object of pageFrame.objects) {
          const pending = bindings.get(object.objectId)?.(object, pageFrame);
          if (pending) await pending;
        }
        const active = new Map(frame.actions?.map(action => [JSON.stringify([action.objectId, action.actionId]), action]));
        for (const [key, apply] of actions) if (!active.has(key)) await apply(null);
        for (const [key, action] of active) await actions.get(key)?.(action);
        if (frame.canvasView) {
          if (canvasCameraBinding) await canvasCameraBinding(frame.canvasView, pageFrame);
          else frameCanvas(frame.canvasView);
        }
        if (frame.view && frame.cameraSpace !== '2d') {
          const { view, follow, lookAt } = frame;
          const target = follow && (contentObjects.find(object => object.objectId === follow.id)?.position ?? adapter?.target?.(follow.id, pageFrame));
          if (target && follow) {
            for (let i = 0; i < 3; i++) view.target[i] += target[i] - follow.position[i];
          }
          const aim = lookAt && (contentObjects.find(object => object.objectId === lookAt)?.position ?? adapter?.target?.(lookAt, pageFrame));
          if (aim) {
            const yaw = view.yaw * Math.PI / 180;
            const pitch = view.pitch * Math.PI / 180;
            const radius = view.distance * Math.cos(pitch);
            const x = view.target[0] + radius * Math.sin(yaw) - aim[0];
            const y = view.target[1] + view.distance * Math.sin(pitch) - aim[1];
            const z = view.target[2] + radius * Math.cos(yaw) - aim[2];
            view.target = [aim[0], aim[1], aim[2]];
            view.distance = Math.hypot(x, y, z);
            view.yaw = Math.atan2(x, z) * 180 / Math.PI;
            view.pitch = Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI;
          }
          await cameraBinding?.(view, pageFrame);
        }
        const node = frame.previewObjectId && nodes.get(frame.previewObjectId);
        const restore = node ? isolate?.(node) : undefined;
        try {
          await adapter?.renderAt(frame.timeMs, pageFrame);
          if (!contentLayer && contentObjects.length) contentLayer = createLayer?.();
          await contentLayer?.render(frame);
        } finally {
          restore?.();
        }
        await document.fonts.ready;
        // Live views already follow the host display clock. Only capture needs a painted frame before acknowledging.
        if (input.realtime !== true && !frame.previewObjectId) {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
        const subject = frame.previewObjectId ?? frame.selectedId;
        const box = frame.previewObjectId ? previewBox?.(frame.previewObjectId) : undefined;
        const contentIds = new Set(contentObjects.map(object => object.objectId));
        const content = contentObjects.find(object => object.objectId === subject);
        const projectedBounds = (id: string, pose?: CanvasPose, worldBox?: number[][]) => {
          const rect = contentIds.has(id) ? contentLayer?.bounds(id) : adapter?.bounds ? adapter.bounds(id) : pose && !canvasCameraBinding ? canvasBounds(pose)
            : bounds?.(id, worldBox ?? (id === subject ? box : undefined));
          if (!rect || !projection) return rect;
          const { x, y, zoom } = projection;
          return [rect[0] * zoom + x, rect[1] * zoom + y, rect[2] * zoom + x, rect[3] * zoom + y] as Bounds;
        };
        const { rect, labelAnchors } = subject || frame.showObjectNames ? logical(() => {
          const rect = subject ? projectedBounds(subject, objectState.find(o => o.objectId === subject && o.visible)?.canvas) : undefined;
          if (!frame.showObjectNames) return { rect };
          const labelAnchors: [string, number, number][] = [];
          for (const object of frame.objects) {
            if (!object.visible) continue;
            const area = object.objectId === subject ? rect : projectedBounds(object.objectId, object.canvas);
            if (!area || !area.every(Number.isFinite) || area[2] < 0 || area[3] < 0 || area[0] > 1 || area[1] > 1) continue;
            labelAnchors.push([object.objectId, (area[0] + area[2]) / 2, area[1]]);
          }
          return { rect, labelAnchors };
        }) : {};
        const focusIds = frame.focusIds;
        const focus = focusIds && logical(() => {
          const requested = new Set(focusIds);
          let focusBounds: Bounds | undefined;
          let focusWorldBounds: number[][] | undefined;
          const spatial = frame.cameraSpace !== '2d';
          const focusAnchorIds: string[] = [];
          let focusFront: number[] | undefined;
          for (const object of frame.objects) {
            const id = object.objectId;
            if (!requested.has(id) || !object.visible) continue;
            const node = nodes.get(id);
            // Only a real Three parent suppresses the child's geometry. Logical
            // owners can have independently rendered HTML, canvas or mesh children.
            let ancestor = node;
            while (ancestor?.visible) ancestor = ancestor.parent;
            if (ancestor) continue;
            const box = spatial && !object.canvas ? visibleBox?.(id) : undefined;
            const area = projectedBounds(id, object.canvas, box);
            if (area?.every(Number.isFinite)) {
              focusBounds = focusBounds ? [Math.min(focusBounds[0], area[0]), Math.min(focusBounds[1], area[1]),
                Math.max(focusBounds[2], area[2]), Math.max(focusBounds[3], area[3])] : [...area];
            }
            if (!spatial || object.canvas) continue;
            if (box) {
              if (!focusWorldBounds) focusWorldBounds = box;
              else for (let i = 0; i < 3; i++) {
                focusWorldBounds[0][i] = Math.min(focusWorldBounds[0][i], box[0][i]);
                focusWorldBounds[1][i] = Math.max(focusWorldBounds[1][i], box[1][i]);
              }
            } else focusAnchorIds.push(id);
            if (node && object.frontDirection && id === focusIds[0]) focusFront = worldFront?.(node, object.frontDirection);
          }
          return { focusCamera: !!cameraBinding || frame.camera === 'studio', focusWorldBounds, focusFront, focusBounds,
            ...(spatial && { focusAnchorIds }) };
        });
        const preview = frame.previewObjectId && {
          previewType: content?.content?.type ?? previewType(frame.previewObjectId), previewCamera: !!content || !!cameraBinding
        };
        let guideDepth: WebGuideDepth | undefined;
        if (frame.guideDepth && frame.camera === 'studio' && frame.view) {
          guideDepth = adapter?.guideDepth?.();
          if (!guideDepth) {
            const pickObject = adapter?.pick?.bind(adapter) ?? pick;
            const objectBounds = adapter?.bounds?.bind(adapter) ?? bounds;
            if (pickObject && objectBounds) {
              guideDepth = sampleDepth?.(frame, innerWidth, innerHeight, objectBounds, pickObject);
            }
          }
        }
        send(id, 'frame.ready', { ...preview, ...focus, ...(guideDepth && { guideDepth }), ...(labelAnchors && { labelAnchors }), ...(rect && { bounds: rect }), ...(box && { previewBox: box }) });
      }
    } catch (error) {
      send(id, 'scene.error', { message: errorText(error) });
    }
  });
}

let samplerScript: string | undefined;

export function webDocument(source: string, mode: WebScene['mode']) {
  samplerScript ??= readFileSync(join(__dirname, '../runtime/web-pose-sampler.js'), 'utf8');
  const script = '<script>(()=>{' + samplerScript.replace(/<\/script/gi, '<\\/script') + '\n;(' +
    installWebSDK.toString() + ')(' + JSON.stringify(mode) + ',' + createContentLayer.toString() +
    ',createWebPoseSampler,' + sampleGuideDepth.toString() + ')})()</script>';
  const resources = source.match(/<script type="application\/json" id="popact-resources">[^<]*<\/script>$/)?.[0] ?? '';
  const body = resources ? source.slice(0, -resources.length) : source;
  const doctype = body.match(/^\s*<!doctype[^>]*>/i)?.[0] ?? '';
  return doctype + script + resources + body.slice(doctype.length);
}
