const { execSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { constants, createReadStream } = require('node:fs');
const { copyFile, mkdir, mkdtemp, rename, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { version } = require('../package.json');
const { inspectInstaller } = require('../scripts/inspect-release-installer.cjs');
const { fileSha256 } = require('../scripts/source-integrity.cjs');
const { installerFilename } = require('../scripts/update-feed.cjs');
const { readSourceRecords } = require('../scripts/verify-release-sources.cjs');

const packageTargets = {
  darwin: { target: 'mac', os: 'mac', architectures: ['arm64', 'x64'] },
  win32: { target: 'windows', os: 'win', architectures: ['x64'] }
};

async function copySourceAttachments(source, release, records, attachments) {
  for (const { name, sha256 } of records) {
    if (attachments.has(name)) continue;
    const file = join(release, name);
    const temporary = file + '.' + randomUUID();
    try {
      await copyFile(join(source, name), temporary, constants.COPYFILE_FICLONE);
      if (await fileSha256(temporary) !== sha256) throw new Error('Source attachment checksum mismatch: ' + name);
      await rename(temporary, file);
      attachments.set(name, { file: name, sha256 });
    } finally {
      await rm(temporary, { force: true });
    }
  }
}

async function main() {
  const config = JSON.parse(process.env.QH_CLIENT_PACK_CONFIG || '{}');
  const platform = packageTargets[process.platform];
  if (!platform) {
    throw new Error('The PopAct UPMS packaging entry requires macOS or Windows');
  }
  if (config.version && config.version !== version) {
    throw new Error(`UPMS version ${config.version} must match package.json version ${version}`);
  }
  const downloads = await mkdtemp(join(tmpdir(), 'popact-upms-sources-'));
  try {
    await packageRelease(config, platform, downloads);
  } finally {
    await rm(downloads, { recursive: true, force: true });
  }
}

async function packageRelease(config, platform, downloads) {
  const channels = config.channels || ['official'];
  const root = join(__dirname, '..');
  const release = join(root, 'release');
  const output = join(root, 'dist', 'release');
  const manifest = join(release, 'manifest.json');
  const [date, time] = new Date().toISOString().slice(0, 16).split('T');
  const env = {
    ...process.env,
    STUDIO_PACKAGE_SOURCE_DOWNLOADS: downloads,
    STUDIO_BUILD_ID: process.env.STUDIO_BUILD_ID || `${date.replaceAll('-', '')}.${time.replace(':', '')}`
  };
  if (platform.os === 'win') env.STUDIO_UPMS_WINDOWS_SIGNING = '1';
  const sourceVersion = version + '-' + env.STUDIO_BUILD_ID;
  const sourceDirectory = join(output, 'updates', sourceVersion);

  await mkdir(release, { recursive: true });
  await rm(manifest, { force: true });
  const assets = [];
  const sourceAttachments = new Map();
  const { target: upmsTarget, os, architectures } = platform;
  for (const arch of architectures) {
    const target = `${os}-${arch}`;
    // npm is a .cmd shim on the Windows build host.
    execSync(`npm run package:${os}:${arch}`, { cwd: root, env, stdio: 'inherit' });
    const { notice } = await inspectInstaller(output, sourceVersion, target);
    const { records } = readSourceRecords(notice, sourceVersion, target);
    await copySourceAttachments(sourceDirectory, release, records, sourceAttachments);
    const file = installerFilename(version, target);
    const asset = join(release, file);
    await copyFile(join(output, file), asset, constants.COPYFILE_FICLONE);
    const hash = createHash('md5');
    for await (const chunk of createReadStream(asset)) {
      hash.update(chunk);
    }
    const md5 = hash.digest('hex');
    for (const channel of channels) {
      assets.push({ target: upmsTarget, arch, channel, file, md5 });
    }
  }

  const temporaryManifest = manifest + '.' + randomUUID();
  try {
    await writeFile(temporaryManifest, `${JSON.stringify({
      assets,
      sourceVersion,
      sourceAttachments: [...sourceAttachments.values()]
    }, null, 2)}\n`);
    await rename(temporaryManifest, manifest);
  } finally {
    await rm(temporaryManifest, { force: true });
  }
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

module.exports = { copySourceAttachments };
