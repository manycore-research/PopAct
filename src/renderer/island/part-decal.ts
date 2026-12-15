import {
  ADDRESS_CLAMP_TO_EDGE, BLEND_NORMAL, Entity, Mesh, MeshInstance, PIXELFORMAT_SRGBA8,
  StandardMaterial, Texture, type AppBase
} from 'playcanvas';
import { decalMesh } from '../../shared/decal-mesh';
import type { ModelPart } from '../../shared/modeling';
import { StaticModelGeometry } from '../../shared/static-model-geometry';

export function renderPartDecal(app: AppBase, part: ModelPart, parent: Entity, loaded: (failed: boolean) => void) {
  if (!part.decal) return;
  const surface = new StaticModelGeometry();
  surface.append({ ...part, offset: undefined, rotation: undefined });
  const frontZ = part.geometry.kind === 'primitive' ? part.geometry.size[2] / 2 : 0;
  const data = decalMesh(surface, frontZ, part.decal);
  if (!data.positions.length) return;

  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(data.positions);
  mesh.setNormals(data.normals);
  mesh.setUvs(0, data.uvs);
  mesh.update();
  const material = new StandardMaterial();
  material.diffuse.set(1, 1, 1);
  material.gloss = 1 - (part.material?.roughness ?? .81);
  material.useMetalness = true;
  material.metalness = 0;
  material.opacityMapChannel = 'a';
  material.blendType = BLEND_NORMAL;
  material.depthBias = -.1;
  material.slopeDepthBias = -.1;
  material.depthWrite = false;
  material.opacityFadesSpecular = true;
  const texture = new Texture(app.graphicsDevice, {
    format: PIXELFORMAT_SRGBA8, addressU: ADDRESS_CLAMP_TO_EDGE, addressV: ADDRESS_CLAMP_TO_EDGE
  });
  const entity = new Entity('Decal', app);
  const image = new Image();
  let ready = false;
  let active = true;
  image.src = 'data:image/png;base64,' + part.decal.png;
  void image.decode().then(() => {
    if (!active) return;
    texture.setSource(image);
    material.diffuseMap = texture;
    material.opacityMap = texture;
    material.update();
    const instance = new MeshInstance(mesh, material);
    instance.castShadow = false;
    instance.pick = false;
    entity.addComponent('render', { meshInstances: [instance], castShadows: false });
    parent.addChild(entity);
    ready = true;
    loaded(false);
  }).catch(() => {
    if (active) loaded(true);
  });
  return {
    get ready() { return ready; },
    destroy() {
      active = false;
      entity.destroy();
      mesh.destroy();
      material.destroy();
      texture.destroy();
    }
  };
}
