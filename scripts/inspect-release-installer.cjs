const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtemp, mkdir, readFile, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join, relative, resolve, sep } = require('node:path');
const { getPath7za } = require('app-builder-lib/out/toolsets/7zip');
const { downloadPackageSource } = require('./download-package-source.cjs');
const { fileSha256 } = require('./source-integrity.cjs');
const { checkInstalledRust, rustAccess } = require('./librsvg-rust.cjs');
const { checkCssparserLibrary, crates, sourceAccess } = require('./cssparser-sources.cjs');
const { matchesArchitecture } = require('./ffmpeg/stage.cjs');
const ffmpegManifest = require('./ffmpeg/manifest.json');
const { inspectOpenCascade, sourceAccess: cadAccess } = require('./opencascade-sources.cjs');
const { installerFilename } = require('./update-feed.cjs');
const { checkPublicName, checkPublicTree } = require('./check-public-distribution.cjs');
const nsis7z = require('../vendor/nsis/nsis7z-provenance.json');

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function walk(directory, visit) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    visit(entry, path);
    if (entry.isDirectory()) await walk(path, visit);
  }
}

const forbidden = /^(?:SpiderBanner(?:\.dll|\.tar\.gz|\.txt)?|WinShell\.dll|nsProcess\.dll)$/i;

function rejectRemoved(entry, path) {
  checkPublicName(entry.name, path);
  if (forbidden.test(entry.name)) throw new Error('Removed installer component found: ' + path);
}

async function findLibraries(root, target) {
  const groups = new Map();
  await walk(root, (entry, path) => {
    rejectRemoved(entry, path);
    if (!/^libvips.*(?:\.dll|\.dylib|\.so(?:\.\d+)*)$/i.test(entry.name)) return;
    if (!entry.isFile()) throw new Error('Unexpected libvips file type: ' + path);
    const pkg = dirname(dirname(path));
    if (!groups.has(pkg)) groups.set(pkg, []);
    groups.get(pkg).push(path);
  });
  assert.equal(groups.size, 1, 'Expected exactly one libvips package in ' + target + ': ' + [...groups.keys()].join(', '));
  return groups.entries().next().value;
}

async function inspectLibraries(root, resources, target) {
  const [pkg, files] = await findLibraries(root, target);
  const [os, arch] = target.split('-');
  const sharp = await readJson(join(resources, 'app/node_modules/sharp/package.json'));
  const material = join(resources, 'third-party/sharp-libvips');
  const versions = await readJson(join(material, 'versions.json'));
  const inputs = await readJson(join(material, 'sources.json'));
  assert.deepEqual(inputs, require('../vendor/sharp-libvips/sources.json'), 'Unreviewed libvips build inputs in ' + target);
  assert.deepEqual(versions, require('../vendor/sharp-libvips/versions.json'), 'Unreviewed libvips versions in ' + target);
  const platform = os === 'mac' ? 'darwin' : 'win32';
  const sources = inputs.filter(input => input.component && (!input.platform || input.platform === platform));
  const components = Object.fromEntries(sources.map(input => [input.component, input.version]));
  assert.equal(sources.length, Object.keys(components).length, 'Duplicate component source for ' + target);
  assert.deepEqual(components, versions, 'Source coverage of libvips components in ' + target);
  const legal = require('../vendor/sharp-libvips/notice-files.json');
  for (const input of sources) {
    for (const notice of legal[input.file]) assert.ok((await readFile(join(material, notice))).length, 'Empty notice: ' + notice);
  }
  const macPackage = '@img/sharp-libvips-darwin-' + arch;
  const nativePackage = os === 'mac' ? macPackage : '@img/sharp-win32-x64';
  const recipeVersion = sharp.optionalDependencies['@img/sharp-libvips-darwin-arm64'];
  for (const file of ['vips-' + versions.vips + '.tar.xz', 'sharp-libvips-' + recipeVersion + '.tar.gz',
    'build-win64-mxe-' + versions.vips + '.tar.gz']) {
    assert.ok(inputs.some(input => input.file === file), 'Missing matching source or build recipe: ' + file);
  }
  const libraries = [];
  const native = await readJson(join(pkg, 'package.json'));
  assert.equal(native.name, nativePackage, 'Unexpected native package in ' + pkg);
  assert.equal(native.version, sharp.optionalDependencies[nativePackage], 'Native package version in ' + pkg);
  assert.deepEqual(await readJson(join(pkg, 'versions.json')), versions, 'Uncovered libvips component versions in ' + pkg);
  const expected = os === 'mac' ? ['libvips-cpp.' + versions.vips + '.dylib'] :
    ['libvips-42.dll', 'libvips-cpp-' + versions.vips + '.dll'];
  assert.deepEqual(files.map(file => basename(file)).sort(), expected.sort(), 'Uncovered libvips libraries in ' + pkg);
  for (const file of files) {
    const bytes = await readFile(file);
    assert.ok(matchesArchitecture(bytes, target), 'Incorrect binary format or architecture: ' + file);
    assert.ok(bytes.includes(Buffer.from(versions.vips)), 'Missing libvips version in ' + file);
    if (os === 'mac' || basename(file) === 'libvips-42.dll') checkCssparserLibrary(target, native, bytes);
    libraries.push(relative(resources, file).split(sep).join('/'));
  }
  const documents = {};
  for (const name of ['COPYING', 'COPYING.LESSER', 'MPL-2.0.txt', 'THIRD-PARTY-NOTICES.md']) {
    documents[name] = await fileSha256(join(material, name));
  }
  await checkInstalledRust(material, target);
  const cssNotice = 'CSSPARSER-NOTICE.txt';
  documents[cssNotice] = await fileSha256(join(material, cssNotice));
  assert.equal(documents[cssNotice], await fileSha256(join(__dirname, '../vendor/sharp-libvips', cssNotice)),
    'CSS parser source and license notice in ' + target);
  assert.equal(documents['MPL-2.0.txt'], await fileSha256(join(__dirname, '../vendor/sharp-libvips/MPL-2.0.txt')),
    'Full MPL-2.0 text in ' + target);
  for (const crate of crates) {
    assert.equal(legal[crate.file].length, 1, 'Expected one original file notice for ' + crate.file);
    assert.equal(await fileSha256(join(material, legal[crate.file][0])), crate.noticeSha256,
      'Original MPL-2.0 notice from ' + crate.file);
  }
  const notice = await readFile(join(resources, 'app/NOTICE'), 'utf8');
  assert.ok(notice.includes('sharp ' + sharp.version) && notice.includes('libvips ' + versions.vips),
    'NOTICE must identify the shipped sharp and libvips in ' + target);
  return { versions, inputs, libraries, documents };
}

async function getInstallerExtractor(work) {
  const seven = await getPath7za();
  if (process.platform !== 'win32') return seven;
  const formats = execFileSync(seven, ['i'], { encoding: 'utf8' });
  if (/\bNsis\s+nsis\b/i.test(formats)) return seven;

  // The Windows builder ships standalone 7za, which can read 7z payloads but lacks the NSIS handler.
  const installer = await downloadPackageSource({
    file: '7z2606.exe',
    url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606.exe',
    fallbackUrl: 'https://www.7-zip.org/a/7z2606.exe',
    sha256: '5e38f80c3752de43887e7a99ad10668c14bf64dcc929a636510b54616ea7dec7'
  }, work);
  execFileSync(seven, ['x', '-t7z', '-y', '-o' + work, installer, '7z.exe', '7z.dll']);
  return join(work, '7z.exe');
}

async function inspectVideoEncoder(directory, target) {
  const binary = await readFile(join(directory, target === 'win-x64' ? 'ffmpeg.exe' : 'ffmpeg'));
  assert.ok(matchesArchitecture(binary, target), 'FFmpeg architecture for ' + target);
  for (const feature of ['gpl', 'version3', 'nonfree']) {
    assert.ok(binary.includes('--disable-' + feature) && !binary.includes('--enable-' + feature),
      'Unexpected FFmpeg configuration for ' + feature + ' on ' + target);
  }
  const vendor = join(__dirname, '../vendor/ffmpeg');
  const { sources, notices } = ffmpegManifest.targets[target];
  for (const file of sources) {
    assert.equal(await fileSha256(join(directory, file)), ffmpegManifest.sources[file], 'FFmpeg source: ' + file);
  }
  for (const file of ['NOTICE.txt', 'COPYING.LGPLv2.1', 'FFmpeg-LICENSE.md', ...notices]) {
    const original = notices.includes(file) ? join(vendor, target, file) : join(vendor, file);
    assert.equal(await fileSha256(join(directory, file)), await fileSha256(original), 'FFmpeg notice: ' + file);
  }
  assert.equal(await fileSha256(join(directory, 'build.sh')), await fileSha256(join(__dirname, 'ffmpeg/build.sh')),
    'FFmpeg rebuild script for ' + target);
}

async function inspectInstaller(directory, version, updateTarget) {
  const target = updateTarget.replace(/^beta-/, '');
  const artifact = resolve(directory, installerFilename(version ?? require('../package.json').version, updateTarget));
  const work = await mkdtemp(join(tmpdir(), 'studio-inspect-'));
  let mount;
  try {
    let root, resources;
    if (target === 'win-x64') {
      const seven = await getInstallerExtractor(work);
      const extract = (type, file, to, ...filters) => execFileSync(seven, ['x', '-t' + type, '-bd', '-y', '-o' + to, ...filters, file],
        { stdio: ['ignore', 'ignore', 'pipe'] });
      const plugin = '$PLUGINSDIR/nsis7z.dll';
      // Verify the embedded plug-in directly so inspection does not depend on a temporary DLL.
      const pluginBytes = execFileSync(seven, ['x', '-tnsis', '-so', '-i!' + plugin, artifact]);
      assert.ok(pluginBytes.length, 'NSIS installer is missing the embedded ' + plugin);
      assert.equal(createHash('sha256').update(pluginBytes).digest('hex'), nsis7z.binary.sha256,
        'NSIS installer plug-in must match the reviewed nsis7z.dll from ' + nsis7z.binary.path);
      const outer = join(work, 'installer');
      extract('nsis', artifact, outer, '-x!' + plugin);
      await walk(outer, rejectRemoved);
      const uninstaller = join(work, 'uninstaller');
      extract('nsis', join(outer, '$R0', 'Uninstall PopAct.exe'), uninstaller);
      await walk(uninstaller, rejectRemoved);
      root = join(work, 'app');
      extract('7z', join(outer, '$PLUGINSDIR', 'app-64.7z'), root);
      resources = join(root, 'resources');
    } else {
      root = join(work, 'volume');
      await mkdir(root);
      execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', root, artifact], { stdio: 'pipe' });
      mount = root;
      resources = join(root, 'PopAct.app/Contents/Resources');
    }
    checkPublicTree(join(resources, 'app/dist'));
    await inspectVideoEncoder(join(resources, 'app/dist/node/desktop/ffmpeg'), target);
    const release = await readJson(join(resources, 'app/dist/node/desktop/release.json'));
    if (version !== undefined) assert.equal(release.version, version, 'Build version in ' + artifact);
    const notice = await readFile(join(resources, 'third-party/SOURCE-ACCESS.txt'), 'utf8');
    assert.ok(notice.replaceAll('\r\n', '\n').split('\n\n').includes(sourceAccess), 'Missing CSS parser source directions in ' + target);
    assert.ok(notice.replaceAll('\r\n', '\n').split('\n\n').includes(rustAccess), 'Missing librsvg Rust source directions in ' + target);
    for (const file of ['LICENSE', 'NOTICE', 'SECURITY.md', 'CHANGELOG.md']) {
      assert.equal(await fileSha256(join(resources, 'app', file)), await fileSha256(join(__dirname, '..', file)),
        'Packaged release document differs from the build input: ' + file);
    }
    if (target === 'win-x64') {
      const nsis = join(resources, 'third-party/nsis');
      const vendor = join(__dirname, '../vendor/nsis');
      assert.deepEqual(await readJson(join(nsis, 'nsis7z-provenance.json')), nsis7z, 'Windows nsis7z provenance');
      for (const [file, sha256] of Object.entries(nsis7z.sources)) {
        assert.equal(await fileSha256(join(nsis, file)), sha256, 'Source archive for the reviewed nsis7z.dll: ' + file);
      }
      const sdkNotice = 'nsis7z-LICENSE.txt';
      assert.equal(await fileSha256(join(nsis, sdkNotice)), await fileSha256(join(vendor, sdkNotice)), 'LZMA SDK notice');
      const original = execFileSync('tar', ['-xOf', join(nsis, 'sources/nsis7z-19.00.tar.gz'), 'Contrib/nsis7z/DOC/nsis7z.txt']);
      assert.deepEqual(await readFile(join(nsis, 'nsis7z-upstream.txt')), original, 'Original nsis7z plug-in notice');
      assert.equal(await fileSha256(join(nsis, 'COPYING.LGPLv2.1')), await fileSha256(join(__dirname, '../vendor/ffmpeg/COPYING.LGPLv2.1')),
        'Windows installer LGPL text');
    }
    assert.ok(notice.replaceAll('\r\n', '\n').split('\n\n').includes(cadAccess),
      'Missing OpenCascade.js source directions in ' + target);
    const native = await inspectLibraries(root, resources, target);
    const cad = await inspectOpenCascade(resources);
    const npmNotices = new Map();
    for (const name of ['@adobe/spz', 'pyodide']) {
      npmNotices.set(name, await readFile(join(resources, 'third-party/npm/packages', name, 'NOTICES.txt'), 'utf8'));
    }
    return { notice, native, release, cad, npmNotices };
  } finally {
    if (mount) execFileSync('hdiutil', ['detach', mount], { stdio: 'pipe' });
    await rm(work, { recursive: true, force: true });
  }
}

module.exports = { inspectInstaller, inspectLibraries };
