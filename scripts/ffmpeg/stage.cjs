const { createHash, randomUUID } = require('node:crypto');
const { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const manifest = require('./manifest.json');

const vendor = resolve(__dirname, '../../vendor/ffmpeg');

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function matchesArchitecture(bytes, target) {
  if (target === 'win-x64') {
    if (bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') return false;
    const pe = bytes.readUInt32LE(60);
    return pe + 6 <= bytes.length && bytes.readUInt32LE(pe) === 0x4550 && bytes.readUInt16LE(pe + 4) === 0x8664;
  }
  return bytes.length >= 32 && bytes.readUInt32LE(0) === 0xfeedfacf &&
    bytes.readUInt32LE(4) === (target === 'mac-arm64' ? 0x0100000c : 0x01000007);
}

function stageFFmpeg(target, destination, includeSources) {
  const artifact = manifest.targets[target];
  if (!artifact) throw new Error('Unknown FFmpeg target: ' + target);
  const filename = target === 'win-x64' ? 'ffmpeg.exe' : 'ffmpeg';
  const bytes = readFileSync(join(vendor, target, filename));
  if (digest(bytes) !== artifact.sha256 || !matchesArchitecture(bytes, target)) {
    throw new Error('Invalid FFmpeg digest or architecture for ' + target);
  }
  mkdirSync(destination, { recursive: true });
  const output = join(destination, filename);
  if (!existsSync(output) || !readFileSync(output).equals(bytes)) {
    const temporary = output + '.' + randomUUID();
    try {
      writeFileSync(temporary, bytes, { mode: 0o755 });
      renameSync(temporary, output);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  if (target !== 'win-x64') chmodSync(output, 0o755);
  if (!includeSources) return;

  for (const name of ['COPYING.LGPLv2.1', 'FFmpeg-LICENSE.md', 'NOTICE.txt']) {
    copyFileSync(join(vendor, name), join(destination, name));
  }
  for (const name of artifact.notices) copyFileSync(join(vendor, target, name), join(destination, name));
  for (const name of artifact.sources) {
    const archive = readFileSync(join(vendor, 'sources', name));
    if (digest(archive) !== manifest.sources[name]) throw new Error('Invalid FFmpeg source archive: ' + name);
    writeFileSync(join(destination, name), archive);
  }
  copyFileSync(join(__dirname, 'build.sh'), join(destination, 'build.sh'));
}

module.exports = { matchesArchitecture, stageFFmpeg };
