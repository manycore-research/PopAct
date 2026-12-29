import { openWebCapture } from './web-scene-capture';
import { BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { readProjectGlb } from '../runtime/project-resources';
import type { StudioProject, ViewportCapture } from '../shared/project';
import { renderPreparationLimitMs, withinRenderDeadline } from './render-deadline';
import { ViewportExporter } from './viewport-export';

export async function openVideoSnapshot(url: string, scene: StudioProject, source: string | undefined,
  signal: AbortSignal) {
  signal.throwIfAborted();
  if (scene.webScene) return openWebCapture(scene, signal);
  const viewport = new BrowserWindow({
    show: false, width: 960, height: 540, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      preload: join(__dirname, 'preload.js'), additionalArguments: ['--studio-video-snapshot', '--studio-release=' + require('./release.json').version] }
  });
  const contents = viewport.webContents;
  const exporter = new ViewportExporter('', (id, projectId, revision, frame) =>
    contents.send('studio:export-viewport', id, projectId, revision, frame));
  const close = () => {
    exporter.failPending('Snapshot viewport closed');
    if (!viewport.isDestroyed()) viewport.destroy();
  };
  function checkSender(event: Pick<IpcMainInvokeEvent, 'senderFrame'>) {
    if (!event.senderFrame || event.senderFrame !== contents.mainFrame || event.senderFrame.url !== url)
      throw new Error('Unknown snapshot frame');
  }
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.ipc.handle('studio:video-snapshot', event => {
    checkSender(event);
    return scene;
  });
  contents.ipc.handle('studio:read-project-resource', (event, id: string, resourceId: string) => {
    checkSender(event);
    const resource = scene.assetResources?.find(item => item.resourceId === resourceId);
    if (id !== scene.projectId || !source || !resource) throw new Error('Unknown snapshot resource');
    return readProjectGlb(source, resource);
  });
  contents.ipc.handle('studio:viewport-exported', (event, id: string, result?: ViewportCapture, failure?: string) => {
    checkSender(event);
    exporter.complete(id, result, failure);
  });
  const ready = new Promise<void>((resolve, reject) => {
    contents.ipc.once('studio:video-snapshot-ready', (event, error?: string) => {
      try {
        checkSender(event);
        if (error) throw new Error(error);
        resolve();
      } catch (cause) { reject(cause); }
    });
    contents.once('preload-error', (_event, _path, error) => reject(error));
    contents.once('render-process-gone', () => {
      exporter.failPending('Snapshot renderer stopped');
      reject(new Error('Snapshot renderer stopped'));
    });
    viewport.once('closed', () => {
      exporter.failPending('Snapshot viewport closed');
      reject(new Error('Snapshot viewport closed'));
    });
  });
  try {
    await withinRenderDeadline(Promise.all([ready, viewport.loadURL(url)]), renderPreparationLimitMs, signal);
    return { capture: exporter.capture.bind(exporter), close };
  } catch (error) {
    close();
    throw error;
  }
}
