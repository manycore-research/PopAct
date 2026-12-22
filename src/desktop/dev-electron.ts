import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function writeBundleIcon(logo: Buffer, staging: string, bundle: string) {
  const sharp = (await import('sharp')).default;
  const iconset = join(staging, 'studio.iconset');
  await mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    const base = join(iconset, `icon_${size}x${size}`);
    await sharp(logo).resize(size).png().toFile(base + '.png');
    await sharp(logo).resize(size * 2).png().toFile(base + '@2x.png');
  }
  await run('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', join(bundle, 'Contents/Resources/studio.icns')]);
}

export async function developmentElectron(root: string, executable: string) {
  if (process.platform !== 'darwin') return executable;

  // The Dock reads the name and minimized-window icon from the launching bundle.
  const source = resolve(dirname(executable), '../..');
  const version: string = require('electron/package.json').version;
  const logo = await readFile(join(root, 'src/renderer/assets/brand/popact-macos.png'));
  const iconHash = createHash('sha256').update(logo).digest('hex').slice(0, 16);
  const cache = join(root, 'dist/dev-electron', `${version}-${process.arch}-${iconHash}`);
  const name = 'PopAct';
  const bundle = join(cache, name + '.app');
  const binary = join(bundle, 'Contents/MacOS', basename(executable));
  if (existsSync(binary)) return binary;

  await mkdir(cache, { recursive: true });
  const staging = await mkdtemp(join(cache, 'prepare-'));
  const copy = join(staging, name + '.app');
  try {
    await run('/bin/cp', ['-cR', source, copy]);
    await writeBundleIcon(logo, staging, copy);
    const plist = join(copy, 'Contents/Info.plist');
    await run('/usr/bin/plutil', ['-replace', 'CFBundleIconFile', '-string', 'studio.icns', plist]);
    await run('/usr/bin/plutil', ['-replace', 'CFBundleName', '-string', name, plist]);
    await run('/usr/bin/plutil', ['-replace', 'CFBundleDisplayName', '-string', name, plist]);
    await run('/usr/bin/plutil', ['-replace', 'CFBundleIdentifier', '-string', 'com.popact.desktop.dev', plist]);
    await run('/usr/bin/codesign', ['--force', '--sign', '-', copy]);
    try {
      await rename(copy, bundle);
    } catch (error) {
      // Another launcher may have finished preparing the same Electron version.
      if (!existsSync(binary)) throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return binary;
}
