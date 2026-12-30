import { ASPECT_MANUAL, Color, Entity, FogParams, Layer, StandardMaterial, type AppBase, type RenderComponent } from 'playcanvas';
import { initialPreviewPose, type ObjectPreviewPose } from './object-preview-pose';
import { cameraBasis, fitEditorSelection } from '../../shared/editor-framing';
import type { Vector3 } from '../../shared/project';
import { tuple } from '../../shared/spatial-math';
import { contentCorners } from '../viewport-controls/subject-bounds';

export function objectPreviewView(points: Vector3[], aspect: number, pose = initialPreviewPose) {
  const fov = 32;
  // Fit the reference angle only. Orbit changes the viewing direction at the same radius.
  const view = fitEditorSelection({
    target: [0, 0, 0], distance: 1, yaw: initialPreviewPose.yaw, pitch: initialPreviewPose.pitch, fov, near: 0.001
  }, points, { width: 480 * aspect, height: 480 });
  if (!view) return;
  view.yaw = pose.yaw;
  view.pitch = pose.pitch;
  // Zoom after fitting so the camera stays outside the model, even in close-ups.
  const halfHeight = Math.tan(fov * Math.PI / 360) / pose.zoom;
  if (pose.zoom !== 1) view.fov = Math.atan(halfHeight) * 360 / Math.PI;
  if (!pose.x && !pose.y) return view;
  const { right, up } = cameraBasis(view);
  const height = 2 * view.distance * halfHeight;
  const offset = tuple(up.mulScalar(pose.y * height).addScaled(right, -pose.x * aspect * height));
  const target = view.target.map((v, axis) => v + offset[axis]) as Vector3;
  return { ...view, target };
}

export function objectPreviewTile(subject: Entity, canvas: HTMLCanvasElement, pose?: ObjectPreviewPose) {
  const aspect = 16 / 9;
  const view = objectPreviewView(contentCorners([subject]), aspect, pose);
  if (view) return { subject, canvas, view, aspect };
}

// Share the live meshes and their animated poses without inheriting the editor's
// sky, post-processing, scene lights or overlays.
export function createObjectPreviewPass(app: AppBase, editor: Entity) {
  const layer = new Layer({ name: 'Object preview' });
  app.scene.layers.push(layer);
  const camera = new Entity('Object preview', app);
  camera.enabled = false;
  camera.addComponent('camera', {
    layers: [layer.id], aspectRatioMode: ASPECT_MANUAL, fog: new FogParams(),
    clearColor: new Color().fromString('#f4f4f5')
  });
  const key = new Entity('Preview light', app);
  key.addComponent('light', { type: 'directional', intensity: 1, layers: [layer.id] });
  key.setLocalEulerAngles(45, 30, 0);
  camera.addChild(key);
  app.root.addChild(camera);
  const fill = new Color(0.65, 0.65, 0.65);

  function draw(subject: Entity, aspect: number, render: () => void) {
    const ambient = app.scene.ambientLight;
    const enabled = editor.camera!.enabled;
    const skyMaterials = new Set<StandardMaterial>();
    try {
      const parts = subject.findComponents('render') as RenderComponent[];
      const meshes = parts.filter(part => part.enabled && part.entity.enabled && part.layers.length)
        .flatMap(part => part.meshInstances);
      // The scene's reflection atlas also supplies diffuse light, even without a sky layer.
      if (app.scene.envAtlas || app.scene.skybox) {
        for (const { material } of meshes) {
          if (!(material instanceof StandardMaterial) || !material.useSkybox) continue;
          skyMaterials.add(material);
          material.useSkybox = false;
          material.update();
        }
      }
      layer.addMeshInstances(meshes, true);
      editor.camera!.enabled = false;
      camera.camera!.aspectRatio = aspect;
      camera.enabled = true;
      app.scene.ambientLight = fill;
      render();
    } finally {
      app.scene.ambientLight = ambient;
      camera.enabled = false;
      editor.camera!.enabled = enabled;
      layer.clearMeshInstances();
      for (const material of skyMaterials) {
        material.useSkybox = true;
        material.update();
      }
    }
  }
  return { camera, draw };
}
