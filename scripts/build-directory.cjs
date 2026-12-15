const { join, resolve } = require('node:path');

function buildDirectory() {
  const channel = process.env.STUDIO_PACKAGE_CHANNEL;
  const dist = resolve(__dirname, '../dist');
  if (!channel) return dist;
  if (channel !== 'prod') throw new Error('Expected prod package channel');
  return process.env.STUDIO_PACKAGE_BUILD_DIR ?? join(dist, 'package-builds', channel);
}

module.exports = { buildDirectory };
