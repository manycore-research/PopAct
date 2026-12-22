// Ship only the CPU splat codecs used by preview, without the CLI or its native WebGPU runtime.
const path = require('node:path');
const { buildDirectory } = require('./build-directory.cjs');
module.exports = {
  mode: 'production',
  target: 'node22',
  entry: './src/desktop/asset-conversion-worker.mjs',
  output: { path: path.join(buildDirectory(), 'node/desktop'), filename: 'asset-conversion-worker.cjs' },
  module: { rules: [{
    test: /[\\/]@playcanvas[\\/]splat-transform[\\/]/,
    parser: { url: false, importDynamic: false }
  }] },
  externals: { assimpjs: 'commonjs assimpjs' }
};
