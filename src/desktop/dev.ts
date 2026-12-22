// Start the renderer dev server and the desktop app that owns the Runtime.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { rspack } from '@rspack/core';
import { RspackDevServer } from '@rspack/dev-server';
import { developmentElectron } from './dev-electron';

async function main() {
  const root = resolve(__dirname, '../../..');
  const filename = process.argv[2];
  const electronPath = await developmentElectron(root, require('electron'));
  const config = require(resolve(root, 'rspack.config.cjs'))({}, { mode: 'development' });
  const compiler = rspack(config);
  const renderer = new RspackDevServer(config.devServer, compiler);
  const rendererUrl = 'http://' + config.devServer.host + ':' + config.devServer.port;
  try {
    await renderer.start();
    const desktop = spawn(electronPath, [root], {
      stdio: 'inherit',
      env: { ...process.env, STUDIO_PROJECT_FILE: filename ? resolve(filename) : undefined,
        STUDIO_OPEN_PROJECT: filename ? '1' : '0', STUDIO_RENDERER_URL: rendererUrl }
    });
    const stop = () => desktop.kill('SIGTERM');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.exitCode = await new Promise<number>((done, reject) => {
      desktop.once('error', reject);
      desktop.once('exit', (code, signal) => done(code ?? (signal === 'SIGTERM' ? 0 : 1)));
    });
  } finally {
    await renderer.stop();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
