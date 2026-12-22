const assert = require('node:assert/strict');
const { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { ZipFile } = require('yazl');
const { archivePackage } = require('../scripts/package-notices.cjs');
const { verifyNpmNotices } = require('../scripts/verify-release-sources.cjs');

test('npm inventory accepts CRLF checkouts and rejects stale dependency rows', async t => {
  const work = await mkdtemp(join(tmpdir(), 'studio-notice-inventory-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(__dirname, '..');
  const script = join('scripts', 'notice-inventory.cjs');
  const notice = join(work, 'NOTICE');
  await mkdir(join(work, 'scripts'));
  await copyFile(join(root, script), join(work, script));
  await copyFile(join(root, 'package-lock.json'), join(work, 'package-lock.json'));
  const original = await readFile(join(root, 'NOTICE'), 'utf8');
  const crlf = original.replace(/\r?\n/g, '\r\n');
  const { checkNotice } = require(join(work, script));
  await writeFile(notice, crlf);
  assert.doesNotThrow(checkNotice);
  await writeFile(notice, crlf + 'stale dependency row\r\n');
  assert.throws(checkNotice, /Update NOTICE/);
});

test('source ZIP keeps code while offline notices retain nested grants and mapped source headers', async t => {
  const work = await mkdtemp(join(tmpdir(), 'studio-notices-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const pkg = join(work, 'dep');
  await mkdir(join(pkg, 'dist'), { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'dep', version: '1', license: 'MIT' }));
  await writeFile(join(pkg, 'dist', 'license.vendor.txt'), 'Vendor grant and conditions');
  await writeFile(join(pkg, 'README.md'), 'Copyright 2026 Example Owner. See the vendor grant.');
  await writeFile(join(pkg, 'index.js'), '// Copyright A\n// Keep these conditions.\nmodule.exports = 12345;');
  await writeFile(join(pkg, 'dist', 'out.map'), JSON.stringify({ sourcesContent: ['/* @license B */\nconst b = 1;'] }));
  const paths = [];
  archivePackage({ addFile: (_, name) => paths.push(name) }, pkg, 'node_modules/dep', work, {});
  const text = await readFile(join(work, 'packages/dep/NOTICES.txt'), 'utf8');
  for (const notice of ['Vendor grant and conditions', 'Example Owner', 'Copyright A\n// Keep these conditions.', '@license B']) {
    assert.ok(text.includes(notice), notice);
  }
  assert.doesNotMatch(text, /module\.exports|const b =/);
  assert.ok(paths.includes('node_modules/dep/index.js'));
  assert.ok(paths.includes('node_modules/dep/dist/out.map'));
});

test('release verification requires the original npm grant in both the installer and source ZIP', async t => {
  const work = await mkdtemp(join(tmpdir(), 'studio-npm-release-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const file = join(work, 'sources.zip');
  const spzPath = 'node_modules/@adobe/spz/LICENSE';
  const vendor = join(__dirname, '../vendor/pyodide/0.28.3');
  const zip = new ZipFile();
  const installed = new Map();
  const spz = await readFile(join(__dirname, '..', spzPath));
  zip.addBuffer(spz, spzPath);
  installed.set('@adobe/spz', spzPath + '\n' + spz.toString('utf8'));
  const pyodideSections = [];
  for (const name of ['Pyodide-LICENSE.txt', 'CPython-LICENSE.txt', 'SOURCE-NOTICE.txt']) {
    const path = 'node_modules/pyodide/' + name;
    const bytes = await readFile(join(vendor, name));
    zip.addBuffer(bytes, path);
    pyodideSections.push(path + '\n' + bytes.toString('utf8').trim());
  }
  installed.set('pyodide', pyodideSections.join('\n\n') + '\n');
  zip.end();
  await writeFile(file, zip.outputStream);
  await verifyNpmNotices(file, installed);
  installed.set('@adobe/spz', spzPath + '\nMIT License\n');
  await assert.rejects(verifyNpmNotices(file, installed), /Original npm license material in installer notices: .*spz/);
});
