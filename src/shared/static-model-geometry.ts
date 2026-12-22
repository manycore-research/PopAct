import { BoxGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/box-geometry.js';
import { CylinderGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/cylinder-geometry.js';
import { SphereGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/sphere-geometry.js';
import { Quat } from 'playcanvas/build/playcanvas/src/core/math/quat.js';
import { Vec3 } from 'playcanvas/build/playcanvas/src/core/math/vec3.js';
import { partSurface } from './model-geometry';
import type { ModelPart } from './modeling';

const solids = {
  box: new BoxGeometry(),
  cylinder: new CylinderGeometry({ radius: .5, height: 1 }),
  sphere: new SphereGeometry({ radius: .5 })
};

// Coordinates are relative to the selectable model root. Only rigid, unattached
// parts enter this batch; animated models keep their original transform hierarchy.
export class StaticModelGeometry {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  readonly uvs: number[] = [];

  append(part: ModelPart) {
    const g = part.geometry;
    const worn = !!part.material?.wear;
    const surface = g.kind === 'primitive' ? solids[g.form] : partSurface(g, part.color, worn);
    const positions = surface.positions!, normals = surface.normals!;
    const offset = part.offset ?? [0, 0, 0];
    const rotation = part.rotation && new Quat().setFromEulerAngles(...part.rotation);
    const scale = g.kind === 'primitive' ? g.size : undefined;
    const rgb = parseInt(part.color.slice(1), 16);
    const base = this.positions.length / 3;
    const p = new Vec3(), n = new Vec3();
    for (let i = 0; i < positions.length; i += 3) {
      p.set(positions[i], positions[i + 1], positions[i + 2]);
      n.set(normals[i], normals[i + 1], normals[i + 2]);
      if (scale) {
        p.set(p.x * scale[0], p.y * scale[1], p.z * scale[2]);
        n.set(n.x / scale[0], n.y / scale[1], n.z / scale[2]).normalize();
      }
      if (rotation) {
        rotation.transformVector(p, p);
        rotation.transformVector(n, n);
      }
      this.positions.push(p.x + offset[0], p.y + offset[1], p.z + offset[2]);
      this.normals.push(n.x, n.y, n.z);
      if (!surface.colors) this.colors.push(rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255);
    }
    if (surface.colors) for (let i = 0; i < surface.colors.length; i++) this.colors.push(surface.colors[i]);
    if (worn && surface.uvs) for (let i = 0; i < surface.uvs.length; i++) this.uvs.push(surface.uvs[i]);
    const count = surface.indices?.length ?? positions.length / 3;
    for (let i = 0; i < count; i++) this.indices.push(base + (surface.indices?.[i] ?? i));
  }
}
