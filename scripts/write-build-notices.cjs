const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

// Dev dependencies are available in the build tree, before the installer prunes them.
function writeBuildNotices(destination) {
  const root = join(__dirname, '..');
  const sections = ['Third-party notices for bundled code, styles and assets'];
  for (const [name, scope, license] of [
    ['@playcanvas/splat-transform', 'CPU splat codecs in the asset-conversion worker.', 'LICENSE'],
    ['tailwindcss', 'Base styles and utility classes in the renderer CSS.', 'LICENSE'],
    ['tw-animate-css', 'Animation styles in the renderer CSS.', 'LICENSE'],
    ['@rspack/core', 'Module and chunk loading code in JavaScript bundles.', 'LICENSE'],
    ['typescript', 'Inline compiler helpers in the desktop JavaScript, including __importDefault.\nCopyright (c) Microsoft Corporation. All rights reserved.', 'LICENSE.txt']
  ]) {
    const directory = join(root, 'node_modules', name);
    const { version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    sections.push(name + ' ' + version + '\n' + scope, readFileSync(join(directory, license), 'utf8'));
    if (name === '@rspack/core') {
      // The npm tarball omits https://github.com/web-infra-dev/rspack/blob/v2.3.4/THIRD-PARTY-LICENSE.
      sections.push(readFileSync(join(root, 'vendor/rspack', version, 'THIRD-PARTY-LICENSE'), 'utf8'));
    }
    if (name === 'typescript') {
      sections.push(readFileSync(join(directory, 'ThirdPartyNoticeText.txt'), 'utf8'));
    }
  }
  sections.push('Rectangular area light lookup tables. Real-Time Polygonal-Light Shading with Linearly Transformed Cosines, SIGGRAPH 2016.',
    readFileSync(join(root, 'src/renderer/island/ltc/LICENSE'), 'utf8'));
  sections.push('shadcn/ui components and theme. https://github.com/shadcn-ui/ui',
    readFileSync(join(root, 'src/renderer/components/ui/LICENSE'), 'utf8'));
  sections.push('Agent icons (LobeHub Icons).',
    readFileSync(join(root, 'src/renderer/assets/agents/NOTICE.txt'), 'utf8'));
  writeFileSync(destination, sections.join('\n\n') + '\n');
}

module.exports = { writeBuildNotices };
