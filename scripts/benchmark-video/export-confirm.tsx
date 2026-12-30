// Drive the same callback as the editor's confirm button; no pointer events or desktop automation.
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useCameraWorkspaceState } from 'bench-camera/camera-workspace-state';
import './renderer';

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
let state;
const port = { read: () => undefined, showNames() {} };
function ExportController({ project }) {
  state = useCameraWorkspaceState(project, port);
  return null;
}

window.benchmarkExport = async project => {
  flushSync(() => root.render(<ExportController project={project} />));
  flushSync(() => {
    state.beginExport();
    state.setFormat('mp4');
    state.setResolution(1080);
    state.setFps(30);
  });
  if (!state.exportRange || state.exportRangeBusy) throw Error('Editor export confirmation unavailable');
  window.perfExport.confirm();
  await state.confirmExport();
  // Wait for the editor to consume the terminal job event before opening its final file.
  while (!state.videoJob || state.videoJob.state === 'rendering') {
    if (state.exportError) throw Error(state.exportError);
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  if (state.videoJob.state !== 'completed') throw Error(state.videoJob.error || state.videoJob.state);
  await window.perfExport.openFinal(state.videoJob.id);
};
