const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { copyFileSync, existsSync, mkdirSync, writeFileSync } = require('node:fs');
const { readFile, readdir } = require('node:fs/promises');
const { basename, join, resolve } = require('node:path');
const { buffer } = require('node:stream/consumers');
const { openPromise } = require('yauzl');
const { fileSha256 } = require('./source-integrity.cjs');

const vendor = join(__dirname, '../vendor/opencascadejs');
const manifest = require('../vendor/opencascadejs/sources.json');
const sourceAccess = 'OpenCascade.js source and rebuild instructions are in the npm source attachment under opencascadejs/. ' +
  'Installed licenses, digests and replacement instructions are under third-party/opencascadejs/.';
const licenseName = (input, path) => input.file.split('.')[0] + '-' + basename(path);
const documents = ['REBUILD.txt', 'sources.json'];
const bindings = 'node_modules/replicad-opencascadejs/dist';

async function readZipEntries(file, wanted) {
  const entries = new Map();
  const zip = await openPromise(file);
  try {
    for await (const entry of zip.eachEntry()) {
      if (!wanted.has(entry.fileName)) continue;
      assert.ok(!entries.has(entry.fileName), 'Duplicate archive entry: ' + entry.fileName);
      entries.set(entry.fileName, await buffer(await zip.openReadStreamPromise(entry)));
    }
  } finally {
    zip.close();
  }
  assert.equal(entries.size, wanted.size, 'Missing named entries in ' + file);
  return entries;
}

async function stageOpenCascade(stage, destination, zip, options) {
  await verifyRuntime(stage);
  const dir = join(destination, 'opencascadejs');
  const downloads = join(stage, 'source-downloads', 'opencascadejs');
  mkdirSync(dir, { recursive: true });
  mkdirSync(downloads, { recursive: true });
  for (const name of documents) {
    copyFileSync(join(vendor, name), join(dir, name));
    zip.addFile(join(dir, name), 'opencascadejs/' + name, options);
  }
  for (const input of manifest.sources) {
    const cached = process.env.STUDIO_OPENCASCADE_SOURCE_CACHE &&
      resolve(process.env.STUDIO_OPENCASCADE_SOURCE_CACHE, input.file);
    const local = cached && existsSync(cached) ? cached : join(downloads, input.file);
    if (!existsSync(local)) {
      execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--retry', '2',
        '--connect-timeout', '20', '--max-time', '300', '--output', local, input.url], { stdio: 'inherit' });
    }
    assert.equal(await fileSha256(local), input.sha256, 'OpenCascade.js source checksum: ' + input.file);
    zip.addFile(local, 'opencascadejs/sources/' + input.file, { ...options, compress: false });
    const paths = input.licenses.map(name => input.prefix + '/' + name);
    const archived = input.file.endsWith('.zip') ? await readZipEntries(local, new Set(paths)) : undefined;
    for (const [i, path] of paths.entries()) {
      const bytes = archived ? archived.get(path) : execFileSync('tar', ['-xOf', local, path]);
      assert.ok(bytes.length, 'Empty OpenCascade.js license: ' + path);
      const name = licenseName(input, input.licenses[i]);
      writeFileSync(join(dir, name), bytes);
      zip.addBuffer(bytes, 'opencascadejs/licenses/' + name, options);
    }
  }
}

async function verifyRuntime(app) {
  for (const [name, version] of Object.entries(manifest.packages)) {
    const installed = JSON.parse(await readFile(join(app, 'node_modules', name, 'package.json'), 'utf8'));
    assert.equal(installed.version, version, 'OpenCascade.js runtime package: ' + name);
  }
  for (const [name, hash] of Object.entries(manifest.runtime)) {
    assert.equal(await fileSha256(join(app, bindings, name)), hash, 'OpenCascade.js runtime checksum: ' + name);
  }
}

async function inspectOpenCascade(resources) {
  const app = join(resources, 'app');
  await verifyRuntime(app);
  const example = 'runtime/examples/smsl-panel.py';
  assert.equal(await fileSha256(join(app, 'dist/node', example)), await fileSha256(join(__dirname, '../src', example)),
    'Packaged SMSL Python example');
  assert.ok(!(await readdir(join(app, bindings))).some(name => name.startsWith('replicad_multi.')),
    'Unexpected multithreaded OpenCascade.js binary in installer');
  const installed = join(resources, 'third-party/opencascadejs');
  const hashes = {};
  for (const name of documents) {
    const digest = await fileSha256(join(installed, name));
    assert.equal(digest, await fileSha256(join(vendor, name)), 'OpenCascade.js installer document: ' + name);
    hashes[name] = digest;
  }
  for (const input of manifest.sources) {
    for (const license of input.licenses) {
      const name = licenseName(input, license);
      hashes['licenses/' + name] = await fileSha256(join(installed, name));
    }
  }
  return hashes;
}

async function verifyOpenCascadeArchive(file, installed) {
  const hashes = new Map(Object.entries(installed));
  for (const input of manifest.sources) hashes.set('sources/' + input.file, input.sha256);
  const zip = await openPromise(file);
  try {
    for await (const entry of zip.eachEntry()) {
      if (!entry.fileName.startsWith('opencascadejs/')) continue;
      const path = entry.fileName.slice('opencascadejs/'.length);
      const expected = hashes.get(path);
      assert.ok(expected, 'Unexpected or duplicate OpenCascade.js archive entry: ' + path);
      const hash = createHash('sha256');
      for await (const chunk of await zip.openReadStreamPromise(entry)) hash.update(chunk);
      assert.equal(hash.digest('hex'), expected, 'OpenCascade.js archive checksum: ' + path);
      hashes.delete(path);
    }
  } finally {
    zip.close();
  }
  assert.equal(hashes.size, 0, 'Missing OpenCascade.js archive files: ' + [...hashes.keys()].join(', '));
}

module.exports = { inspectOpenCascade, stageOpenCascade, sourceAccess, verifyOpenCascadeArchive };
