import { chairFinishes, chairSlats } from '../../shared/beach-chair';
import { Entity, StandardMaterial } from 'playcanvas';

// The origin is between the feet. The seat faces -Z so its transform describes
// the whole asset, including the sloping fabric and both folding frames.
export function chairModel() {
  function material(color: string, gloss: number) {
    const surface = new StandardMaterial();
    surface.diffuse.fromString(color);
    surface.gloss = gloss;
    surface.update();
    return surface;
  }
  const materials = Object.fromEntries(Object.entries(chairFinishes)
    .map(([key, finish]) => [key, material(finish.color, finish.gloss)]));

  function create() {
    const chair = new Entity('Beach chair');
    for (const { finish, position, size, tilt } of chairSlats()) {
      const slat = new Entity(finish);
      slat.addComponent('render', { type: 'box', material: materials[finish] });
      slat.setLocalPosition(...position);
      slat.setLocalScale(...size);
      slat.setLocalEulerAngles(tilt, 0, 0);
      chair.addChild(slat);
    }
    return chair;
  }
  return { create, destroy() { Object.values(materials).forEach(surface => surface.destroy()); } };
}
