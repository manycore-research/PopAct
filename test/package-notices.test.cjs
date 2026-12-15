const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { archivePackage } = require('../scripts/package-notices.cjs');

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
