const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { copyFile, mkdir, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { version } = require('../package.json');
const { installerFilename } = require('../scripts/update-feed.cjs');

async function main() {
  const config = JSON.parse(process.env.QH_CLIENT_PACK_CONFIG || '{}');
  if (process.platform !== 'darwin') {
    throw new Error('The PopAct UPMS packaging entry requires macOS');
  }
  if (config.version && config.version !== version) {
    throw new Error(`UPMS version ${config.version} must match package.json version ${version}`);
  }

  const channels = config.channels || ['official'];
  const root = join(__dirname, '..');
  const release = join(root, 'release');
  const manifest = join(release, 'manifest.json');
  const [date, time] = new Date().toISOString().slice(0, 16).split('T');
  const env = {
    ...process.env,
    STUDIO_BUILD_ID: process.env.STUDIO_BUILD_ID || `${date.replaceAll('-', '')}.${time.replace(':', '')}`
  };

  await mkdir(release, { recursive: true });
  await rm(manifest, { force: true });
  const assets = [];
  for (const arch of ['arm64', 'x64']) {
    execFileSync('npm', ['run', `package:mac:${arch}`], { cwd: root, env, stdio: 'inherit' });
    const file = installerFilename(version, `mac-${arch}`);
    const asset = join(release, file);
    await copyFile(join(root, 'dist', 'release', file), asset);
    const hash = createHash('md5');
    for await (const chunk of createReadStream(asset)) {
      hash.update(chunk);
    }
    const md5 = hash.digest('hex');
    for (const channel of channels) {
      assets.push({ target: 'mac', arch, channel, file, md5 });
    }
  }

  await writeFile(manifest, `${JSON.stringify({ assets }, null, 2)}\n`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
