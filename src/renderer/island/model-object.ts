import { AppBase, BLEND_NORMAL, CULLFACE_NONE, Entity, type GraphNode, Mesh, MeshInstance, StandardMaterial, Texture, PIXELFORMAT_SRGBA8, PIXELFORMAT_RGBA8, ADDRESS_CLAMP_TO_EDGE } from 'playcanvas';
import type { ModelPart } from '../../shared/modeling';
import { StaticModelGeometry } from '../../shared/static-model-geometry';
import { cullBatchRanges } from './batch-visibility';
import { renderPartDecal } from './part-decal';
import { paintMaps } from './weathering';
import { partSurface, partTip } from '../../shared/model-geometry';

// Picking and label interaction share the same registered object roots.
export function modelObjectId(node: GraphNode | null, roots: WeakMap<GraphNode, string>) {
  while (node) {
    const id = roots.get(node);
    if (id !== undefined) return id;
    node = node.parent;
  }
}

function surfaceMesh(app: AppBase, data: ReturnType<typeof partSurface> | StaticModelGeometry) {
  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(data.positions);
  mesh.setNormals(data.normals);
  mesh.setColors32(data.colors);
  if (data.uvs?.length) mesh.setUvs(0, data.uvs);
  if (data.indices) mesh.setIndices(data.indices);
  mesh.update();
  return mesh;
}

// Anchors are separate from the render mesh so scaling a primitive does not
// stretch its descendants. Roots stay alive across shape edits and gizmo drags.
export function buildParts(app: AppBase, parts: ModelPart[], articulated: boolean, decalLoaded: (failed: boolean) => void) {
  const batchStatic = !articulated && !parts.some(part => part.attachTo || part.decal ||
    (part.material?.opacity ?? 1) < 1 || part.material?.anisotropy?.strength);
  const batches = new Map<StandardMaterial, { mesh: StaticModelGeometry; ranges: { end: number; key: string }[] }>();
  const batchedMaterials = new Map<string, StandardMaterial>();
  const batchParts = new WeakMap<MeshInstance, { end: number; key: string }[]>();
  const surfaces = new Map<string, Entity>();
  const surfaceKeys = new WeakMap<GraphNode, string>();
  const root = new Entity('Geometry',app);
  const partsByKey=new Map<string,Entity>();
  const anchors = new Map<string, Entity>();
  const materials = new Map<string, StandardMaterial>();
  const finishes = new Map<string,{color:Texture; surface:Texture}>();
  const decals: NonNullable<ReturnType<typeof renderPartDecal>>[] = [];
  for (const part of parts) {
    const g = part.geometry;
    const base = !batchStatic && g.kind === 'primitive' ? part.color : g.kind === 'blade' ? 'leaf' : 'surface';
    const finish = JSON.stringify(part.material);
    const key = part.material ? base + finish : base;
    let material = materials.get(key);
    if (!material) {
      material = new StandardMaterial();
      material.gloss = 0.19;
      if (!batchStatic && g.kind === 'primitive') material.diffuse.fromString(part.color);
      else {
        material.diffuseVertexColor = true;
        // meshSurface stores the scene's sRGB colors as bytes.
        material.vertexColorGamma = true;
        if (g.kind === 'blade') {
          material.cull = CULLFACE_NONE;
          material.twoSidedLighting = true;
        }
      }
      if (part.material) {
        material.useMetalness = true;
        material.metalness = part.material.metalness;
        material.gloss = 1 - part.material.roughness;
        if (part.material.opacity !== undefined && part.material.opacity < 1) {
          material.opacity = part.material.opacity;
          material.blendType = BLEND_NORMAL;
          material.depthWrite = false;
          material.opacityFadesSpecular = false;
        }
        if (part.material.anisotropy?.strength) {
          material.enableGGXSpecular = true;
          material.anisotropyIntensity = part.material.anisotropy.strength;
          material.anisotropyRotation = part.material.anisotropy.rotation;
        }
        if (part.material.emission) {
          material.emissive.fromString(part.material.emission.color);
          material.emissiveIntensity = part.material.emission.intensity;
        }
        if (part.material.wear) {
          let maps = finishes.get(finish);
          if (!maps) {
            const images = paintMaps(part.material);
            const options = {addressU:ADDRESS_CLAMP_TO_EDGE,addressV:ADDRESS_CLAMP_TO_EDGE};
            maps = {color:new Texture(app.graphicsDevice,{...options,format:PIXELFORMAT_SRGBA8}),
              surface:new Texture(app.graphicsDevice,{...options,format:PIXELFORMAT_RGBA8})};
            maps.color.setSource(images.color); maps.surface.setSource(images.surface);
            finishes.set(finish,maps);
          }
          material.diffuseMap = maps.color;
          material.glossMap = material.metalnessMap = maps.surface;
          material.gloss = material.metalness = 1;
          material.glossMapChannel = 'g';
          material.glossInvert = true;
          material.metalnessMapChannel = 'b';
        }
      }
      material.update();
      materials.set(key, material);
    }
    if (batchStatic) {
      let batch = batches.get(material);
      if (!batch) {
        batch = { mesh: new StaticModelGeometry(), ranges: [] };
        batches.set(material, batch);
      }
      batch.mesh.append(part);
      batch.ranges.push({ end: batch.mesh.indices.length, key: part.key });
      batchedMaterials.set(part.key, material);
      continue;
    }
    const node = new Entity(part.key,app);
    partsByKey.set(part.key,node);
    (part.attachTo ? anchors.get(part.attachTo)! : root).addChild(node);
    if (part.offset) node.setLocalPosition(...part.offset);
    if (part.rotation) node.setLocalEulerAngles(...part.rotation);
    const tip = new Entity('Tip',app);
    anchors.set(part.key,tip);
    node.addChild(tip);
    tip.setLocalPosition(...partTip(g));
    if (g.kind === 'primitive') {
      const solid = new Entity('Solid',app);
      solid.addComponent('render',{type:g.form, material});
      solid.setLocalScale(...g.size);
      node.addChild(solid);
      surfaces.set(part.key, solid);
      surfaceKeys.set(solid, part.key);
    } else {
      surfaces.set(part.key, node);
      surfaceKeys.set(node, part.key);
      const surface = partSurface(g, part.color, !!part.material?.wear);
      const mesh = surfaceMesh(app, surface);
      node.addComponent('render',{meshInstances:[new MeshInstance(mesh,material)]});
    }
    const decal = renderPartDecal(app, part, node, decalLoaded);
    if (decal) decals.push(decal);
  }
  if (batches.size) {
    const meshInstances = Array.from(batches, ([material, batch]) => {
      const instance = new MeshInstance(surfaceMesh(app, batch.mesh), material);
      batchParts.set(instance, batch.ranges);
      cullBatchRanges(instance, batch.mesh);
      return instance;
    });
    root.addComponent('render', { meshInstances });
  }
  return {
    root,
    get decalsReady() { return decals.every(decal => decal.ready); },
    part: (key: string) => partsByKey.get(key),
    batchRanges: (instance: MeshInstance) => batchParts.get(instance),
    partAt(instance: MeshInstance, index?: number) {
      const ranges = batchParts.get(instance);
      if (!ranges) return surfaceKeys.get(instance.node);
      if (ranges.length === 1) return ranges[0].key;
      if (index !== undefined) return ranges.find(range => index < range.end)?.key;
    },
    outlinePart(key: string) {
      const surface = surfaces.get(key);
      if (surface) return { entity: surface };
      const part = parts.find(item => item.key === key);
      const material = batchedMaterials.get(key);
      if (!material || !part) return;
      // Only the outline pass draws this copy of the selected part.
      const data = new StaticModelGeometry();
      data.append(part);
      const entity = new Entity(part.key, app);
      entity.addComponent('render', { layers: [], meshInstances: [new MeshInstance(surfaceMesh(app, data), material)] });
      root.addChild(entity);
      return { entity, release: () => { if (entity.parent) entity.destroy(); } };
    },
    destroy() {
      for (const decal of decals) decal.destroy();
      root.destroy();
      for (const material of materials.values()) material.destroy();
      for (const maps of finishes.values()) { maps.color.destroy(); maps.surface.destroy(); }
    }
  };
}
