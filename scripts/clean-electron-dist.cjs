const { rm } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = async ({ appOutDir }) => {
  // electron-builder skips this cleanup when a local Electron ZIP is supplied.
  await Promise.all([
    rm(join(appOutDir, 'Electron.app', 'Contents', 'Resources', 'default_app.asar'), { force: true }),
    rm(join(appOutDir, 'version'), { force: true })
  ]);
};
