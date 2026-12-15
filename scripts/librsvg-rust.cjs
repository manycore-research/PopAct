const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFile, mkdir, writeFile } = require('node:fs/promises');
const { basename, join } = require('node:path');
const { buffer } = require('node:stream/consumers');
const { fromBufferPromise } = require('yauzl');
const inventory = require('../vendor/sharp-libvips/librsvg-rust.json');
const inputs = require('../vendor/sharp-libvips/sources.json');

const vendor = join(__dirname, '../vendor/sharp-libvips');
const rustAccess = 'For the complete librsvg Rust source delivery, open sources/' + inventory.bundle +
  ' inside the sharp-libvips source ZIP. It contains original crate archives, target build graphs, notices and Rust standard library sources. ' +
  'The installed third-party/sharp-libvips/librsvg-rust directory includes this target’s NOTICES.txt, rctree-LICENSE.txt and COPYRIGHT-library.html.';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function graphPackages(graph) {
  const reached = new Set();
  const pending = [...graph.roots];
  const names = new Set();
  assert.equal(pending.length, 1, 'Expected one Cargo build root');
  assert.equal(graph.units[pending[0]].package, 'librsvg-c@' + inventory.version, 'Expected the librsvg C API');
  while (pending.length) {
    const index = pending.pop();
    if (reached.has(index)) continue;
    const unit = graph.units[index];
    assert.ok(Number.isInteger(index) && unit, 'Unknown Cargo build unit ' + index);
    reached.add(index);
    names.add(unit.package);
    pending.push(...unit.deps);
  }
  assert.equal(reached.size, graph.units.length, 'Unreachable units in the librsvg graph');
  names.delete('librsvg-c@' + inventory.version);
  assert.ok(names.delete('librsvg@' + inventory.version), 'Missing librsvg Rust library');
  assert.ok(names.has('rctree@0.6.0'), 'Missing SVG tree dependency');
  return names;
}

async function checkRustBundle(bytes) {
  for (const [name, hash] of Object.entries(inventory.recipeChecksums)) {
    assert.equal(inputs.find(input => input.file === name)?.sha256, hash, 'Regenerate the Rust graph for the changed ' + name);
  }
  const expected = new Map(Object.entries(inventory.documents));
  for (const [id, crate] of Object.entries(inventory.crates)) {
    expected.set('crates/' + id.replace('@', '-') + '.crate', crate.sha256);
  }
  for (const runtime of Object.values(inventory.toolchains)) expected.set(runtime.archive, runtime.sha256);
  const documents = new Map();
  const zip = await fromBufferPromise(bytes);
  let indexSeen = false;
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const content = await buffer(await zip.openReadStreamPromise(entry));
      if (name === 'librsvg-rust.json') {
        assert.ok(!indexSeen, 'Duplicate librsvg Rust inventory');
        assert.deepEqual(JSON.parse(content), inventory, 'Unknown librsvg Rust inventory');
        indexSeen = true;
        continue;
      }
      assert.equal(sha256(content), expected.get(name), 'Unexpected or damaged Rust source or notice: ' + name);
      expected.delete(name);
      if (Object.hasOwn(inventory.documents, name)) documents.set(name, content);
    }
  } finally {
    zip.close();
  }
  assert.ok(indexSeen, 'Missing librsvg Rust inventory');
  assert.equal(expected.size, 0, 'Missing librsvg Rust materials: ' + [...expected.keys()].join(', '));
  const union = new Set();
  const rctree = (await readFile(join(vendor, 'rctree-LICENSE.txt'), 'utf8')).trim();
  for (const target of Object.values(inventory.targets)) {
    const packages = graphPackages(JSON.parse(documents.get(target.graph)));
    const lock = new Map();
    for (const block of documents.get(target.lock).toString().split(/^\[\[package\]\]$/m)) {
      const name = /^name = "([^"]+)"$/m.exec(block)?.[1];
      const version = /^version = "([^"]+)"$/m.exec(block)?.[1];
      const checksum = /^checksum = "([0-9a-f]{64})"$/m.exec(block)?.[1];
      if (checksum) lock.set(name + '@' + version, checksum);
    }
    const notice = documents.get(target.notices).toString();
    assert.ok(notice.includes(rctree), 'Missing original rctree MIT grant and copyright notices');
    const lines = new Set(notice.split('\n'));
    for (const id of packages) {
      const crate = inventory.crates[id];
      assert.ok(crate && lock.get(id) === crate.sha256, 'Rust graph and Cargo.lock disagree for ' + id);
      assert.ok(lines.has(id + ' | upstream: ' + crate.license + ' | terms used: ' + crate.terms), 'Missing Rust attribution for ' + id);
      union.add(id);
    }
  }
  assert.deepEqual([...union].sort(), Object.keys(inventory.crates).sort(), 'Rust inventory differs from the three platform graphs');
  return documents;
}

function installedDocuments(target) {
  const platform = inventory.targets[target];
  return [platform.notices, ...inventory.toolchains[platform.rustNightly].notices];
}

async function stageRustNotices(destination, target) {
  const bytes = await readFile(join(vendor, 'sources', inventory.bundle));
  const docs = await checkRustBundle(bytes);
  const dir = join(destination, 'librsvg-rust');
  await mkdir(dir, { recursive: true });
  for (const name of installedDocuments(target)) await writeFile(join(dir, basename(name)), docs.get(name));
  for (const name of ['librsvg-rust.json', 'rctree-LICENSE.txt']) {
    await writeFile(join(dir, name), await readFile(join(vendor, name)));
  }
}

async function checkInstalledRust(material, target) {
  const dir = join(material, 'librsvg-rust');
  for (const name of installedDocuments(target)) {
    assert.equal(sha256(await readFile(join(dir, basename(name)))), inventory.documents[name], 'Installed Rust notice: ' + name);
  }
  for (const file of ['librsvg-rust.json', 'rctree-LICENSE.txt']) {
    assert.deepEqual(await readFile(join(dir, file)), await readFile(join(vendor, file)), 'Installed ' + file);
  }
}

module.exports = { checkRustBundle, checkInstalledRust, stageRustNotices, rustAccess, bundle: inventory.bundle };
