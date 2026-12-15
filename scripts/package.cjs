const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { studioSourceRecord } = require('./source-integrity.cjs');
const { verifyReleaseSources } = require('./verify-release-sources.cjs');
const { parseArgs } = require('node:util');
const { targets, installerFilename, prepareUpdate } = require('./update-feed.cjs');

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { env: { type: 'string', default: 'prod' } }
});
const [requestedTarget] = positionals;
if (positionals.length > 1 || (requestedTarget !== undefined && !Object.hasOwn(targets, requestedTarget))) {
  throw new Error('Expected win-x64, mac-x64 or mac-arm64');
}
if (values.env !== 'prod') throw new Error('Expected --env prod');

const platforms = requestedTarget ? [requestedTarget] : Object.keys(targets);
if (process.platform !== 'darwin' && platforms.some(target => target.startsWith('mac-'))) {
  throw new Error('Run macOS packaging on a Mac with Xcode Command Line Tools. To build only Windows, use npm run package:win:x64.');
}
const output = resolve('dist/release');

async function main() {
  console.log('Packaging ' + platforms.join(', ') + ' for PROD');
  const source = await studioSourceRecord(resolve('src'));
  const buildRoot = resolve('dist/package-builds');
  mkdirSync(buildRoot, { recursive: true });
  const buildDir = mkdtempSync(join(buildRoot, 'prod-'));
  let release;
  try {
    execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], {
      stdio: 'inherit', env: { ...process.env, STUDIO_PACKAGE_CHANNEL: 'prod', STUDIO_PACKAGE_BUILD_DIR: buildDir }
    });
    release = require(join(buildDir, 'node/desktop/release.json'));
    for (const target of platforms) {
      const installer = target === 'win-x64' ? 'nsis' : 'dmg';
      const filename = installerFilename(release.version, target);
      execFileSync(process.execPath, [resolve('scripts/package-target.cjs'), target, output, buildDir,
        '-c.' + installer + '.artifactName=' + filename], { stdio: 'inherit' });
    }
  } finally {
    rmSync(buildDir, { recursive: true, force: true });
  }
  await verifyReleaseSources(resolve(output, 'updates', release.version), output, platforms, source);
  for (const target of platforms) {
    await prepareUpdate(output, release.version, target, !requestedTarget || Boolean(release.updateBaseUrl));
  }
  console.log('Packaged ' + release.version + ' in ' + output);
  if (!release.updateBaseUrl) console.warn('Set STUDIO_UPDATE_BASE_URL when packaging clients that should check for updates.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
