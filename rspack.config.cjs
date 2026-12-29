const path = require('node:path');
const { buildDirectory } = require('./scripts/build-directory.cjs');
const { deploymentHostsFile } = require('./scripts/deployment-hosts.cjs');
const { CopyRspackPlugin, HtmlRspackPlugin } = require('@rspack/core');
const { ReactRefreshRspackPlugin } = require('@rspack/plugin-react-refresh');

module.exports = (_env, { mode = 'production' } = {}) => {
  const development = mode === 'development';
  const port = 38123;
  return {
    mode,
    devtool: development ? 'cheap-module-source-map' : false,
    target: 'web',
    entry: './src/renderer/main.tsx',
    output: {
      path: path.join(buildDirectory(), 'renderer'),
      // A busy window can be several compilations behind when it requests its next update.
      clean: development ? { keep: /\.hot-update\.(?:json|js|css)$/ } : true,
      publicPath: development ? '/' : './',
      cssChunkFilename: development ? '[id].css' : '[id].[contenthash:8].css'
    },
    resolve: {
      extensions: ['.tsx', '.ts', '.js'],
      alias: { '@': path.resolve(__dirname, 'src/renderer'), './deployment-hosts.json$': deploymentHostsFile() }
    },
    optimization: {
      splitChunks: {
        cacheGroups: {
          ui: { test: /[\\/]node_modules[\\/](@base-ui|@floating-ui|cn)[\\/]/, chunks: 'initial', name: 'ui' }
        }
      }
    },
    module: {
      rules: [
        {
          test: /\.tsx?$/,
          exclude: /node_modules/,
          loader: 'builtin:swc-loader',
          options: { jsc: {
            parser: { syntax: 'typescript', tsx: true },
            transform: { react: { runtime: 'automatic', development, refresh: development } }
          } }
        },
        {
          test: /theme\.css$/,
          type: 'css',
          use: [{ loader: 'postcss-loader', options: { postcssOptions: { plugins: ['@tailwindcss/postcss'] } } }]
        },
        { test: /\.css$/, exclude: /theme\.css$/, type: 'css' },
        { test: /\.glb$/, type: 'asset/resource' },
        { test: /\.woff2$/, type: 'asset/resource' }
      ]
    },
    plugins: [
      new CopyRspackPlugin({ patterns: [{ from: './src/renderer/assets/brand', to: 'brand' }] }),
      development && new ReactRefreshRspackPlugin(),
      new HtmlRspackPlugin({
        template: './src/renderer/index.html',
        templateParameters: { devConnections: development ? " ws://127.0.0.1:" + port : '' }
      })
    ],
    devServer: { host: '127.0.0.1', port, hot: true, static: false, setupExitSignals: false, client: { overlay: false } }
  };
};
