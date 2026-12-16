// Install native runtime dependencies for the target without changing the developer's node_modules.
const { execFileSync } = require('node:child_process');
const { constants, copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { devDependencies } = require('../package.json');
const { stageFFmpeg } = require('./ffmpeg/stage.cjs');
const { targets } = require('./update-feed.cjs');
const { writeBuildNotices } = require('./write-build-notices.cjs');

const [target, output, buildDir, ...builderArgs] = process.argv.slice(2);
if (!Object.hasOwn(targets, target)) throw new Error('Unknown installer target');
const [os, arch] = target.split('-');
const platform = os === 'mac' ? 'darwin' : 'win32';
if (platform === 'darwin' && process.platform !== 'darwin') throw new Error('A Mac is required to create a DMG');
const stage = mkdtempSync(join(tmpdir(), 'popact-' + target + '-'));
const run = (command, args) => execFileSync(command, args, { cwd: stage, stdio: 'inherit' });

async function packageTarget() {
  const electronVersion = devDependencies.electron;
  const electronArchive = `electron-v${electronVersion}-${platform}-${arch}.zip`;
  const electronChecksum = require('electron/checksums.json')[electronArchive];
  if (!electronChecksum) throw new Error(`Missing packaged SHA-256 checksum for ${electronArchive}`);
  const checksums = { [electronArchive]: electronChecksum };
  const builderConfig = join(stage, 'electron-builder.json');
  const config = { extends: resolve('electron-builder.yml'), electronDownload: { checksums } };
  if (platform === 'win32' && process.env.STUDIO_UPMS_WINDOWS_SIGNING === '1') {
    config.forceCodeSigning = true;
    config.win = {
      signtoolOptions: { sign: require.resolve('./upms-windows-sign.cjs'), signingHashAlgorithms: ['sha256'] }
    };
  }
  if (platform === 'darwin') {
    // Use the same downloader and cache as Electron's npm installer.
    const requireFromElectron = createRequire(require.resolve('electron/package.json'));
    const { downloadArtifact } = requireFromElectron('@electron/get');
    console.log(`Preparing Electron archive ${electronArchive}`);
    config.electronDist = await downloadArtifact({
      artifactName: 'electron', version: electronVersion, platform, arch, checksums,
      cacheRoot: process.env.electron_config_cache,
      downloadOptions: { signal: AbortSignal.timeout(5 * 60 * 1000) }
    });
    config.afterExtract = resolve('scripts/clean-electron-dist.cjs');
    console.log(`Verified Electron archive ${electronArchive}`);
  }
  writeFileSync(builderConfig, JSON.stringify(config));

  writeBuildNotices(join(stage, 'BUILD-OUTPUT-NOTICES.txt'));
  for (const file of ['LICENSE', 'NOTICE', 'SECURITY.md', 'CHANGELOG.md', 'package.json', 'package-lock.json']) {
    copyFileSync(file, join(stage, file));
  }
  cpSync(buildDir, join(stage, 'dist'), {
    recursive: true,
    filter: source => source !== join(buildDir, 'node/desktop/ffmpeg')
  });
  const helper = join(stage, 'dist/node/mcp/window-layout');
  if (platform === 'darwin') {
    const swiftArch = arch === 'x64' ? 'x86_64' : 'arm64';
    // Match Electron's macOS 13 minimum without requiring older Swift compatibility libraries.
    run('xcrun', ['swiftc', '-target', swiftArch + '-apple-macos13', resolve('src/mcp/window-layout.swift'), '-o', helper]);
  } else {
    cpSync('build', join(stage, 'build'), { recursive: true });
    rmSync(helper, { force: true });
    rmSync(join(stage, 'dist/node/desktop/swap-app'), { force: true });
  }
  run(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts',
    '--include=optional', '--no-audit', '--no-fund', '--os=' + platform, '--cpu=' + arch]);
  const bindings = join(stage, 'node_modules/replicad-opencascadejs/dist');
  for (const name of readdirSync(bindings)) {
    if (name.startsWith('replicad_multi.')) rmSync(join(bindings, name));
  }
  run(process.execPath, [resolve('scripts/stage-third-party.cjs'), stage, target]);
  // npm may skip optional packages on a download failure. The installed client needs these binaries.
  const fromStage = { paths: [stage] };
  stageFFmpeg(target, join(stage, 'dist/node/desktop/ffmpeg'), true);
  require.resolve(`@img/sharp-${platform}-${arch}/sharp.node`, fromStage);
  if (platform === 'darwin') {
    require.resolve(`@img/sharp-libvips-darwin-${arch}/lib`, fromStage);
  }

  const builderArgsPrefix = platform === 'win32' ? ['--require', resolve('scripts/windows-installer-templates.cjs')] : [];
  run(process.execPath, [...builderArgsPrefix, require.resolve('electron-builder/cli.js'), '--' + os, '--' + arch, '--publish', 'never',
    '--config', builderConfig, '-c.directories.output=' + output,
    '-c.electronVersion=' + electronVersion, '-c.npmRebuild=false', ...builderArgs]);
  const { version } = require(join(stage, 'dist/node/desktop/release.json'));
  const releaseDir = join(output, 'updates', version);
  mkdirSync(releaseDir, { recursive: true });
  const sources = join(stage, 'release-sources');
  for (const name of readdirSync(sources)) {
    const temporary = join(releaseDir, name + '.' + randomUUID());
    try {
      copyFileSync(join(sources, name), temporary, constants.COPYFILE_FICLONE);
      renameSync(temporary, join(releaseDir, name));
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

packageTarget().finally(() => {
  rmSync(stage, { recursive: true, force: true });
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
