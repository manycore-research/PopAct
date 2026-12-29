const path = require('node:path');
const { readFileSync } = require('node:fs');
const { BannerPlugin, Compilation } = require('@rspack/core');
const { buildDirectory } = require('./build-directory.cjs');

// The sampler travels inside standalone HTML, independently of the desktop notices.
const rspackVersion = require('@rspack/core/package.json').version;
const samplerNotices = [
  ['PopAct', 'LICENSE'],
  ['PlayCanvas', 'node_modules/playcanvas/LICENSE'],
  ['Zod', 'node_modules/zod/LICENSE'],
  ['Rspack', 'node_modules/@rspack/core/LICENSE'],
  ['Rspack third-party notices', 'vendor/rspack/' + rspackVersion + '/THIRD-PARTY-LICENSE']
].map(([name, file]) => name + '\n' + readFileSync(path.resolve(__dirname, '..', file), 'utf8')).join('\n');

module.exports = {
  mode: 'production',
  target: 'web',
  entry: {
    'web-player': './src/web-sdk/player.ts',
    'web-pose-sampler': { import: './src/web-sdk/pose-sampler.ts',
      library: { type: 'var', name: 'createWebPoseSampler', export: 'createPoseSampler' } }
  },
  output: { path: path.join(buildDirectory(), 'node/runtime'), filename: '[name].js' },
  plugins: [new BannerPlugin({
    test: /^web-pose-sampler\.js$/,
    banner: samplerNotices,
    stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
  })],
  resolve: { extensions: ['.ts', '.js'] },
  module: { rules: [{ test: /\.ts$/, loader: 'builtin:swc-loader',
    options: { jsc: { parser: { syntax: 'typescript' }, target: 'es2022' } } }] }
};
