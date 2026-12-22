import {
  AppBase, CameraFrame, CircleGeometry, CLOUDTYPE_NONE, CLOUDTYPE_VOLUMETRIC, Color, DynamicSkyEffect, Entity,
  Layer, LAYERID_SKYBOX, LAYERID_WORLD, Mesh, MeshInstance, PIXELFORMAT_RGBA8, StandardMaterial, Texture, TONEMAP_NEUTRAL
} from 'playcanvas';
import { studioAmbient, studioBackgroundSrgb, studioWindow } from '../../shared/studio-light';
import { ViewportBloom } from './viewport-bloom';
import { bakeStudioReflections } from './studio-reflections';
import type { ModelScene } from '../../shared/modeling';
import { Water } from 'playcanvas/scripts/esm/water.mjs';

const environmentFrameSeconds = 1 / 30;

// Periodic wave slopes form a seamless normal map for the water script's two scrolling layers.
function rippleNormals(app: AppBase) {
  const size = 128;
  const texture = new Texture(app.graphicsDevice, { width: size, height: size, format: PIXELFORMAT_RGBA8 });
  const data = texture.lock() as Uint8Array;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * 2 * Math.PI / size, v = y * 2 * Math.PI / size;
      const a = 0.46 * Math.cos(3 * u + 5 * v) + 0.2 * Math.cos(7 * u - 2 * v);
      const b = 0.34 * Math.cos(2 * u - 4 * v) + 0.28 * Math.cos(u + 8 * v);
      const length = Math.hypot(a, b, 1);
      data.set([(1 + a / length) * 127.5, (1 + b / length) * 127.5, (1 + 1 / length) * 127.5, 255], 4 * (y * size + x));
    }
  }
  texture.unlock();
  return texture;
}

export function outdoorEnvironment(app: AppBase, camera: Entity) {
  const sun = new Entity('Sun');
  sun.addComponent('light', { type: 'directional', castShadows: true, shadowResolution: 2048,
    shadowDistance: 45, normalOffsetBias: 0.025, shadowBias: 0.15 });
  app.root.addChild(sun);
  const waterLayer = new Layer({ name: 'Water' });
  const world = app.scene.layers.getLayerById(LAYERID_WORLD)!;
  app.scene.layers.insert(waterLayer, app.scene.layers.getTransparentIndex(world) + 1);
  camera.camera!.layers = [...camera.camera!.layers, waterLayer.id];

  const frame = new CameraFrame(app, camera.camera!);
  // Multisample thin geometry in the scene pass, before post-processing.
  frame.rendering.samples = Math.min(4, app.graphicsDevice.maxSamples);
  frame.rendering.toneMapping = TONEMAP_NEUTRAL;
  const bloom = new ViewportBloom(app.graphicsDevice);
  frame.removeEffect(frame.bloom);
  frame.bloom = bloom;
  frame.insertEffectBefore(bloom, frame.colorEnhance);
  bloom.intensity = 0.018;
  bloom.threshold = 5;
  const sky = new DynamicSkyEffect(app.graphicsDevice);
  sky.light = sun.light!;
  sky.cloudResolution = 0.5;
  sky.cloudHeight = 1800;
  sky.cloudSize = 9000;
  frame.addEffect(sky);

  const water = new Entity('Lagoon');
  const mesh = Mesh.fromGeometry(app.graphicsDevice, new CircleGeometry({ radius: 800, rings: 90, sectors: 128, ringExponent: 2.6 }));
  const surface = new StandardMaterial();
  water.addComponent('render', { meshInstances: [new MeshInstance(mesh, surface)], layers: [waterLayer.id], castShadows: false });
  water.setPosition(0, -0.62, 0);
  app.root.addChild(water);
  const normals = rippleNormals(app);
  water.addComponent('script');
  const waterEffect = water.script!.create(Water, { properties: {
    cameraEntity: camera, lightEntity: sun, normalMap: normals, waves: true, reflectionSource: 'sky',
    shallowColor: new Color(0.33, 0.84, 0.77), deepColor: new Color(0.04, 0.24, 0.29)
  } })!;

  // Wave sampling uses world coordinates, so moving the tessellated patch
  // under the rendering camera keeps distant and off-origin shots on the sea.
  const placeOcean = app.on('prerender', () => {
    if (!water.enabled) return;
    const eye = camera.getPosition(), lens = camera.camera!;
    const extent = lens.farClip * (2 + Math.max(1, lens.aspectRatio) * Math.tan(lens.fov * Math.PI / 360));
    water.setPosition(eye.x, water.getPosition().y, eye.z);
    water.setLocalScale(extent / 800, 1, extent / 800);
  });
  let elapsed = 0;
  // Explicit redraws from editing and playback can run between ambient animation frames.
  const animate = app.on('update', (dt: number) => {
    if (!water.enabled && (!sky.enabled || sky.cloudType === CLOUDTYPE_NONE)) return;
    elapsed += dt;
    if (elapsed >= environmentFrameSeconds) {
      elapsed %= environmentFrameSeconds;
      app.renderNextFrame = true;
    }
  });
  return {
    frame,
    withoutExterior<T>(render: () => T): T {
      const skyMeshes = app.scene.layers.getLayerById(LAYERID_SKYBOX)?.meshInstances.filter(mesh => mesh.visible) ?? [];
      const waterVisible = water.render!.enabled;
      try {
        for (const mesh of skyMeshes) mesh.visible = false;
        water.render!.enabled = false;
        return render();
      } finally {
        for (const mesh of skyMeshes) mesh.visible = true;
        water.render!.enabled = waterVisible;
      }
    },
    apply(settings: Pick<ModelScene, 'hour' | 'cloudCoverage' | 'waterLevel' | 'hazeDensity' | 'ground' | 'underwater'>) {
      const { hour, cloudCoverage, waterLevel, hazeDensity } = settings;
      sky.enabled = !settings.underwater;
      sky.haze = sky.enabled && !!hazeDensity;
      sky.hazeDensity = hazeDensity ?? 0;
      sky.hazeBaseHeight = waterLevel ?? settings.ground?.level ?? 0;
      water.enabled = sky.enabled && waterLevel != null;
      // Water listens directly to app updates, even while its entity is hidden.
      // Only a visible surface samples the refraction camera and the scene depth map.
      waterEffect.refraction = water.enabled;
      waterEffect.depthEffects = water.enabled;
      frame.rendering.sceneDepthMap = water.enabled;
      if (waterLevel != null) water.setPosition(0, waterLevel, 0);
      sky.elevation = 60 * Math.sin((hour - 6) * Math.PI / 12);
      sky.azimuth = hour * 15 + 140;
      sky.cloudCoverage = cloudCoverage;
      sky.cloudType = cloudCoverage > 0 ? CLOUDTYPE_VOLUMETRIC : CLOUDTYPE_NONE;
      sky.lightingInterpolation = water.enabled || cloudCoverage > 0;
    },
    destroy() {
      placeOcean.off();
      animate.off();
      water.destroy();
      normals.destroy();
      surface.destroy();
      frame.destroy();
      bloom.destroy();
      sky.destroy();
    }
  };
}

export function studioEnvironment(app: AppBase, camera: Entity) {
  const original = app.scene.ambientLight.clone();
  const skyLayerIndex = camera.camera!.layers.indexOf(LAYERID_SKYBOX);
  let atlas: Texture | undefined;
  let signature: string | undefined;
  app.scene.ambientLight = new Color(...studioAmbient);
  camera.camera!.clearColor = new Color(...studioBackgroundSrgb);
  const light = new Entity('Window light',app);
  light.addComponent('light',{type:'directional',color:new Color(...studioWindow.color),intensity:studioWindow.intensity,
    // A grazing surface needs enough normal offset to avoid shadow-map self-shadowing.
    castShadows:true,shadowResolution:2048,normalOffsetBias:0.015});
  light.setPosition(...studioWindow.position);
  light.lookAt(0,0,0);
  // PlayCanvas directional lights emit along local -Y, while lookAt aims -Z.
  light.rotateLocal(90, 0, 0);
  app.root.addChild(light);
  return {
    apply(settings: ModelScene['reflectionEnvironment'], useSceneKey: boolean) {
      light.enabled = !useSceneKey;
      const next = settings ? JSON.stringify(settings) : undefined;
      if (signature === next) return;
      const previous = atlas;
      atlas = settings ? bakeStudioReflections(app.graphicsDevice, settings) : undefined;
      app.scene.envAtlas = atlas ?? null;
      app.scene.updateShaders = true;
      // Reflection radiance lights materials while the camera keeps its environment background.
      if (skyLayerIndex >= 0) {
        const layers = camera.camera!.layers.filter(id => id !== LAYERID_SKYBOX);
        if (!atlas) layers.splice(skyLayerIndex, 0, LAYERID_SKYBOX);
        camera.camera!.layers = layers;
      }
      signature = next;
      previous?.destroy();
    },
    setOrbitDistance(distance: number) {
      // Include receivers behind the orbit target while keeping close-ups sharp.
      light.light!.shadowDistance = Math.max(10, 2 * distance);
    },
    destroy() {
      light.destroy();
      if (atlas) {
        app.scene.envAtlas = null;
        atlas.destroy();
      }
      app.scene.ambientLight = original;
    }
  };
}
