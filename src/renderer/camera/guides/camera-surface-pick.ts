import { Mat4, PRIMITIVE_TRIANGLES, Ray, Tri, Vec3, type Entity, type IndexBuffer, type Mesh, type MeshInstance, type RenderComponent } from 'playcanvas';

// Reuse local vertex data while picking against each object's current animated transform.
export function cameraSurfacePicker(subjects: () => Iterable<Entity>) {
  const geometry = new WeakMap<Mesh, { positions: number[]; indices: number[]; indexBuffer?: IndexBuffer }>();
  const inverse = new Mat4(),
    local = new Ray(),
    triangle = new Tri(),
    hit = new Vec3();
  return (ray: Ray, roots = subjects(), picked?: MeshInstance) => {
    let nearest: { point: Vec3; entity: Entity; instance: MeshInstance; index: number } | undefined;
    let distance = Infinity;
    for (const root of roots) {
      if (!root.enabled) continue;
      for (const render of root.findComponents('render') as RenderComponent[]) {
        if (!render.enabled || !render.entity.enabled || !render.layers.length) continue;
        for (const instance of render.meshInstances) {
          if (picked && instance !== picked) continue;
          const mesh = instance.mesh;
          if (!mesh) continue;
          const primitive = mesh.primitive[0];
          if (!instance.visible || primitive.type !== PRIMITIVE_TRIANGLES || !instance.aabb.intersectsRay(ray))
            continue;
          let data = geometry.get(mesh);
          const indexBuffer = mesh.indexBuffer[0];
          if (!data || data.indexBuffer !== indexBuffer) {
            data = { positions: data?.positions ?? [], indices: [], indexBuffer };
            if (!data.positions.length) mesh.getPositions(data.positions);
            if (primitive.indexed) mesh.getIndices(data.indices);
            geometry.set(mesh, data);
          }
          const world = instance.node.getWorldTransform();
          inverse.copy(world).invert();
          inverse.transformPoint(ray.origin, local.origin);
          inverse.transformVector(ray.direction, local.direction).normalize();
          for (let i = primitive.base; i + 2 < primitive.base + primitive.count; i += 3) {
            triangle.v0.fromArray(data.positions, (data.indices[i] ?? i) * 3);
            triangle.v1.fromArray(data.positions, (data.indices[i + 1] ?? i + 1) * 3);
            triangle.v2.fromArray(data.positions, (data.indices[i + 2] ?? i + 2) * 3);
            if (!triangle.intersectsRay(local, hit)) continue;
            world.transformPoint(hit, hit);
            const d = hit.distance(ray.origin);
            if (d < distance) {
              distance = d;
              nearest = { point: hit.clone(), entity: root, instance, index: i };
            }
          }
        }
      }
    }
    return nearest;
  };
}
