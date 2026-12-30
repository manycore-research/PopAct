// Run the repository benchmark inside its normal desktop runtime and capture the display used by this run.
const { app, screen } = require('electron');
const { join } = require('node:path');
app.setPath('userData', process.env.POPACT_PERF_PROFILE);
app.dock?.hide();
app.whenReady().then(async () => {
  const info = await app.getGPUInfo('basic');
  const gpu = info.gpuDevice.map(({ vendorId, deviceId, deviceString, active }) => ({ vendorId, deviceId, deviceString, active }));
  app.once('browser-window-created', (_event, window) => {
    const display = screen.getDisplayMatching(window.getBounds());
    console.log(JSON.stringify({ perfEnvironment: { gpu, dpr: display.scaleFactor, electron: process.versions.electron } }));
  });
  require(join(process.cwd(), 'scripts/benchmark-video/main.cjs'));
}).catch(error => {
  console.error(error);
  app.exit(2);
});
