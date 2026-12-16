const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');
const { ZipFile } = require('yazl');
const { copySourceAttachments } = require('../code-builder/client-package.js');
const { studioSourceRecord } = require('../scripts/source-integrity.cjs');
const { verifySourceNotices } = require('../scripts/verify-release-sources.cjs');

test('package downloads retry a dropped connection, use the mirror and share verified bytes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-source-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('reviewed archive bytes');
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    if (request.url === '/upstream') {
      response.destroy();
      return;
    }
    response.end(bytes);
  });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await listening;

  const base = 'http://127.0.0.1:' + server.address().port;
  const file = 'source.tar.xz';
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const input = { file, sha256, url: base + '/upstream', fallbackUrl: base + '/mirror' };
  const script = 'require(process.argv[1]).downloadPackageSource(JSON.parse(process.argv[2])).catch(error => {' +
    'console.error(error.message); process.exitCode = 1; });';
  const run = source => promisify(execFile)(process.execPath,
    ['-e', script, require.resolve('../scripts/download-package-source.cjs'), JSON.stringify(source)],
    { timeout: 15000, env: { ...process.env, STUDIO_PACKAGE_SOURCE_DOWNLOADS: directory } });

  await run(input);
  assert.deepEqual(requests, ['/upstream', '/upstream', '/upstream', '/mirror']);
  const cached = sha256 + '-' + file;
  assert.deepEqual(await readFile(join(directory, cached)), bytes);
  await run(input);
  assert.equal(requests.length, 4, 'The next architecture should reuse the verified source without network access');
  await writeFile(join(directory, cached), 'corrupted cache');
  await assert.rejects(run(input), /Source checksum for source\.tar\.xz/);

  await assert.rejects(run({ ...input, file: 'other.tar.xz', sha256: '0'.repeat(64), url: base + '/mirror' }),
    /Source checksum for other\.tar\.xz/);
  assert.deepEqual(await readdir(directory), [cached], 'A failed checksum should leave no partial or cached download');
});

test('UPMS stages shared source ZIPs once and rejects a mismatched attachment', async t => {
  const output = await mkdtemp(join(tmpdir(), 'studio-upms-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const source = join(output, 'source');
  const release = join(output, 'release');
  await Promise.all([mkdir(source), mkdir(release)]);
  const name = 'shared.zip';
  const bytes = Buffer.from('shared source');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(source, name), bytes);
  const attachments = new Map();
  const records = [{ name, sha256 }];
  await copySourceAttachments(source, release, records, attachments);
  assert.deepEqual(await readFile(join(release, name)), bytes);
  await rm(join(source, name));
  await copySourceAttachments(source, release, records, attachments);
  assert.deepEqual([...attachments.values()], [{ file: name, sha256 }]);

  await writeFile(join(source, 'bad.zip'), 'mismatched source');
  await assert.rejects(copySourceAttachments(source, release, [{ name: 'bad.zip', sha256 }], attachments),
    /Source attachment checksum mismatch: bad.zip/);
  assert.deepEqual(await readdir(release), [name], 'A mismatched ZIP must leave no release file or temporary copy');
});

test('the delivery directory must match the notices packaged for this build and platform', async t => {
  const output = await mkdtemp(join(tmpdir(), 'studio-release-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const version = '0.1.0-20261207.0100';
  const delivery = join(output, 'updates', version);
  const noticeDir = join(output, 'win-unpacked/resources/third-party');
  const src = join(output, 'src');
  for (const dir of [delivery, noticeDir, src]) await mkdir(dir, { recursive: true });
  await writeFile(join(src, 'sample.ts'), 'export const value = 1;');
  const source = await studioSourceRecord(src);
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from('sample'), 'sample.ts');
  zip.end();
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const names = ['sharp-libvips', 'electron-ffmpeg', 'npm-win-x64'].map(component =>
    'PopAct-' + version + '-sources-' + component + '-' + hash.slice(0, 16) + '.zip');
  for (const name of names) await writeFile(join(delivery, name), bytes);
  const header = 'PopAct ' + version + ' / win-x64';
  const oldRecords = names.map(name => name + '\nSHA-256: ' + hash);
  const sourceBlock = 'PopAct src/\nSHA-256: ' + source.sha256 + '\nFiles: 1';
  const blocks = [header, sourceBlock, ...oldRecords.map(record => record + '\nFiles: 1')];
  const notice = join(noticeDir, 'SOURCE-ACCESS.txt');
  const inspect = (_, target) => {
    const dir = target === 'win-x64' ? noticeDir : join(output, target === 'mac-x64' ? 'mac' : target,
      'PopAct.app/Contents/Resources/third-party');
    return readFile(join(dir, 'SOURCE-ACCESS.txt'), 'utf8');
  };
  const verify = async sourceDir => verifySourceNotices(delivery, ['win-x64'],
    sourceDir ? await studioSourceRecord(sourceDir) : undefined, inspect);
  await writeFile(notice, [header, ...oldRecords].join('\n\n'));
  assert.equal(await verify(), 3);
  await writeFile(notice, blocks.join('\r\n\r\n'));
  const cache = join(src, '__pycache__');
  await mkdir(cache);
  await writeFile(join(cache, 'sample.cpython-312.pyc'), 'generated bytecode');
  await writeFile(join(src, 'sample.pyc'), 'legacy bytecode cache');
  assert.equal(await verify(src), 3);
  for (const [target, platformDir] of [['mac-x64', 'mac'], ['mac-arm64', 'mac-arm64']]) {
    const macDir = join(output, platformDir, 'PopAct.app/Contents/Resources/third-party');
    await mkdir(macDir, { recursive: true });
    await writeFile(join(macDir, 'SOURCE-ACCESS.txt'), blocks.join('\n\n').replaceAll('win-x64', target));
    await writeFile(join(delivery, names[2].replace('win-x64', target)), bytes);
  }
  assert.equal(await verifySourceNotices(delivery, ['win-x64', 'mac-x64', 'mac-arm64'], undefined, inspect), 5);
  await rename(join(src, 'sample.ts'), join(src, 'renamed.ts'));
  await assert.rejects(verify(src), /PopAct source does not match/);
  await writeFile(notice, blocks.slice(0, -1).join('\n\n'));
  await assert.rejects(verify(), /Missing source record.*npm-win-x64/);
  await writeFile(notice, blocks.join('\n\n').replace('win-x64\n', 'mac-x64\n'));
  await assert.rejects(verify(), /Expected source notice/);
  await writeFile(notice, blocks.join('\n\n').replace(/Files: 1$/, 'Files: 2'));
  await assert.rejects(verify(), /Source notice does not match/);
  await writeFile(notice, blocks.join('\n\n'));
  await writeFile(join(delivery, names[2]), 'corrupt');
  await assert.rejects(verify(), /SHA-256 mismatch/);
  await rm(join(delivery, names[2]));
  await assert.rejects(verify(), { code: 'ENOENT' });
});

test('installer inspection finds removed components and nested copies of libvips', async t => {
  const { inspectLibraries } = require('../scripts/inspect-release-installer.cjs');
  const root = await mkdtemp(join(tmpdir(), 'studio-libraries-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const check = () => inspectLibraries(root, root, 'win-x64');
  await writeFile(join(root, 'SpiderBanner.tar.gz'), 'archived source');
  await assert.rejects(check(), /Removed installer component.*SpiderBanner/);
  await rm(join(root, 'SpiderBanner.tar.gz'));
  for (const parent of ['node_modules', 'node_modules/sharp/node_modules']) {
    const lib = join(root, parent, '@img/sharp-win32-x64/lib');
    await mkdir(lib, { recursive: true });
    await writeFile(join(lib, 'libvips-42.dll'), '');
  }
  await assert.rejects(check(), /Expected exactly one libvips package/);
});

test('the libvips archive must contain the bytes of every declared build input', async t => {
  const { verifyLibvipsArchive } = require('../scripts/verify-release-sources.cjs');
  const directory = await mkdtemp(join(tmpdir(), 'studio-materials-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'sources.zip');
  const content = Buffer.from('source');
  const sha256 = createHash('sha256').update(content).digest('hex');
  const native = { documents: {}, inputs: [{ file: 'build.tar.gz', sha256 }], versions: { vips: '8.18.8' } };
  async function archive(material) {
    const zip = new ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(native.inputs)), 'sources.json');
    zip.addBuffer(Buffer.from(JSON.stringify(native.versions)), 'versions.json');
    if (material) zip.addBuffer(material, 'sources/build.tar.gz');
    zip.end();
    await writeFile(file, zip.outputStream);
  }
  await archive(content);
  await verifyLibvipsArchive(file, native);
  await archive();
  await assert.rejects(verifyLibvipsArchive(file, native), /Missing libvips materials.*build.tar.gz/);
  await archive(Buffer.from('other'));
  await assert.rejects(verifyLibvipsArchive(file, native), /Source checksum/);
});

test('CSS parser delivery uses the versions and registry checksums in the librsvg lock', async () => {
  const { checkCssparserLock, crates, sourceAccess } = require('../scripts/cssparser-sources.cjs');
  const vendor = join(__dirname, '../vendor/sharp-libvips/sources');
  const entries = [];
  for (const crate of crates) {
    const bytes = await readFile(join(vendor, crate.file));
    const checksum = createHash('sha256').update(bytes).digest('hex');
    entries.push(['[[package]]', 'name = "' + crate.crate + '"', 'version = "' + crate.version + '"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"', 'checksum = "' + checksum + '"'].join('\n'));
    assert.ok(sourceAccess.split('\n').includes('sources/' + crate.file), 'Offline source path for ' + crate.crate);
  }
  const lock = entries.join('\n\n');
  checkCssparserLock(lock);
  assert.throws(() => checkCssparserLock(lock.replace(crates[0].sha256, 'wrong')), /Cargo.lock source for cssparser/);
  assert.throws(() => checkCssparserLock(lock.replace('version = "0.37.0"', 'version = "0.38.0"')), /Cargo.lock source/);
  assert.throws(() => checkCssparserLock(entries.slice(1).join('\n')), /missing Cargo.lock entry for cssparser/);
  assert.throws(() => checkCssparserLock(lock + '\n' + entries[0]), /Ambiguous.*cssparser/);
});

test('installed librsvg notices retain the original rctree grant and match the target', async t => {
  const { checkInstalledRust, stageRustNotices } = require('../scripts/librsvg-rust.cjs');
  const root = await mkdtemp(join(tmpdir(), 'studio-rust-notices-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await stageRustNotices(root, 'mac-arm64');
  await checkInstalledRust(root, 'mac-arm64');
  await assert.rejects(checkInstalledRust(root, 'mac-x64'), /Installed Rust notice/);
  const path = join(root, 'librsvg-rust/rctree-LICENSE.txt');
  const license = await readFile(path, 'utf8');
  for (const author of ['Simon Sapin', 'Yevhenii Reizner']) {
    assert.ok(license.includes(author), 'Original rctree author ' + author);
    await writeFile(path, license.replace(author, ''));
    await assert.rejects(checkInstalledRust(root, 'mac-arm64'), /Installed rctree-LICENSE/);
  }
});

test('the librsvg source bundle rejects a missing transitive crate', async () => {
  const { buffer } = require('node:stream/consumers');
  const { fromBufferPromise } = require('yauzl');
  const { bundle, checkRustBundle } = require('../scripts/librsvg-rust.cjs');
  const zip = await fromBufferPromise(await readFile(join(__dirname, '../vendor/sharp-libvips/sources', bundle)));
  const copy = new ZipFile();
  const bytes = buffer(copy.outputStream);
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== 'crates/rctree-0.6.0.crate') {
        copy.addBuffer(await buffer(await zip.openReadStreamPromise(entry)), entry.fileName, { compress: false });
      }
    }
  } finally {
    zip.close();
    copy.end();
  }
  await assert.rejects(checkRustBundle(await bytes), /Missing librsvg Rust materials: crates\/rctree-0\.6\.0\.crate/);
});
