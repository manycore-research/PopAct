import type { StudioProject } from '../shared/project';
import { webFrame } from '../shared/web-frame';
import { WebSession } from '../shared/web-session';

// This entry runs only in the trusted shell of an offline export.
const project: StudioProject = JSON.parse(document.getElementById('project')!.textContent!);
const scene = project.webScene!;
const frame = document.createElement('iframe');
frame.sandbox.add('allow-scripts');
frame.width = String(scene.width);
frame.height = String(scene.height);
function fit() {
  frame.style.transform = 'scale(' + Math.min(innerWidth / scene.width, innerHeight / scene.height) + ')';
}
fit();
window.addEventListener('resize', fit);
const session = new WebSession(crypto.getRandomValues(new Uint32Array(4)).join('-'),
  message => frame.contentWindow?.postMessage(message, '*'));
window.addEventListener('message', event => {
  if (event.source === frame.contentWindow) session.receive(event.data);
});
frame.onload = async () => {
  try {
    await session.request('scene.init', 'scene.ready');
    if (scene.mode === 'preview') {
      const hasBindings = scene.cameraSpace === '2d' || scene.objects.some(object => object.canvas || object.content);
      if (hasBindings) await session.render(webFrame(project, 0), undefined, project);
      return;
    }
    const start = performance.now();
    let time = 0;
    do {
      await Promise.all([
        session.render(webFrame(project, time), undefined, project),
        new Promise(resolve => requestAnimationFrame(resolve))
      ]);
      time = (performance.now() - start) % scene.durationMs;
    } while (frame.isConnected);
  } catch (error) {
    document.body.textContent = String(error);
  }
};
frame.srcdoc = project.webSource!;
document.body.append(frame);
