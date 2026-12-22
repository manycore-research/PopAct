const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdirSync, renameSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { fileSha256 } = require('./source-integrity.cjs');

function canTryAnotherTransfer(error) {
  // A missing curl, invalid curl arguments or a local write failure also affect mirrors.
  return Number.isInteger(error.status) && error.status !== 2 && error.status !== 23;
}

async function download(url, destination) {
  for (let attempt = 0; ; attempt++) {
    try {
      execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--connect-timeout', '20',
        '--speed-limit', '1024', '--speed-time', '60', '--max-time', '1200',
        '--output', destination, url], { stdio: 'inherit' });
      return;
    } catch (error) {
      if (attempt === 2 || !canTryAnotherTransfer(error)) throw error;
      await delay(1000 * 2 ** attempt);
    }
  }
}

async function downloadPackageSource({ file, url, fallbackUrl, sha256 }, directory) {
  assert.ok(url, 'Missing reviewed local source bundle: ' + file);
  const shared = process.env.STUDIO_PACKAGE_SOURCE_DOWNLOADS;
  // Keep the original suffix for callers that select an extractor by extension.
  const destination = shared ? join(shared, sha256 + '-' + file) : join(directory, file);
  if (existsSync(destination)) {
    assert.equal(await fileSha256(destination), sha256, 'Source checksum for ' + file);
    return destination;
  }

  if (shared) mkdirSync(shared, { recursive: true });
  const temporary = destination + '.' + randomUUID() + '.part';
  try {
    console.log('Downloading package source ' + file);
    try {
      await download(url, temporary);
    } catch (error) {
      if (!fallbackUrl || !canTryAnotherTransfer(error)) throw error;
      console.warn('Package source download failed for ' + file + ', trying the fallback URL');
      try {
        await download(fallbackUrl, temporary);
      } catch (fallbackError) {
        throw new AggregateError([error, fallbackError], 'Could not download package source ' + file);
      }
    }
    // curl can leave a partial archive after a failed transfer. Publish only verified bytes.
    assert.equal(await fileSha256(temporary), sha256, 'Source checksum for ' + file);
    renameSync(temporary, destination);
    return destination;
  } finally {
    rmSync(temporary, { force: true });
  }
}

module.exports = { downloadPackageSource };
