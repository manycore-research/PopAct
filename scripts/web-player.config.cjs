const path = require('node:path');
const { buildDirectory } = require('./build-directory.cjs');
module.exports = {
  mode: 'production',
  target: 'web',
  entry: './src/web-sdk/player.ts',
  output: { path: path.join(buildDirectory(), 'node/runtime'), filename: 'web-player.js' },
  resolve: { extensions: ['.ts', '.js'] },
  module: { rules: [{ test: /\.ts$/, loader: 'builtin:swc-loader',
    options: { jsc: { parser: { syntax: 'typescript' }, target: 'es2022' } } }] }
};
