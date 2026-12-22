const { execFileSync } = require('node:child_process');
const { access, mkdir, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

async function main() {
  const [installer, output, ...extra] = process.argv.slice(2);
  if (!installer || !output || extra.length || process.platform !== 'darwin') {
    throw new Error('Usage on macOS: node scripts/verify-installed-smsl.cjs <PopAct.dmg> <new evidence directory>');
  }
  await access(installer);
  const evidence = resolve(output);
  const work = await mkdtemp(join(tmpdir(), 'popact-installed-smsl-'));
  const volume = join(work, 'volume');
  const app = join(work, 'PopAct.app');
  try {
    await mkdir(volume);
    execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', volume, resolve(installer)],
      { stdio: ['ignore', 'ignore', 'inherit'] });
    try {
      execFileSync('ditto', [join(volume, 'PopAct.app'), app]);
    } finally {
      execFileSync('hdiutil', ['detach', volume, '-quiet']);
    }
    await mkdir(evidence);
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', STUDIO_INSTALLED_APP: join(app, 'Contents/Resources/app'),
      STUDIO_SMSL_EVIDENCE: evidence };
    delete env.NODE_PATH;
    execFileSync(join(app, 'Contents/MacOS/PopAct'), ['--test', join(__dirname, '../test/scene-python.test.cjs')],
      { env, stdio: 'inherit' });
    console.log('SMSL project evidence: ' + evidence);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
