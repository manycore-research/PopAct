import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function replaceMacApp(dmg: string, installed: string) {
  if (!installed.endsWith('.app')) throw new Error('Unknown installed app location');
  // Stage on the destination volume for an atomic replacement.
  const stage = await mkdtemp(join(dirname(installed), '.popact-update-'));
  const staged = join(stage, basename(installed));
  try {
    const mount = await mkdtemp(join(tmpdir(), 'popact-dmg-'));
    let mounted = false;
    try {
      await run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, dmg]);
      mounted = true;
      await run('/usr/bin/ditto', [join(mount, 'PopAct.app'), staged]);
    } finally {
      // Never recursively remove a mount point, including on detach failure.
      if (mounted) await run('/usr/bin/hdiutil', ['detach', mount]);
      await rmdir(mount);
    }
    const info = join(staged, 'Contents/Info.plist');
    const { stdout } = await run('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleIdentifier', info]);
    if (stdout.trim() !== 'com.popact.desktop') throw new Error('Unexpected installer bundle');
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
    await run(join(__dirname, 'swap-app'), [staged, installed]);
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

export async function launchWindowsInstaller(path: string) {
  const child = spawn(path, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();
}
