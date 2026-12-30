import { AppBase, BLEND_MULTIPLICATIVE, BoundingBox, Color, Entity, StandardMaterial, Vec3 } from 'playcanvas';
import type { StudioProject } from '../../shared/project';

export function createBoxScene(app: AppBase, project: StudioProject) {
  const root = new Entity('Box scene', app);
  app.root.addChild(root);
  const boxes = new Map<string | number, { entity: Entity; material: StandardMaterial }>();
  const center = new Vec3();
  let radius = 1;
  const grid: Vec3[] = [];
  const gridColor = new Color().fromString('#c4cacb');
  const drawGrid = app.on('prerender', () => app.drawLines(grid, gridColor));

  function light(name: string, color: string, intensity: number, position: Vec3) {
    const entity = new Entity(name, app);
    entity.addComponent('light', { type: 'directional', color: new Color().fromString(color), intensity });
    root.addChild(entity);
    entity.setPosition(position);
    entity.lookAt(Vec3.ZERO);
    entity.rotateLocal(90, 0, 0);
    return entity;
  }
  const key = light('Key', '#ffe2bb', 1.6, new Vec3(-3, 5, 4));
  const rim = light('Rim', '#c3dfff', 0.9, new Vec3(5, 3, -4));
  const fill = light('Daylight', '#fff4df', 1.3, new Vec3(3, 6, 4));
  key.light!.castShadows = true;
  key.light!.normalOffsetBias = 0.003;
  app.scene.ambientLight = new Color(0.55, 0.55, 0.55);
  const floor = new Entity('Shadow receiver', app);
  const shadow = new StandardMaterial();
  shadow.shadowCatcher = true;
  shadow.blendType = BLEND_MULTIPLICATIVE;
  shadow.depthWrite = false;
  shadow.update();
  floor.addComponent('render', { type: 'plane', material: shadow, castShadows: false });
  root.addChild(floor);

  function setLighting(enabled: boolean) {
    key.enabled = rim.enabled = floor.enabled = enabled;
    fill.enabled = !enabled;
    app.renderNextFrame = true;
  }

  function sync(scene: StudioProject) {
    const present = new Set(scene.boxes.map((box, index) => box.objectId ?? index));
    for (const [id, box] of boxes) {
      if (present.has(id)) continue;
      box.entity.destroy();
      box.material.destroy();
      boxes.delete(id);
    }
    let bounds: BoundingBox | undefined;
    for (const [i, box] of scene.boxes.entries()) {
      const id = box.objectId ?? i;
      let entry = boxes.get(id);
      if (!entry) {
        const entity = new Entity(box.name, app);
        const material = new StandardMaterial();
        material.gloss = 0.3;
        entity.addComponent('render', { type: 'box', material });
        root.addChild(entity);
        entry = { entity, material };
        boxes.set(id, entry);
      }
      entry.entity.name = box.name;
      entry.entity.setPosition(...box.position);
      entry.entity.setLocalScale(...box.size);
      entry.entity.setLocalEulerAngles(...(box.rotation ?? [0, 0, 0] as const));
      entry.material.diffuse.fromString(box.color);
      entry.material.update();
      const aabb = entry.entity.render!.meshInstances[0].aabb;
      if (bounds) bounds.add(aabb);
      else bounds = aabb.clone();
    }
    center.copy(bounds?.center ?? Vec3.ZERO);
    radius = Math.max(1, bounds?.halfExtents.length() ?? 0);
    const y = bounds?.getMin().y ?? 0;
    floor.setPosition(center.x, y - radius * 0.004, center.z);
    floor.setLocalScale(radius * 12, 1, radius * 12);
    key.light!.shadowDistance = radius * 24;
    const extent = radius * 8;
    grid.length = 0;
    for (let i = 0; i <= 48; i++) {
      const offset = extent * (i / 24 - 1);
      grid.push(new Vec3(center.x + offset, y, center.z - extent), new Vec3(center.x + offset, y, center.z + extent),
        new Vec3(center.x - extent, y, center.z + offset), new Vec3(center.x + extent, y, center.z + offset));
    }
    app.renderNextFrame = true;
  }

  sync(project);
  setLighting(project.projectId === 'product-demo');
  return { subjects: () => Array.from(boxes.values(), box => box.entity), entity:(id:string)=>boxes.get(id)?.entity, center, get radius() { return radius; }, sync, setLighting, destroy() {
    drawGrid.off();
    root.destroy();
    shadow.destroy();
    for (const { material } of boxes.values()) material.destroy();
  } };
}
