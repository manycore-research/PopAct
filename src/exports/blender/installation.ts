import { execFile } from 'node:child_process';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

async function windowsInstallations() {
  const root = process.env.SystemRoot;
  if (!root) return [];
  // InstallLocation supports custom drives and localized directory names. Do
  // not parse localized display text from reg.exe or invoke a path from a shell.
  const script = [
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "$paths = @('HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/Uninstall/*',",
    "'HKLM:/SOFTWARE/WOW6432Node/Microsoft/Windows/CurrentVersion/Uninstall/*',",
    "'HKCU:/SOFTWARE/Microsoft/Windows/CurrentVersion/Uninstall/*')",
    "Get-ItemProperty -Path $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '^Blender(?:$| [0-9])' -and $_.InstallLocation } |",
    "Sort-Object { $_.DisplayVersion -as [version] } -Descending | ForEach-Object { Join-Path $_.InstallLocation 'blender.exe' }"
  ].join('\n');
  const executable = join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const { stdout } = await execute(executable, ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 10_000, encoding: 'utf8' });
  return stdout.trim().split(/\r?\n/);
}

async function compatibleBlender(candidate: string) {
  if (!isAbsolute(candidate)) return;
  if (process.platform === 'darwin' && candidate.toLowerCase().endsWith('.app'))
    candidate = join(candidate, 'Contents/MacOS/Blender');
  if (!/^blender(?:\.exe)?$/i.test(basename(candidate))) return;
  try {
    const path = await realpath(candidate);
    const { stdout } = await execute(path, ['--version'], { windowsHide: true, timeout: 10_000 });
    const version = /^Blender (\d+)\.(\d+)/m.exec(stdout);
    // The writer uses the slot-based action API available in Blender 4.4+.
    if (version && (+version[1] > 4 || (+version[1] === 4 && +version[2] >= 4))) return path;
  } catch { /* Try the remaining installations. */ }
}

export async function findBlender(preference: string, choose: () => Promise<string | undefined>) {
  const saved = (await readFile(preference, 'utf8').catch(() => '')).trim();
  const existing = await compatibleBlender(saved);
  if (existing) return existing;
  const name = process.platform === 'win32' ? 'blender.exe' : 'blender';
  const candidates = process.platform === 'win32' ? await windowsInstallations().catch(() => [])
    : process.platform === 'darwin' ? ['/Applications/Blender.app'] : [];
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (isAbsolute(directory)) candidates.push(join(directory, name));
  }
  let executable: string | undefined;
  for (const candidate of new Set(candidates)) {
    executable = await compatibleBlender(candidate);
    if (executable) break;
  }
  if (!executable) {
    const selected = await choose();
    if (!selected) return;
    executable = await compatibleBlender(selected);
    if (!executable) throw new Error('BLENDER_VERSION_UNSUPPORTED');
  }
  await writeFile(preference, executable, { mode: 0o600 });
  return executable;
}
