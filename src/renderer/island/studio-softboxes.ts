import { sampledLight } from '../../shared/light-animation';
import type { TargetLookup } from '../../shared/camera-targets';
import { AppBase, Color, Entity, LIGHTFALLOFF_INVERSESQUARED, LIGHTFALLOFF_LINEAR, ShaderChunks, LIGHTSHAPE_DISK, LIGHTSHAPE_PUNCTUAL, LIGHTSHAPE_RECT, LIGHTSHAPE_SPHERE,
  SHADOW_PCF3_32F, SHADOW_PCSS_32F, type GraphNode } from 'playcanvas';
import { softboxAimAngles, softboxPosition, softboxTarget, type Softbox } from '../../shared/softbox-motion';
import type { ModelScene } from '../../shared/modeling';
import type { Vector3 } from '../../shared/project';
import { refreshSubjectGeometry } from '../viewport-controls/subject-bounds';
import { lightSource } from '../../shared/studio-light';
import { softboxBody } from './softbox-body';
import tables from './ltc/area-light-luts.json';

function pose(panel: Entity, box: Softbox, position: Vector3, target: Vector3) {
  const [pitch, yaw, roll] = softboxAimAngles(box, position, target);
  panel.setPosition(...position);
  panel.setEulerAngles(pitch, yaw, 0);
  panel.rotateLocal(0, 0, roll);
  if (box.rotation) panel.rotateLocal(...box.rotation);
  panel.rotateLocal(90, 0, 0);
}

function configureEmitter(emitter: Entity, box: Softbox) {
  const light = emitter.light!;
  const source = lightSource(box);
  const importedSun = source.type === 'sun' && box.objectId === 'imported-water-key';
  const importedBeam = source.type === 'spot' && box.objectId?.startsWith('imported-water-beam-');
  light.type = source.type === 'sun' ? 'directional' : (source.type === 'spot' || source.type === 'ies') ? 'spot' : 'omni';
  light.castShadows = box.castShadows ?? (!importedBeam && source.type !== 'area' && source.type !== 'disk');
  // Match the outdoor sun's offsets to keep imported meshes from shadowing themselves.
  light.shadowBias = importedSun ? 0.15 : 0.05;
  light.normalOffsetBias = importedSun ? 0.025 : 0;
  light.shadowResolution = importedSun ? 2048 : 1024;
  light.numCascades = importedSun ? 2 : 1;
  light.shadowDistance = importedSun ? box.range : 40;
  let shape: number = LIGHTSHAPE_PUNCTUAL;
  let scale: Vector3 = [1, 1, 1];
  light.shadowType = source.type === 'sun' && source.angle > 0 ? SHADOW_PCSS_32F : SHADOW_PCF3_32F;
  switch (source.type) {
    case 'disk':
      shape = LIGHTSHAPE_DISK;
      scale = [2 * source.radius, 1, 2 * source.radius];
      break;
    case 'ies':
      light.outerConeAngle = 45;
      light.innerConeAngle = 30;
      break;
    case 'area':
      shape = LIGHTSHAPE_RECT;
      scale = [source.width, 1, source.height];
      break;
    case 'point':
      if (source.radius > 0) {
        shape = LIGHTSHAPE_SPHERE;
        const diameter = 2 * source.radius;
        scale = [diameter, diameter, diameter];
      }
      break;
    case 'spot':
      light.outerConeAngle = source.angle / 2;
      light.innerConeAngle = light.outerConeAngle * (1 - source.blend);
      break;
    case 'sun':
      // PCSS uses penumbra radius per unit of distance from the blocker.
      light.penumbraSize = Math.tan(source.angle * Math.PI / 360);
      break;
  }
  // The rig reserves the linear slot for ideal point emitters. All other local
  // lights keep their built-in LTC or spot attenuation.
  light.falloffMode = source.type === 'point' && source.radius === 0 ? LIGHTFALLOFF_LINEAR : LIGHTFALLOFF_INVERSESQUARED;
  light.shape = shape;
  emitter.setLocalScale(...scale);
  light.color = new Color().fromString(box.color);
  light.intensity = box.intensity * 2 ** (box.exposure ?? 0);
  light.range = box.range;
  light.volumetricScattering = light.type === 'spot' ? box.volumetricScattering ?? 0 : 0;
}

export function studioSoftboxes(app: AppBase, targets: TargetLookup) {
  const root = new Entity('Studio softboxes', app);
  app.root.addChild(root);
  // Retain the viewport's far-field intensity (16) and its authored range window.
  // The 5 mm lower bound matches the finite emitter used for numerical stability in KE.
  const chunks = ShaderChunks.get(app.graphicsDevice);
  const previousFalloff = chunks.get('falloffLinearPS');
  const falloffBias = app.graphicsDevice.scope.resolve('studioPointLightFalloffBias');
  falloffBias.setValue(0);
  chunks.set('falloffLinearPS', `
    uniform float studioPointLightFalloffBias;
    float getFalloffLinear(float range, vec3 lightDir) {
      float distanceSquared = dot(lightDir, lightDir);
      float ratio = distanceSquared / (range * range);
      if (studioPointLightFalloffBias > 0.0) {
        float window = clamp(1.0 - ratio, 0.0, 1.0);
        return window * window / (distanceSquared + studioPointLightFalloffBias);
      }
      float window = clamp(1.0 - ratio * ratio, 0.0, 1.0);
      return 16.0 * window * window / max(distanceSquared, 0.005 * 0.005);
    }`);
  const fixtures = new Map<string, { panel: Entity; emitter: Entity; body: Entity; box: Softbox }>();
  const ids = new WeakMap<GraphNode, string>();
  let previous: ModelScene['softboxes'];
  let time = 0, visible = true, initialized = false;
  const lighting = app.scene.lighting;
  const originalEnabled = lighting.areaLightsEnabled;
  function updatePose(panel: Entity, box: Softbox, position?: Vector3) {
    if (box.type === 'mesh' && box.meshBinding) position = targets(box.meshBinding.objectId, time) ?? box.position;
    pose(panel, box, position ?? softboxPosition(box, time, targets), softboxTarget(box, time, targets));
  }
  return {
    ids,
    panel(id: string) { return fixtures.get(id)?.panel; },
    *panels() {
      if (visible) for (const { panel } of fixtures.values()) yield panel;
    },
    updatePose(id: string, position?: Vector3) {
      const fixture = fixtures.get(id);
      if (fixture) updatePose(fixture.panel, fixture.box, position);
    },
    modelsVisible(show: boolean) {
      visible = show;
      for (const { body } of fixtures.values()) body.enabled = show;
    },
    withoutModels<T>(render: () => T) {
      if (!visible) return render();
      for (const { body } of fixtures.values()) body.enabled = false;
      try { return render(); }
      finally { for (const { body } of fixtures.values()) body.enabled = true; }
    },
    setTime(timeMs: number, dragging?: string) {
      time = timeMs;
      for (const [id, { box, panel, emitter }] of fixtures) {
        if (id === dragging) continue;
        const sampled = sampledLight(box, time);
        if (box.animation) configureEmitter(emitter, sampled);
        if (box.animation || box.positionKeys?.length || box.follow || box.lookAt || box.type === 'mesh') updatePose(panel, sampled);
      }
    },
    sync(boxes: ModelScene['softboxes'], falloff?: ModelScene['pointLightFalloff']) {
      falloffBias.setValue(falloff?.distanceSquaredBias ?? 0);
      if (boxes === previous) return;
      previous = boxes;
      const current = new Set(boxes?.map(box => box.objectId));
      for (const [id, fixture] of fixtures) {
        if (current.has(id)) continue;
        fixture.panel.destroy();
        fixtures.delete(id);
      }
      const needsLtc = boxes?.some(box => !box.type || box.type === 'area' || box.type === 'disk' || (box.type === 'point' && !!box.radius));
      lighting.areaLightsEnabled = originalEnabled || !!needsLtc;
      if (needsLtc && !initialized) {
        app.setAreaLightLuts(tables.LTC_MAT_1, tables.LTC_MAT_2);
        initialized = true;
      }
      for (const box of boxes ?? []) {
        const id = box.objectId!;
        let fixture = fixtures.get(id);
        if (!fixture) {
          const panel = new Entity(box.name, app);
          root.addChild(panel);
          ids.set(panel, id);
          const emitter = new Entity('Emitter', app);
          panel.addChild(emitter);
          emitter.addComponent('light', { type: 'omni', falloffMode: LIGHTFALLOFF_INVERSESQUARED });
          const body = softboxBody(app, box);
          panel.addChild(body);
          fixture = { panel, emitter, body, box };
          fixtures.set(id, fixture);
        }
        const old = fixture.box;
        if (box.type !== old.type || box.color !== old.color || box.size.some((v, i) => v !== old.size[i])) {
          fixture.body.destroy();
          fixture.body = softboxBody(app, box);
          fixture.panel.addChild(fixture.body);
          refreshSubjectGeometry(fixture.panel);
        }
        fixture.box = box;
        fixture.panel.name = box.name;
        fixture.body.enabled = visible;
        const sampled = sampledLight(box, time);
        configureEmitter(fixture.emitter, sampled);
        updatePose(fixture.panel, sampled);
      }
    },
    destroy() {
      root.destroy();
      fixtures.clear();
      if (previousFalloff === undefined) chunks.delete('falloffLinearPS');
      else chunks.set('falloffLinearPS', previousFalloff);
      lighting.areaLightsEnabled = originalEnabled;
    }
  };
}
