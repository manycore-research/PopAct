import { StandardMaterial, type AppBase, type Asset, type CameraComponent } from 'playcanvas';

// Imported GLBs register their material subassets when the container loads and
// remove them when its last instance is released.
export function trackMaterialRefraction(app: AppBase, camera: CameraComponent, changed?: (enabled: boolean) => void) {
  const materials = new Set<Asset>();
  function toggle(enabled: boolean) {
    camera.requestSceneColorMap(enabled);
    changed?.(enabled);
  }
  function add(asset: Asset) {
    const material = asset.resource;
    if (!(material instanceof StandardMaterial) || !material.useDynamicRefraction ||
      !(material.refraction || material.refractionMap) || materials.has(asset)) return;
    materials.add(asset);
    if (materials.size === 1) toggle(true);
  }
  function remove(asset: Asset) {
    if (materials.delete(asset) && !materials.size) toggle(false);
  }
  const added = app.assets.on('add', add);
  const removed = app.assets.on('remove', remove);
  for (const asset of app.assets.list()) add(asset);
  camera.entity.once('destroy', () => { added.off(); removed.off(); });
}
