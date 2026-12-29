import { randomUUID } from 'node:crypto';
import { BrowserWindow, type Rectangle } from 'electron';
import type { StudioProject } from '../shared/project';
import { videoFrameSize, type VideoFrameRequest } from '../shared/video-export';
import { poseHistory } from '../shared/web-pose-history';
import { webFrame } from '../shared/web-frame';
import { webFrameMessage } from '../shared/web-frame-message';
import { webReply, type WebFrame } from '../shared/web-scene-protocol';
import { webResponse } from './web-scene-host';
import { withinRenderDeadline } from './render-deadline';
import type { CapturedViewportFrame } from './viewport-export';

// Runs in the snapshot's isolated world. Only plain messages cross to author code.
function send(input: { session: string; requestId: number }) {
  return new Promise(resolve => {
    function receive(event: MessageEvent) {
      const reply = event.data;
      if (event.source !== window || reply?.session !== input.session ||
          (reply.requestId !== input.requestId && reply.requestId !== 0) || !reply.type?.endsWith('.ready') && reply.type !== 'scene.error') return;
      window.removeEventListener('message', receive);
      // The SDK acknowledges a capture only after the paint boundary.
      resolve(reply);
    }
    window.addEventListener('message', receive);
    window.postMessage(input, '*');
  });
}

export async function openWebCapture(project: StudioProject, signal: AbortSignal) {
  const { width, height } = project.webScene!;
  const session = randomUUID();
  const viewport = new BrowserWindow({
    show: false, useContentSize: true, width, height, enableLargerThanScreen: true, skipTaskbar: true,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      partition: 'web-capture-' + session, offscreen: true
    }
  });
  const contents = viewport.webContents;
  const protocol = contents.session.protocol;
  const url = 'studio-web://' + session + '/';
  protocol.handle('studio-web', request => request.url === url ? webResponse(project) : new Response(null, { status: 404 }));
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    protocol.unhandle('studio-web');
    if (!viewport.isDestroyed()) viewport.destroy();
  }
  signal.addEventListener('abort', close, { once: true });
  let requestId = 0;
  let includeHistory = false;
  let renderedFrame: WebFrame | undefined;
  async function request(type: string, expected: string, fields = {}) {
    const data = JSON.stringify({ version: 1, type, ...fields, session, requestId: ++requestId });
    const code = '(' + send.toString() + ')(' + data + ')';
    const reply = webReply.parse(await withinRenderDeadline(
      contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]), 30000, signal));
    if (reply.session !== session || reply.requestId !== requestId || reply.type !== expected)
      throw new Error(reply.message || 'Web capture failed.');
    return reply;
  }
  async function captureImage(id: string, revision: number, input: VideoFrameRequest) {
    if (id !== project.projectId || revision !== project.revision) throw new Error('Stale snapshot.');
    const size = videoFrameSize(input, width, height);
    if (Math.max(size.width, size.height) > 8192) throw new Error('Web output too large.');
    const sampleStart = performance.now();
    const frame = webFrame(project, input.sceneTimeMs ?? 0, input.webCameraId);
    if (input.webView && frame.cameraSpace !== '2d') frame.view = input.webView;
    const sampleMs = performance.now() - sampleStart;
    const { image, renderMs, readbackMs } = await drawAndCapture(frame);
    const resizeStart = performance.now();
    const rendered = image.getSize(1);
    const output = rendered.width === size.width && rendered.height === size.height ? image : image.resize(size);
    const resizeMs = performance.now() - resizeStart;
    return { output, size, timing: { sampleMs, renderMs, readbackMs, resizeMs } };
  }
  async function captureBitmap(id: string, revision: number, input: VideoFrameRequest) {
    const { output, size, timing } = await captureImage(id, revision, input);
    const start = performance.now();
    // Electron exposes top-down, premultiplied BGRA on the supported little-endian targets.
    const bitmap = output.toBitmap({ scaleFactor: 1 });
    if (bitmap.length !== size.width * size.height * 4) throw new Error('Unexpected Web bitmap size.');
    for (let i = 3; i < bitmap.length; i += 4) {
      const alpha = bitmap[i];
      if (alpha === 255 || alpha === 0) continue;
      for (let c = i - 3; c < i; c++) bitmap[c] = Math.min(255, Math.round(bitmap[c] * 255 / alpha));
    }
    return { bitmap, ...size, timing: { ...timing, bitmapReadyMs: performance.now() - start } };
  }
  async function capture(id: string, revision: number, input: VideoFrameRequest): Promise<CapturedViewportFrame> {
    const { output, size, timing } = await captureImage(id, revision, input);
    const pngStart = performance.now();
    const png = output.toPNG({ scaleFactor: 1 });
    const pngReadyMs = performance.now() - pngStart;
    if (png.readUInt32BE(16) !== size.width || png.readUInt32BE(20) !== size.height)
      throw new Error('Unexpected Web frame size.');
    return { png, ...size, renderedAt: Date.now(), timing: { ...timing, pngReadyMs } };
  }
  async function drawAndCapture(frame: WebFrame, crop?: Rectangle) {
    const renderStart = performance.now();
    await request('frame.render', 'frame.ready', {
      ...webFrameMessage(frame, renderedFrame),
      ...(includeHistory && !renderedFrame && { poseHistory: poseHistory(project) })
    });
    renderedFrame = frame;
    const renderMs = performance.now() - renderStart;
    const readbackStart = performance.now();
    const image = await withinRenderDeadline(contents.capturePage(crop, { stayHidden: true }), 15000, signal);
    if (image.isEmpty()) throw new Error('Empty Web frame.');
    return { image, renderMs, readbackMs: performance.now() - readbackStart };
  }
  async function captureFrame(frame: WebFrame, crop?: Rectangle) {
    return (await drawAndCapture(frame, crop)).image;
  }
  try {
    await withinRenderDeadline(viewport.loadURL(url), 30000, signal);
    const ready = await request('scene.init', 'scene.ready');
    includeHistory = ready.poseHistory === true;
    return { capture, captureBitmap, captureFrame, close };
  } catch (error) {
    close();
    throw error;
  }
}
