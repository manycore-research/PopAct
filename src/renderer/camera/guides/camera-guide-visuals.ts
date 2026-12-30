import {
  Asset,
  BLEND_NORMAL,
  Color,
  CULLFACE_NONE,
  Entity,
  Gizmo,
  LINECAP_ROUND,
  LINEJOIN_ROUND,
  WideLine,
  WideLineRenderer,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  ShaderMaterial,
  StandardMaterial,
  Mat4,
  Vec4,
  Vec3,
  type AppBase,
  type RenderComponent
} from 'playcanvas';
import cameraModelUrl from '../../assets/shooting-camera.glb';
import { cameraBodyCorners, cameraBodyScale } from '../../../shared/editor-framing';
import { eye } from '../../../shared/camera-geometry';
import type { Vector3 } from '../../../shared/project';
import { cameraPalette } from '../../../shared/camera-palette';
import type { CameraGuide, GuideCameraView } from './camera-guides';
import { cameraSurfacePicker } from './camera-surface-pick';
import { motionGuideColors } from './motion-guide-colors';
import type { WebGuideOcclusion } from '../../web-scene/web-guide-occlusion';
import { isTrajectoryDot, type GuidePoint } from './camera-guide-edit';
import { midpointObscures } from './camera-guide-picking';

// The film set shades the mesh in view space before tinting its material luminance.
function cameraMaterial() {
  return new ShaderMaterial({
    uniqueName: 'Film set camera',
    attributes: { aPosition: SEMANTIC_POSITION, aNormal: SEMANTIC_NORMAL },
    vertexGLSL: `
      attribute vec3 aPosition;
      attribute vec3 aNormal;
      uniform mat4 matrix_model;
      uniform mat4 matrix_view;
      uniform mat4 matrix_viewProjection;
      varying vec3 vNormal;
      void main() {
        vNormal = mat3(matrix_view * matrix_model) * aNormal;
        gl_Position = matrix_viewProjection * matrix_model * vec4(aPosition, 1.0);
      }`,
    fragmentGLSL: `
      varying vec3 vNormal;
      uniform vec3 baseColor;
      uniform vec3 tint;
      uniform float brightness;
      void main() {
        float light = 0.55 + 0.45 * max(dot(normalize(vNormal), normalize(vec3(-0.4, 0.7, 1.0))), 0.0);
        vec3 c = baseColor * light;
        c = mix(12.92*c, 1.055*pow(c, vec3(1.0/2.4))-0.055, step(vec3(0.0031308), c));
        float luminance = dot(c, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor = vec4(min(vec3(1.0), tint * (0.5 + 0.5*luminance) * brightness), 1.0);
      }`
  });
}

const palette = cameraPalette.map((p) => ({
  color: new Color().fromString(p.color),
  frustum: new Color().fromString(p.color + '8c')
}));
const pathInactive = new Color().fromString(motionGuideColors.inactive);
const pathActive = new Color().fromString(motionGuideColors.active);
const pathHovered = pathInactive.clone().mulScalar(1.08);

const bodyCorners = cameraBodyCorners.map(point => new Vec3(...point));

function fitCameraModel(model: Entity, editor: Entity) {
  const lens = editor.camera!,
    origin = model.getPosition();
  const depth = origin.clone().sub(editor.getPosition()).dot(editor.forward);
  if (depth < lens.nearClip || depth > lens.farClip) return;
  const matrix = new Mat4().mul2(lens.projectionMatrix, lens.viewMatrix);
  const clip = matrix.transformVec4(new Vec4(origin.x, origin.y, origin.z, 1));
  if (Math.abs(clip.x) > clip.w || Math.abs(clip.y) > clip.w) return;
  const offsets = bodyCorners.map((corner) => {
    const offset = model.getRotation().transformVector(corner);
    return matrix.transformVec4(new Vec4(offset.x, offset.y, offset.z, 0));
  });
  const canvas = lens.system.app.graphicsDevice.canvas as HTMLCanvasElement;
  const w = canvas.clientWidth / 2,
    h = canvas.clientHeight / 2;
  if (!w || !h) return;
  function bounds(scale: number) {
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const offset of offsets) {
      const divisor = clip.w + offset.w * scale;
      if (divisor <= 0) return { left, top, width: Infinity, height: Infinity };
      const x = w * (1 + (clip.x + offset.x * scale) / divisor);
      const y = h * (1 - (clip.y + offset.y * scale) / divisor);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { left, top, width: right - left, height: bottom - top };
  }
  let scale = cameraBodyScale;
  const rect = bounds(scale),
    size = Math.max(rect.width, rect.height);
  if (size >= 24 && size <= 72) {
    model.setLocalScale(scale, scale, scale);
    return rect;
  }
  const target = size < 24 ? 24 : 72;
  let low = 0,
    high = scale;
  const extent = (s: number) => {
    const b = bounds(s);
    return Math.max(b.width, b.height);
  };
  while (extent(high) < target && high < 1e12) high *= 2;
  for (let i = 0; i < 22; i++) {
    const mid = (low + high) / 2;
    if (extent(mid) < target) low = mid;
    else high = mid;
  }
  scale = (low + high) / 2;
  model.setLocalScale(scale, scale, scale);
  return bounds(scale);
}

export function cameraGuideVisuals(app: AppBase, editor: Entity, root: Entity, occlusion?: WebGuideOcclusion) {
  const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
  const layer = Gizmo.createLayer(app, 'Editor camera bodies');
  editor.camera!.layers = [...editor.camera!.layers, layer.id];
  const bodyMaterial = cameraMaterial();
  const groundRing = Array.from({ length: 32 }, (_, i) => {
    const angle = 2 * Math.PI * i / 32;
    return new Vec3(0.12 * Math.cos(angle), 0, 0.12 * Math.sin(angle));
  });
  bodyMaterial.cull = CULLFACE_NONE;
  // Keep the insertion handle clear before the ribbon batch uploads its instance widths.
  const suppressed = new Set<GuidePoint>();
  let insertHandles: { insert: GuidePoint; points: GuidePoint[] }[] = [];
  const syncInsert = app.on('prerender', () => {
    for (const { insert, points } of insertHandles) {
      const lens = editor.camera!;
      const world = new Vec3(...insert.point);
      const distance = world.clone().sub(editor.getPosition()).dot(editor.forward);
      const midpoint = distance >= lens.nearClip && distance <= lens.farClip ? lens.worldToScreen(world) : undefined;
      for (const point of points) {
        const line = dots.get(point);
        if (!line) continue;
        const hide = midpointObscures(point, lens.worldToScreen(new Vec3(...point.point)), insert, midpoint);
        if (hide === suppressed.has(point)) continue;
        if (hide) suppressed.add(point);
        else suppressed.delete(point);
        sizeDot(point, line);
      }
    }
  });
  const ribbons = new WideLineRenderer(app);
  ribbons.depthWrite = false;
  occlusion?.attach(ribbons.material);
  const dots = new Map<GuidePoint, WideLine>();
  let previewRibbons: WideLineRenderer | undefined;
  function previewBatch() {
    if (previewRibbons) return previewRibbons;
    previewRibbons = new WideLineRenderer(app);
    previewRibbons.depthWrite = false;
    const material = previewRibbons.material;
    const shader = material.shaderDesc!;
    material.shaderDesc = { ...shader, uniqueName: 'Camera path preview',
      fragmentGLSL: '#define main drawRibbon\n' + shader.fragmentGLSL +
        '\n#undef main\nvoid main(void) { drawRibbon(); gl_FragColor.a = 0.5; }',
      fragmentWGSL: undefined };
    material.blendType = BLEND_NORMAL;
    occlusion?.attach(material);
    return previewRibbons;
  }
  const asset = new Asset('Shooting camera', 'container', { url: cameraModelUrl });
  const models = new Map<string, Entity>();
  const paths = new Map<Vector3[], { line?: WideLine; width?: number; color?: Color }>();
  const cameraGuides = new Map<string, CameraGuide>();
  const geometryPick = cameraSurfacePicker(function* () {
    // A coincident station keeps its existing hit target even with the body visible.
    for (const [id, model] of models) {
      if (!cameraGuides.get(id)?.mergeStation) yield model;
    }
  });

  let guides: CameraGuide[] = [];
  let hovered: string | undefined;
  let ratio = 1;
  function sizeDot(point: GuidePoint, line: WideLine) {
    const radius = point.station ? (hovered === point.id ? 6 : 5) : (point.selected ? 9 : 8);
    line.setWidths(suppressed.has(point) ? 0 : 2 * radius * ratio);
  }
  function stylePaths(g: CameraGuide) {
    g.paths.forEach((points, index) => {
      const path = paths.get(points);
      if (!path?.line) return;
      const batch = g.previewGroup && g.previewGroup === g.pathGroups[index] ? previewBatch() : ribbons;
      if (batch !== path.line.renderer) {
        path.line.renderer?.remove(path.line);
        batch.add(path.line);
      }
      const active = g.pathActive[index],
        over = hovered === g.pathIds[index];
      const width = (active ? 5 : 4) * ratio;
      const color = active ? pathActive : over ? pathHovered : pathInactive;
      if (width !== path.width) {
        path.line.setWidths(width);
        path.width = width;
      }
      if (color !== path.color) {
        path.line.setColors(color);
        path.color = color;
      }
    });
  }
  // Update the batch before its prerender upload, including after a DPI or viewport change.
  const syncWidth = app.on('update', () => {
    const nextRatio = canvas.width / Math.max(1, canvas.clientWidth);
    if (ratio !== nextRatio) {
      ratio = nextRatio;
      guides.forEach(stylePaths);
      for (const [point, line] of dots) sizeDot(point, line);
      app.renderNextFrame = true;
    }
  });
  function placeBody(body: Entity, view: CameraGuide['view']) {
    body.setPosition(...eye(view));
    body.lookAt(new Vec3(...view.target), new Vec3(...(view.up ?? [0, 1, 0])));
  }
  function updateCameraBody(g: CameraGuide) {
    let body = models.get(g.id);
    if (!body) {
      body = new Entity('Editor camera', app);
      models.set(g.id, body);
      root.addChild(body);
    }
    if (asset.resource && !body.children.length) {
      const visual: Entity = asset.resource.instantiateRenderEntity({ castShadows: false, receiveShadows: false });
      for (const render of visual.findComponents('render') as RenderComponent[]) {
        render.entity.setLocalPosition(0, 0, 0);
        render.layers = [layer.id];
        for (const mesh of render.meshInstances) {
          const base = (mesh.material as StandardMaterial).diffuse.clone().linear();
          mesh.material = bodyMaterial;
          mesh.setParameter('baseColor', [base.r, base.g, base.b]);
        }
      }
      const pivot = new Entity('Lens alignment', app);
      pivot.setLocalEulerAngles(0, 180, 0);
      pivot.setLocalPosition(-0.48, 0.06, 2.06);
      pivot.addChild(visual);
      body.addChild(pivot);
    }
    placeBody(body, g.view);
    const swatch = palette[g.colorSlot];
    for (const render of body.findComponents('render') as RenderComponent[])
      for (const mesh of render.meshInstances) {
        mesh.setParameter('tint', [swatch.color.r, swatch.color.g, swatch.color.b]);
        mesh.setParameter('brightness', g.active || g.id === hovered ? 1.08 : 1);
      }
  }
  function update(next: CameraGuide[]) {
    guides = next;
    insertHandles = next.flatMap(g => {
      const insert = g.points.find(point => point.insert);
      return insert?.clipId ? [{ insert, points: g.points.filter(point => point.clipId === insert.clipId && !point.station && isTrajectoryDot(point)) }] : [];
    });
    for (const point of suppressed) {
      suppressed.delete(point);
      sizeDot(point, dots.get(point)!);
    }
    const markers = new Set(next.flatMap(g => g.points.filter(isTrajectoryDot)));
    for (const [point, line] of dots) {
      if (markers.has(point)) continue;
      ribbons.remove(line);
      dots.delete(point);
    }
    for (const point of markers) {
      if (dots.has(point)) continue;
      // Round caps on a zero-length ribbon form a screen-sized dot at the key depth.
      const line = new WideLine().set([...point.point, ...point.point], point.active || point.selected ? pathActive : pathInactive);
      line.cap = LINECAP_ROUND;
      sizeDot(point, line);
      ribbons.add(line);
      dots.set(point, line);
    }
    cameraGuides.clear();
    const ids = new Set(next.map((g) => g.id));
    for (const [id, model] of models)
      if (!ids.has(id)) {
        model.destroy();
        models.delete(id);
      }
    const retained = new Set(next.flatMap((g) => g.paths));
    for (const [key, path] of paths)
      if (!retained.has(key)) {
        if (path.line) path.line.renderer?.remove(path.line);
        paths.delete(key);
      }
    for (const g of next) {
      if (!g.trajectory) {
        cameraGuides.set(g.id, g);
        updateCameraBody(g);
      }
      g.paths.forEach((points) => {
        let path = paths.get(points);
        if (!path) {
          const positions = points.flat();
          path = {};
          if (positions.length >= 6) {
            path.line = new WideLine().set(positions);
            path.line.cap = LINECAP_ROUND;
            path.line.join = LINEJOIN_ROUND;
          }
          paths.set(points, path);
        }
      });
      stylePaths(g);
    }
    app.renderNextFrame = true;
  }
  asset.once('load', () => update(guides));
  app.assets.add(asset);
  app.assets.load(asset);

  return {
    update,
    updateViews(cameras: GuideCameraView[]) {
      for (const camera of cameras) {
        const guide = cameraGuides.get(camera.id);
        if (!guide) continue;
        guide.view = camera.view;
        guide.aspect = camera.aspect ?? 16 / 9;
        placeBody(models.get(camera.id)!, camera.view);
      }
      app.renderNextFrame = true;
    },
    visible(value: boolean) {
      ribbons.enabled = value;
      if (previewRibbons) previewRibbons.enabled = value;
    },
    pick(ray: Parameters<typeof geometryPick>[0]) {
      return geometryPick(ray);
    },
    hover(id?: string) {
      if (hovered === id) return;
      const old = hovered;
      hovered = id;
      for (const [point, line] of dots) if (point.station && (point.id === old || point.id === id)) sizeDot(point, line);
      for (const g of guides) {
        stylePaths(g);
        if (g.id !== id && g.id !== old) continue;
        for (const render of (models.get(g.id)?.findComponents('render') ?? []) as RenderComponent[])
          for (const mesh of render.meshInstances) mesh.setParameter('brightness', g.active || g.id === id ? 1.08 : 1);
      }
    },
    frame(g: CameraGuide, moving?: Entity, placementPoint?: Vector3) {
      const model = models.get(g.id);
      if (!model) return;
      if (placementPoint) model.setPosition(...placementPoint);
      if (moving) {
        model.setPosition(moving.getPosition());
        // A translation-only handle leaves the rotation to the sampled camera pose.
        if (g.transform?.mode !== 'move') model.setRotation(moving.getRotation());
      }
      const rect = fitCameraModel(model, editor);
      model.enabled = !!rect;
      const labelRect = g.mergeStation ? undefined : rect;
      if (!g.showFrustum) return labelRect;
      const origin = model.getPosition();
      const h = 0.5 * Math.tan(((g.view.fov ?? 45) * Math.PI) / 360);
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ].map(([x, y]) =>
        model
          .getRotation()
          .transformVector(new Vec3(x * h * g.aspect, y * h, -0.5))
          .add(origin)
      );
      app.drawLines(
        corners.flatMap((p, i) => [origin, p, p, corners[(i + 1) % 4]]),
        palette[g.colorSlot].frustum, false
      );
      if (!g.stationLabel && (g.whole || hovered === g.id || moving)) {
        const foot = new Vec3(origin.x, 0, origin.z);
        const ring = groundRing.map(p => p.clone().add(foot));
        app.drawLines(ring.flatMap((p, i) => [p, ring[(i + 1) % ring.length]]),
          palette[g.colorSlot].frustum, false);
      }
      return labelRect;
    },
    modelId(entity: Entity) {
      for (const [id, model] of models) if (entity === model) return id;
    },
    destroy() {
      syncWidth.off();
      syncInsert.off();
      asset.off();
      root.destroy();
      app.assets.remove(asset);
      asset.unload();
      editor.camera!.layers = editor.camera!.layers.filter((id) => id !== layer.id);
      app.scene.layers.remove(layer);
      bodyMaterial.destroy();
      previewRibbons?.destroy();
      ribbons.destroy();
    }
  };
}
