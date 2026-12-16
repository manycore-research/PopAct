// Run after installing the target dependencies, before electron-builder prunes them.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const {
  closeSync, cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync
} = require('node:fs');
const { join, resolve } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { ZipFile } = require('yazl');
const { getPath7za } = require('app-builder-lib/out/toolsets/7zip');
const { packages } = require('../package-lock.json');
const { stageRustNotices, rustAccess } = require('./librsvg-rust.cjs');
const { checkCssparserLock, sourceAccess } = require('./cssparser-sources.cjs');
const { checkNotice } = require('./notice-inventory.cjs');
const { studioSourceRecord } = require('./source-integrity.cjs');
const { stageOpenCascade, sourceAccess: cadAccess } = require('./opencascade-sources.cjs');
const { archivePackage } = require('./package-notices.cjs');

const root = join(__dirname, '..');
const bundledBuildPackages = new Set(['tailwindcss', 'tw-animate-css', '@rspack/core', 'typescript', '@playcanvas/splat-transform']);
const zipOptions = { mtime: new Date('2000-01-01T00:00:00Z'), forceDosTimestamp: true, mode: 0o100644 };

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function writeArchive(zip, output, name) {
  const file = join(output, name);
  const finished = pipeline(zip.outputStream, createWriteStream(file));
  zip.end();
  await finished;
  const sha256 = digest(file);
  const filename = name.slice(0, -4) + '-' + sha256.slice(0, 16) + '.zip';
  renameSync(file, join(output, filename));
  return { name: filename, sha256, fileCount: zip.entries.length };
}

async function extractLibvipsNotices(input, downloads, destination, files) {
  if (!input.endsWith('.tar.xz')) {
    execFileSync('tar', ['-xf', input, '-C', destination, ...files]);
    return;
  }
  // Windows tar can require an external xz executable. Decode with the packaging toolset.
  const seven = await getPath7za();
  const tar = join(downloads, 'notices.tar');
  const fd = openSync(tar, 'wx');
  try {
    try {
      execFileSync(seven, ['x', '-txz', '-so', input], { stdio: ['ignore', fd, 'pipe'] });
    } finally {
      closeSync(fd);
    }
    execFileSync('tar', ['-xf', tar, '-C', destination, ...files]);
  } finally {
    unlinkSync(tar);
  }
}

async function stageLibvips(stage, destination, zip, platform) {
  const vendor = join(root, 'vendor/sharp-libvips');
  const legal = require('../vendor/sharp-libvips/notice-files.json');
  const inputs = require('../vendor/sharp-libvips/sources.json');
  for (const file of ['COPYING', 'COPYING.LESSER', 'MPL-2.0.txt', 'CSSPARSER-NOTICE.txt', 'THIRD-PARTY-NOTICES.md', 'versions.json', 'sources.json']) {
    cpSync(join(vendor, file), join(destination, file));
    zip.addFile(join(vendor, file), file, zipOptions);
  }
  const downloads = join(stage, 'source-downloads');
  mkdirSync(downloads);
  for (const { file, url, sha256, component, crate, version, platform: inputPlatform } of inputs) {
    let input = join(vendor, 'sources', file);
    if (!existsSync(input) && process.env.STUDIO_LIBVIPS_SOURCE_CACHE) {
      input = resolve(process.env.STUDIO_LIBVIPS_SOURCE_CACHE, file);
    }
    if (!existsSync(input)) {
      assert.ok(url, 'Missing reviewed local source bundle: ' + file);
      input = join(downloads, file);
      // Allow large source archives to finish on slow links while retrying stalled transfers.
      execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--retry', '2',
        '--connect-timeout', '20', '--speed-limit', '1024', '--speed-time', '60',
        '--max-time', '1200', '--output', input, url], { stdio: 'inherit' });
    }
    assert.equal(digest(input), sha256, 'Source checksum for ' + file);
    zip.addFile(input, 'sources/' + file, { ...zipOptions, compress: file.endsWith('.patch') });
    if ((!component && !crate) || (inputPlatform && inputPlatform !== platform)) continue;
    assert.ok(legal[file]?.length, 'Review the binary notices from ' + file);
    const files = legal[file];
    const lock = 'librsvg-' + version + '/Cargo.lock';
    await extractLibvipsNotices(input, downloads, destination, component === 'rsvg' ? [...files, lock] : files);
    if (component === 'rsvg') {
      const lockFile = join(destination, lock);
      checkCssparserLock(readFileSync(lockFile, 'utf8'));
      unlinkSync(lockFile);
    }
    for (const notice of legal[file]) {
      const stat = lstatSync(join(destination, notice));
      assert.ok(stat.isFile() && stat.size > 0, 'Expected a standalone license or notice: ' + notice);
    }
  }
}

function stageElectron(destination, zip) {
  const version = packages['node_modules/electron'].version;
  const vendor = join(root, 'vendor/electron', version);
  cpSync(join(vendor, 'Node-LICENSE'), join(destination, 'Node-LICENSE'));
  const archives = readdirSync(vendor).filter(name => name.endsWith('.tar.gz'));
  assert.equal(archives.length, 1, 'Expected one pinned Chromium FFmpeg archive');
  const archive = archives[0];
  zip.addFile(join(vendor, archive), archive, { ...zipOptions, compress: false });
  const prefix = archive.slice(0, -'.tar.gz'.length);
  const notices = ['COPYING.LGPLv2.1', 'CREDITS', 'CREDITS.chromium', 'LICENSE.md', 'README.chromium'];
  execFileSync('tar', ['-xf', join(vendor, archive), '-C', destination, ...notices.map(name => prefix + '/' + name)]);
  zip.addFile(join(vendor, 'FFmpeg-SOURCE.txt'), 'FFmpeg-SOURCE.txt', zipOptions);
  for (const file of readdirSync(join(vendor, 'ffmpeg-patches'))) {
    zip.addFile(join(vendor, 'ffmpeg-patches', file), 'ffmpeg-patches/' + file, zipOptions);
  }
}

function stagePackages(stage, destination, zip) {
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path) continue;
    const name = path.split('node_modules/').pop();
    const build = pkg.dev && bundledBuildPackages.has(name);
    if (pkg.dev && !build) continue;
    const dir = join(build ? root : stage, path);
    if (!existsSync(dir) && pkg.optional) continue;
    const installed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    assert.equal(installed.version, pkg.version, 'Version of ' + path);
    archivePackage(zip, dir, path, destination, zipOptions);
  }
  for (const dir of ['src/renderer/components/ui', 'src/renderer/assets/agents', 'src/renderer/island/ltc']) {
    for (const file of readdirSync(join(root, dir))) zip.addFile(join(root, dir, file), dir + '/' + file, zipOptions);
  }
  zip.addFile(join(root, 'src/renderer/theme.css'), 'src/renderer/theme.css', zipOptions);
  zip.addFile(join(root, 'package-lock.json'), 'package-lock.json', zipOptions);
}

async function stageThirdParty(stage, target) {
  checkNotice();
  const { version, updateBaseUrl } = JSON.parse(readFileSync(join(stage, 'dist/node/desktop/release.json'), 'utf8'));
  const destination = join(stage, 'third-party');
  const attachments = join(stage, 'release-sources');
  mkdirSync(attachments);
  const arch = target.split('-')[1];
  const nativePackage = target === 'win-x64' ? 'sharp-win32-x64' : 'sharp-libvips-darwin-' + arch;
  const versions = JSON.parse(readFileSync(join(stage, 'node_modules/@img', nativePackage, 'versions.json'), 'utf8'));
  assert.deepEqual(versions, require('../vendor/sharp-libvips/versions.json'), 'Update the libvips inventory and corresponding sources');
  if (target === 'win-x64') {
    const nsis = join(destination, 'nsis');
    cpSync(join(root, 'vendor/nsis'), nsis, { recursive: true });
    const pluginNotice = execFileSync('tar', ['-xOf', join(nsis, 'sources/nsis7z-19.00.tar.gz'), 'Contrib/nsis7z/DOC/nsis7z.txt']);
    writeFileSync(join(nsis, 'nsis7z-upstream.txt'), pluginNotice);
    cpSync(join(root, 'vendor/ffmpeg/COPYING.LGPLv2.1'), join(nsis, 'COPYING.LGPLv2.1'));
  }
  const native = new ZipFile();
  await stageLibvips(stage, join(destination, 'sharp-libvips'), native, target === 'win-x64' ? 'win32' : 'darwin');
  await stageRustNotices(join(destination, 'sharp-libvips'), target);
  const electron = new ZipFile();
  stageElectron(join(destination, 'electron'), electron);
  const npm = new ZipFile();
  stagePackages(stage, join(destination, 'npm'), npm);
  await stageOpenCascade(stage, destination, npm, zipOptions);
  const entries = [];
  for (const [name, archive] of [['sharp-libvips', native], ['electron-ffmpeg', electron], ['npm-' + target, npm]]) {
    entries.push(await writeArchive(archive, attachments, 'PopAct-' + version + '-sources-' + name + '.zip'));
  }
  const source = await studioSourceRecord(join(root, 'src'));
  const access = [
    'PopAct ' + version + ' / ' + target,
    'PopAct src/\nSHA-256: ' + source.sha256 + '\nFiles: ' + source.fileCount,
    'Download the following source attachments alongside the installer in the same versioned Release.',
    'Offline distributions: obtain these files from the accompanying release media.',
    'The separate video-export FFmpeg sources are installed under app/dist/node/desktop/ffmpeg.',
    sourceAccess,
    rustAccess,
    cadAccess,
    ...entries.map(({ name, sha256, fileCount }) => name + '\nSHA-256: ' + sha256 + '\nFiles: ' + fileCount +
      (updateBaseUrl ? '\n' + new URL(version + '/' + name, updateBaseUrl).href : ''))
  ];
  writeFileSync(join(destination, 'SOURCE-ACCESS.txt'), access.join('\n\n') + '\n');
}

stageThirdParty(...process.argv.slice(2)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
