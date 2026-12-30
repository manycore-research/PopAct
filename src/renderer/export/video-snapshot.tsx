import { createRoot } from 'react-dom/client';
import type { StudioBridge } from '../../shared/project';
import ModelViewport from '../island/viewport';
import type { CameraPort } from '../preview/shot-preview';
import Viewport from '../viewport/viewport';

export async function mountVideoSnapshot(bridge: NonNullable<StudioBridge['videoSnapshot']>) {
  const scene = await bridge.read();
  const Component = scene.modeling || scene.island ? ModelViewport : Viewport;
  let port: CameraPort | null = null;
  window.studio.onViewportExport((id, revision, frame) => port?.exportPng(id, revision, undefined, frame));
  const root = createRoot(document.getElementById('root')!);
  root.render(<main className="fixed inset-0 flex">
    <Component project={scene} initialCamera={null} onCaptureError={bridge.ready} onCameraReady={value => { port = value; }} />
  </main>);
  function checkReady() {
    if (port?.captureReady()) bridge.ready();
    else requestAnimationFrame(checkReady);
  }
  checkReady();
}
