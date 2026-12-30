import {
  BLEND_NORMAL, CULLFACE_NONE, Entity, Mesh, MeshInstance, SEMANTIC_POSITION,
  ShaderMaterial, type AppBase
} from 'playcanvas';
import { particleInstances } from '../export/particle-capture';

export function particleQuads(app: AppBase, parent: Entity, name: string, count: number, vertexGLSL: string, fragmentGLSL: string) {
  const emitter = new Entity(name, app);
  const material = new ShaderMaterial({
    uniqueName: name, attributes: { cornerAndSlot: SEMANTIC_POSITION },
    vertexGLSL, fragmentGLSL
  });
  material.blendType = BLEND_NORMAL;
  material.depthWrite = false;
  material.cull = CULLFACE_NONE;
  const positions: number[] = [], indices: number[] = [];
  for (let slot = 0; slot < count; slot++) {
    positions.push(-1,-1,slot, 1,-1,slot, 1,1,slot, -1,1,slot);
    const base = slot * 4;
    indices.push(base,base+1,base+2,base,base+2,base+3);
  }
  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(positions);
  mesh.setIndices(indices);
  mesh.update();
  const instance = new MeshInstance(mesh, material, emitter);
  // Animated positions are generated in the shader; the slot index is not a spatial coordinate.
  instance.cull = false;
  instance.pick = false;
  particleInstances.add(instance);
  emitter.addComponent('render', { meshInstances: [instance], castShadows: false, receiveShadows: false });
  parent.addChild(emitter);
  return { emitter, material, mesh,
    setTime(timeMs: number) { material.setParameter('seconds', timeMs / 1000); },
    destroy() { emitter.destroy(); material.destroy(); }
  };
}
