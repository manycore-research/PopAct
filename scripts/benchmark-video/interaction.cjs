// Real Electron IPC, using the desktop sender, sandboxed preload and renderer subscription.
const { app, BrowserWindow, ipcMain } = require('electron');
const { rspack } = require('@rspack/core');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const { Workspace } = require('../../dist/node/runtime/workspace');
const { broadcastScene } = require('../../dist/node/desktop/scene-broadcast');
const { writeLargeScene } = require('./commit.cjs');

const dir = mkdtempSync(join(tmpdir(), 'studio-interaction-bench-'));
app.setPath('userData', join(dir, 'profile'));
app.dock?.hide();
app.on('window-all-closed', () => {});

async function prepare() {
  const compiler = rspack({ mode: 'production', target: 'web', entry: join(__dirname, 'interaction-renderer.js'),
    output: { path: dir, filename: 'receiver.js' } });
  try {
    await new Promise((ok, fail) => compiler.run((err, stats) =>
      err || stats.hasErrors() ? fail(err || Error(stats.toString({ all: false, errors: true }))) : ok()));
  } finally { await new Promise(done => compiler.close(done)); }
  const preload = await readFile(resolve(__dirname, '../../dist/node/desktop/preload.js'), 'utf8');
  await writeFile(join(dir, 'preload.js'), preload + "\ncontextBridge.exposeInMainWorld('benchmarkAck', value => ipcRenderer.send('bench:ack', value));");
  await writeFile(join(dir, 'fixture.html'), '<script defer src="receiver.js"></script>');
}

function acknowledgement(win) {
  return new Promise((resolve, reject) => {
    function listen(event, value) {
      if (event.sender !== win.webContents) return;
      clearTimeout(timer);
      ipcMain.off('bench:ack', listen);
      resolve(value);
    }
    const timer = setTimeout(() => {
      ipcMain.off('bench:ack', listen);
      reject(Error('Timed out waiting for renderer acknowledgement'));
    }, 30000);
    ipcMain.on('bench:ack', listen);
  });
}

async function measure(count) {
  const library = join(dir, String(count));
  await mkdir(library);
  const { scene, file } = await writeLargeScene(library, count);
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true,
    backgroundThrottling: false, additionalArguments: ['--studio-release=benchmark'], preload: join(dir, 'preload.js') } });
  let payload;
  const sender = { send(channel, ...args) { payload = args; win.webContents.send(channel, ...args); } };
  const workspace = new Workspace(library, file, (...args) => broadcastScene(sender, workspace, ...args));
  ipcMain.handle('studio:active-scene', () => workspace.active(true));
  try {
    await workspace.init();
    const ready = acknowledgement(win);
    await win.loadFile(join(dir, 'fixture.html'));
    assert.ok((await ready).ready);
    const opened = acknowledgement(win);
    await workspace.open(scene.projectId);
    assert.equal((await opened).count, count);
    const rows = [];
    for (const op of ['select', 'view']) {
      const samples = [];
      for (let index = 0; index < 9; index++) {
        const selection = 'model-' + (count - 2 + index % 2);
        const preset = index % 2 ? 'back' : 'front';
        const ack = acknowledgement(win);
        const start = performance.now();
        if (op === 'select') await workspace.select(scene.projectId, selection, true);
        else await workspace.setView(scene.projectId, preset);
        const delivered = await ack;
        const elapsed = performance.now() - start;
        assert.equal(delivered.count, count);
        assert.equal(op === 'select' ? delivered.selection : delivered.view, op === 'select' ? selection : preset);
        if (index >= 2) samples.push(elapsed);
      }
      rows.push({ count, op, medianMs: samples.toSorted((a, b) => a - b)[3],
        jsonBytes: Buffer.byteLength(JSON.stringify(payload)), samples });
    }
    return rows;
  } finally {
    win.destroy();
    ipcMain.removeHandler('studio:active-scene');
  }
}

app.whenReady().then(async () => {
  await prepare();
  console.log(JSON.stringify([...(await measure(100)), ...(await measure(500))], null, 2));
}).then(() => finish(0), err => { console.error(err); finish(1); });

function finish(code) {
  app.once('quit', () => rmSync(dir, { recursive: true, force: true }));
  app.exit(code);
}
