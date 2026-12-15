const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { packages } = require('../package-lock.json');
const inputs = require('../vendor/sharp-libvips/sources.json');

const crates = ['cssparser', 'cssparser-color', 'cssparser-macros', 'dtoa-short', 'selectors'].map(name => {
  const matches = inputs.filter(input => input.crate === name);
  assert.equal(matches.length, 1, 'Expected one reviewed source for ' + name);
  const [crate] = matches;
  assert.equal(crate.file, name + '-' + crate.version + '.crate', 'Crate filename for ' + name);
  return crate;
});

const sourceAccess = 'The sharp-libvips source ZIP contains the MPL-2.0 CSS parser sources used by librsvg:\n' +
  crates.map(crate => 'sources/' + crate.file).join('\n') +
  '\nFor build provenance and license locations see third-party/sharp-libvips/CSSPARSER-NOTICE.txt.';

// macOS packaging re-signs Mach-O files. The range runs from the first section of
// __TEXT to the start of __LINKEDIT, covering native code and data on both sides of signing.
const builds = {
  'mac-arm64': { pkg: '@img/sharp-libvips-darwin-arm64', start: 32768, end: 17039360,
    sha256: '4c2dcf244a3e480c9afcbd24f47566a66781a5a43000cdecef3ae98b33080040' },
  'mac-x64': { pkg: '@img/sharp-libvips-darwin-x64', start: 17408, end: 19238912,
    sha256: '8f061cc9c682e3861570418721c222b398e11f10e6208f7f15a26420947385ae' },
  'win-x64': { pkg: '@img/sharp-win32-x64',
    sha256: '7179d5a0821f8633a47c1077b1a4609c0e6607d3bd98621b386c9742560a882c' }
};

function checkCssparserLibrary(target, native, bytes) {
  const build = builds[target];
  assert.equal(native.name, build.pkg, 'Expected CSS parser carrier for ' + target);
  assert.equal(native.version, packages['node_modules/' + build.pkg].version, 'Locked native package for ' + target);
  const material = build.end ? bytes.subarray(build.start, build.end) : bytes;
  assert.equal(createHash('sha256').update(material).digest('hex'), build.sha256,
    'Unreviewed native CSS parser build for ' + target + '. Verify Rust source versions before release.');
}

function checkCssparserLock(lock) {
  const entries = lock.replaceAll('\r\n', '\n').split(/^\[\[package\]\]$/m);
  for (const crate of crates) {
    const entriesForCrate = entries.filter(entry => entry.split('\n').includes('name = "' + crate.crate + '"'));
    assert.equal(entriesForCrate.length, 1, 'Ambiguous or missing Cargo.lock entry for ' + crate.crate);
    const lines = entriesForCrate[0].split('\n');
    for (const line of ['version = "' + crate.version + '"', 'source = "registry+https://github.com/rust-lang/crates.io-index"',
      'checksum = "' + crate.sha256 + '"']) {
      assert.ok(lines.includes(line), 'Review the Cargo.lock source for ' + crate.crate + ': expected ' + line);
    }
  }
}

module.exports = { checkCssparserLibrary, checkCssparserLock, crates, sourceAccess };
