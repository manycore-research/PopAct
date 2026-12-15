import { Entity, StandardMaterial, type AppBase } from 'playcanvas';
import type { Softbox } from '../../shared/softbox-motion';

// Editor-scale housing. The emitting rectangle uses the full authored dimensions.
export function softboxBody(app: AppBase, box: Softbox) {
  const body = new Entity(box.name, app);
  const casing = new StandardMaterial();
  casing.diffuse.fromString('#444954');
  casing.update();
  const diffuser = new StandardMaterial();
  diffuser.diffuse.fromString(box.color);
  diffuser.emissive.fromString(box.color);
  diffuser.emissiveIntensity = 0.55;
  diffuser.update();
  const [width, height] = box.size;
  const scale = Math.min(1, 0.32 / Math.max(width, height));
  const w = width * scale, h = height * scale;
  const depth = Math.min(w, h) * 0.44;
  function part(name: string, x: number, y: number, z: number, material: StandardMaterial, offsetY: number, offsetX = 0, type: 'box' | 'cylinder' | 'sphere' | 'cone' = 'box') {
    const mesh = new Entity(name, app);
    mesh.addComponent('render', { type, material, castShadows: false, receiveShadows: false });
    mesh.setLocalPosition(offsetX, offsetY, 0);

    mesh.setLocalScale(x, y, z);
    body.addChild(mesh);
    return mesh;
  }
  body.once('destroy', () => { diffuser.destroy(); casing.destroy(); });
  switch (box.type) {
    case 'disk':
      part('Disk', 0.25, 0.02, 0.25, diffuser, 0, 0, 'cylinder');
      return body;
    case 'mesh':
    case 'point':
      part('Bulb', 0.16, 0.16, 0.16, diffuser, 0, 0, 'sphere');
      part('Socket', 0.09, 0.09, 0.09, casing, 0.095, 0, 'cylinder');
      return body;
    case 'sun':
      part('Sun disk', 0.22, 0.04, 0.22, diffuser, 0, 0, 'cylinder');
      for (const x of [-0.07, 0, 0.07]) part('Parallel ray', 0.012, 0.12, 0.012, diffuser, -0.08, x, 'cylinder');
      return body;
    case 'ies':
    case 'spot':
      part('Reflector', 0.19, 0.20, 0.19, casing, 0.06, 0, 'cone');
      part('Lens', 0.18, 0.015, 0.18, diffuser, -0.045, 0, 'cylinder');
      return body;
  }
  part('Housing', w, depth, h, casing, depth / 2);
  part('Diffuser', w * 0.93, depth * 0.08, h * 0.96, diffuser, 0);
  part('Rear housing', w * 0.65, depth * 0.7, h * 0.6, casing, depth * 1.3);
  for (const side of [-1, 1]) {
    part('Yoke arm', depth * 0.16, depth * 1.6, depth * 0.35, casing, depth * 1.22, side * (w / 2 + depth * 0.13));
    part('Tilt knob', depth * 0.60, depth * 0.32, depth * 0.60, casing, depth * 0.55, side * (w / 2 + depth * 0.26), 'cylinder').setLocalEulerAngles(0, 0, 90);
  }
  part('Yoke crossbar', w + depth * 0.42, depth * 0.16, depth * 0.35, casing, depth * 2);
  part('Mount', w * 0.24, depth * 0.8, h * 0.22, casing, depth * 2.35);
  return body;
}
