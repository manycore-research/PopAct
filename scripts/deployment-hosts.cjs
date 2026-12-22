const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const publicHosts = require.resolve('../src/shared/deployment-hosts.json');

function deploymentHostsFile() {
  const override = process.env.STUDIO_ENDPOINTS_FILE;
  const file = override ? resolve(override) : publicHosts;
  const hosts = JSON.parse(readFileSync(file, 'utf8'));
  const hostFields = ['sit', 'beta', 'betaGlobal', 'responsesGateway'];
  const hostname = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/;
  const allowedFields = new Set([...hostFields, 'testSettingsPath', 'modelImageStorageHosts']);
  if (!hosts || typeof hosts !== 'object' || Object.keys(hosts).some(key => !allowedFields.has(key)) ||
      hostFields.some(key => typeof hosts[key] !== 'string' || (hosts[key] && !hostname.test(hosts[key])))) {
    throw new Error('Use the deployment configuration template and supply lowercase DNS hostnames or empty strings.');
  }
  if ([hosts.sit, hosts.beta, hosts.betaGlobal, hosts.testSettingsPath].some(value => value !== '')) {
    throw new Error('Leave test hostnames and the test settings path empty for production.');
  }
  if (Object.hasOwn(hosts, 'modelImageStorageHosts')) {
    const storageHosts = hosts.modelImageStorageHosts;
    if (!Array.isArray(storageHosts) || storageHosts.some(host =>
      typeof host !== 'string' || host.length > 253 || !hostname.test(host) ||
      host.split('.').some(label => label.length > 63) || !/[a-z0-9]$/.test(host) ||
      !/[a-z]/.test(host.split('.').at(-1)))) {
      throw new Error('Supply exact lowercase DNS hostnames in modelImageStorageHosts.');
    }
  }
  return file;
}

module.exports = { deploymentHostsFile };
