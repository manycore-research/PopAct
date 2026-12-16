const { fileSha256, studioSourceRecord } = require('./source-integrity.cjs');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readdir } = require('node:fs/promises');
const { checkRustBundle, bundle } = require('./librsvg-rust.cjs');
const { buffer, json } = require('node:stream/consumers');
const { inspectInstaller } = require('./inspect-release-installer.cjs');
const { targets: platforms, installerFilename } = require('./update-feed.cjs');
const { basename, join, resolve } = require('node:path');
const { parseArgs } = require('node:util');
const { verifyOpenCascadeArchive } = require('./opencascade-sources.cjs');
const { openPromise } = require('yauzl');

function readIntegrity(block, requireCount) {
  const [name, hashLine, countLine = ''] = block.split('\n');
  const sha256 = /^SHA-256: ([a-f0-9]{64})$/.exec(hashLine)?.[1];
  if (!sha256) throw new Error('Invalid SHA-256 for ' + name);
  // Older notices list only the hash and an optional download URL.
  let fileCount;
  if (requireCount || countLine.startsWith('Files:')) {
    fileCount = Number(/^Files: ([1-9]\d*)$/.exec(countLine)?.[1]);
    if (!Number.isSafeInteger(fileCount)) throw new Error('Invalid file count for ' + name);
  }
  return { name, sha256, fileCount };
}

function readSourceRecords(text, version, target) {
  const [header, ...blocks] = text.trim().replaceAll('\r\n', '\n').split(/\n\n+/);
  if (header !== 'PopAct ' + version + ' / ' + target) {
    throw new Error('Expected source notice for ' + version + ' / ' + target + ', found ' + header);
  }
  const sourceBlock = blocks.find(block => block.startsWith('PopAct src/\n'));
  const source = sourceBlock ? readIntegrity(sourceBlock, true) : undefined;
  const components = new Set(['sharp-libvips', 'electron-ffmpeg', 'npm-' + target]);
  const records = [];
  for (const block of blocks.filter(block => block.startsWith('PopAct-'))) {
    const record = readIntegrity(block, Boolean(source));
    const component = [...components].find(kind =>
      record.name === 'PopAct-' + version + '-sources-' + kind + '-' + record.sha256.slice(0, 16) + '.zip');
    if (!component) throw new Error('Unexpected source attachment for ' + target + ': ' + record.name);
    components.delete(component);
    records.push(record);
  }
  if (components.size) throw new Error('Missing source record for ' + target + ': ' + [...components].join(', '));
  return { records, source };
}

async function verifyArchive(directory, record, verified) {
  let actual = verified.get(record.name);
  if (!actual) {
    const file = join(directory, record.name);
    const sha256 = await fileSha256(file);
    if (sha256 !== record.sha256) throw new Error('SHA-256 mismatch for ' + file);
    const zip = await openPromise(file);
    actual = { sha256, fileCount: zip.entryCount };
    zip.close();
    verified.set(record.name, actual);
  }
  if (actual.sha256 !== record.sha256 || !actual.fileCount ||
      (record.fileCount !== undefined && actual.fileCount !== record.fileCount)) {
    throw new Error('Source notice does not match ' + record.name);
  }
}

async function verifyLibvipsArchive(file, native) {
  const expected = new Map(native.inputs.map(input => ['sources/' + input.file, input]));
  assert.equal(expected.size, native.inputs.length, 'Duplicate material in libvips manifest');
  for (const [name, sha256] of Object.entries(native.documents)) expected.set(name, { sha256 });
  const zip = await openPromise(file);
  const metadata = new Set(['versions.json', 'sources.json']);
  try {
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName;
      if (metadata.delete(path)) {
        const installed = path === 'versions.json' ? native.versions : native.inputs;
        assert.deepEqual(await json(await zip.openReadStreamPromise(entry)), installed, path + ' in ' + file);
      } else {
        const input = expected.get(path);
        assert.ok(input, 'Unexpected or duplicate libvips material: ' + path);
        const hash = createHash('sha256');
        const stream = await zip.openReadStreamPromise(entry);
        if (path === 'sources/' + bundle) {
          const bytes = await buffer(stream);
          hash.update(bytes);
          await checkRustBundle(bytes);
        } else {
          for await (const chunk of stream) hash.update(chunk);
        }
        assert.equal(hash.digest('hex'), input.sha256, 'Source checksum for ' + path);
        expected.delete(path);
      }
    }
  } finally {
    zip.close();
  }
  assert.equal(metadata.size + expected.size, 0, 'Missing libvips materials: ' + [...metadata, ...expected.keys()].join(', '));
}

async function verifyNpmNotices(file, installed) {
  const pyodide = require('../package-lock.json').packages['node_modules/pyodide'];
  // The LICENSE in the @adobe/spz 0.3.1 npm tarball matches its upstream gitHead.
  const spzLicense = 'd2b852220d1043148f523c4154e8bf7d9c5e419aede33b4c94115cfc457e4714';
  const expected = new Map([['node_modules/@adobe/spz/LICENSE', spzLicense]]);
  for (const name of ['Pyodide-LICENSE.txt', 'CPython-LICENSE.txt', 'SOURCE-NOTICE.txt']) {
    const path = join(__dirname, '../vendor/pyodide', pyodide.version, name);
    expected.set('node_modules/pyodide/' + name, await fileSha256(path));
  }
  const zip = await openPromise(file);
  const seen = new Set();
  try {
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName;
      if (!expected.has(path)) continue;
      assert.ok(!seen.has(path), 'Duplicate npm license material in source ZIP: ' + path);
      seen.add(path);
      const bytes = await buffer(await zip.openReadStreamPromise(entry));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.get(path),
        'Original npm license material in source ZIP: ' + path);
      const name = path.slice('node_modules/'.length, path.lastIndexOf('/'));
      const sections = installed.get(name).replaceAll('\r\n', '\n');
      const material = bytes.toString('utf8').replaceAll('\r\n', '\n').trim();
      assert.ok(('\n\n' + sections + '\n').includes('\n\n' + path + '\n' + material + '\n\n'),
        'Original npm license material in installer notices: ' + path);
    }
  } finally {
    zip.close();
  }
  const missing = [...expected.keys()].filter(path => !seen.has(path));
  assert.equal(missing.length, 0, 'Missing npm license material in source ZIP: ' + missing.join(', '));
}

async function verifySourceNotices(directory, targets, expectedSource, inspect) {
  const version = basename(resolve(directory));
  let source = expectedSource;
  const verified = new Map();
  for (const updateTarget of targets) {
    const target = updateTarget.replace(/^beta-/, '');
    if (!Object.hasOwn(platforms, target)) throw new Error('Unknown release target: ' + target);
    const notice = await inspect(version, updateTarget);
    const manifest = readSourceRecords(notice, version, target);
    if (!expectedSource && !verified.size) source = manifest.source;
    if (source?.sha256 !== manifest.source?.sha256 || source?.fileCount !== manifest.source?.fileCount) {
      throw new Error('PopAct source does not match the ' + target + ' notice for ' + version);
    }
    for (const record of manifest.records) await verifyArchive(directory, record, verified);
  }
  if (targets.length === Object.keys(platforms).length) {
    assert.equal(verified.size, 5, 'Expected two common and three platform-specific source archives');
    const files = (await readdir(directory)).filter(name => name.endsWith('.zip')).sort();
    assert.deepEqual(files, [...verified.keys()].sort(), 'Source ZIP inventory in the delivery directory');
  }
  return verified.size;
}

async function verifyReleaseSources(directory, output = directory, targets, expectedSource) {
  if (!targets) {
    const files = await readdir(output);
    const version = basename(resolve(directory));
    const beta = files.includes(installerFilename(version, 'beta-win-x64')) && !files.includes(installerFilename(version, 'win-x64'));
    targets = Object.keys(platforms).map(target => beta ? 'beta-' + target : target);
  }
  return verifySourceNotices(directory, targets, expectedSource, async (version, target) => {
    const { notice, native, cad, npmNotices } = await inspectInstaller(output, version, target);
    const { records } = readSourceRecords(notice, version, target.replace(/^beta-/, ''));
    const libvips = records.find(record => record.name.includes('-sources-sharp-libvips-'));
    await verifyLibvipsArchive(join(directory, libvips.name), native);
    const npm = records.find(record => record.name.includes('-sources-npm-'));
    const npmArchive = join(directory, npm.name);
    await verifyOpenCascadeArchive(npmArchive, cad);
    await verifyNpmNotices(npmArchive, npmNotices);
    console.log(target + ' libvips ' + native.versions.vips + ' (' + native.inputs.length + ' source and build inputs): ' + native.libraries.join(', '));
    return notice;
  });
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { output: { type: 'string' }, target: { type: 'string' }, source: { type: 'string' } }
  });
  if (positionals.length !== 1) throw new Error('Expected a full-version source directory, with optional --output, --target and --source');
  const directory = resolve(positionals[0]);
  const source = values.source ? await studioSourceRecord(values.source) : undefined;
  const count = await verifyReleaseSources(directory, values.output ?? directory,
    values.target ? [values.target] : undefined, source);
  console.log('Verified ' + count + ' source archives for ' + basename(directory));
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { readSourceRecords, verifyReleaseSources, verifySourceNotices, verifyLibvipsArchive, verifyNpmNotices };
