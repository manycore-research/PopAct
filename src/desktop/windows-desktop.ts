import { execFile, spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

function powershellExe() {
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function readPowerShellPath(script: string) {
  const { stdout } = await promisify(execFile)(powershellExe(), ['-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: 15000, windowsHide: true
  });
  const path = stdout.trim();
  if (!path) return undefined;
  if (!isAbsolute(path)) throw new Error('Windows returned an invalid executable path.');
  return path;
}

function runPowerShell(script: string, stdin: string, env?: NodeJS.ProcessEnv) {
  return new Promise<void>((done, reject) => {
    const child = spawn(powershellExe(), ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], env
    });
    let settled = false;
    let stderr = '';
    let timer: ReturnType<typeof setTimeout>;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else done();
    };
    timer = setTimeout(() => {
      child.kill();
      finish(new Error('Windows did not finish opening the app.'));
    }, 15000);
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-400); });
    child.once('error', error => finish(error));
    child.once('exit', code => finish(code === 0 ? undefined : new Error(stderr.trim() || 'Windows could not open the app.')));
    child.stdin.end(stdin);
  });
}

export async function windowsWorkBuddyExecutable() {
  const local = process.env.LOCALAPPDATA;
  const programFiles = process.env.ProgramFiles;
  const installed = await firstFile([
    local && join(local, 'Programs', 'WorkBuddy', 'WorkBuddy.exe'),
    programFiles && join(programFiles, 'WorkBuddy', 'WorkBuddy.exe')
  ]);
  if (installed) return installed;
  // The NSIS installer records custom per-user and machine install locations.
  return readPowerShellPath([
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    "$roots = 'HKCU:\\Software', 'HKLM:\\Software', 'HKLM:\\Software\\WOW6432Node'",
    'foreach ($root in $roots) {',
    "  $entries = Get-ItemProperty \"$root\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*\" -ErrorAction SilentlyContinue",
    "  foreach ($entry in $entries | Where-Object { $_.DisplayName -eq 'WorkBuddy' -and $_.InstallLocation }) {",
    "    $exe = Join-Path $entry.InstallLocation 'WorkBuddy.exe'",
    '    if (Test-Path -LiteralPath $exe -PathType Leaf) { $exe; return }',
    '  }',
    '}'
  ].join('\n'));
}

// A direct start of a file under WindowsApps is denied. Packaged apps open through the protocol or their app id.
export function isWindowsAppsExecutable(executable: string) {
  return /[\\/]WindowsApps[\\/]/i.test(executable);
}

const codexAppIdPattern = /^OpenAI\.Codex_[^!\s]+!App$/;

export function windowsCodexAppId(value: string) {
  return codexAppIdPattern.test(value) ? value : undefined;
}

// The desktop app can be branded ChatGPT while the package family stays OpenAI.Codex.
export async function windowsCodexAppUserModelId() {
  const { stdout } = await promisify(execFile)(powershellExe(), ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    "Get-StartApps | Where-Object { $_.AppID -like 'OpenAI.Codex_*!App' } | Select-Object -First 1 -ExpandProperty AppID"
  ].join('\n')], { timeout: 15000, windowsHide: true });
  const appId = stdout.trim();
  if (!appId) return undefined;
  if (!windowsCodexAppId(appId)) throw new Error('Windows returned an invalid Codex app id.');
  return appId;
}

// Non-Store installs keep the bundled CLI beside ChatGPT.exe or Codex.exe. Classic ChatGPT does not.
export async function windowsNonStoreCodexExecutable(local = process.env.LOCALAPPDATA) {
  if (!local) return undefined;
  for (const root of [join(local, 'Programs', 'ChatGPT'), join(local, 'Programs', 'Codex')]) {
    if (!await firstFile([join(root, 'resources', 'codex.exe')])) continue;
    const exe = await firstFile([join(root, 'ChatGPT.exe'), join(root, 'Codex.exe')]);
    if (exe) return exe;
  }
}

export async function windowsCodexExecutable(local = process.env.LOCALAPPDATA) {
  return await windowsNonStoreCodexExecutable(local) ?? windowsPackageExecutable('Codex');
}

export function startWindowsTarget(target: string) {
  return runPowerShell("$ErrorActionPreference = 'Stop'; Start-Process -FilePath ([Console]::In.ReadToEnd())", target);
}

const codexActivator = [
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class PopactCodexActivator {',
  '  [ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  private interface IApplicationActivationManager {',
  '    [PreserveSig]',
  '    int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId, [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);',
  '  }',
  '  [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]',
  '  private class ApplicationActivationManager {}',
  '  public static void Activate(string appUserModelId, string arguments) {',
  '    uint processId;',
  '    int hr = ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(appUserModelId, arguments, 0, out processId);',
  '    if (hr < 0) Marshal.ThrowExceptionForHR(hr);',
  '  }',
  '}'
].join('\n');

export function activateWindowsCodex(appId: string, argument: string) {
  if (!windowsCodexAppId(appId)) return Promise.reject(new Error('Windows returned an invalid Codex app id.'));
  return runPowerShell([
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -TypeDefinition @'",
    codexActivator,
    "'@ -Language CSharp",
    '$target = [Console]::In.ReadToEnd()',
    '[PopactCodexActivator]::Activate($env:POPACT_APP_ID, $target) | Out-Null'
  ].join('\n'), argument, { ...process.env, POPACT_APP_ID: appId });
}

// Store protocol associations can identify the Windows activation broker instead of the app.
export async function windowsPackageExecutable(agent: 'Claude' | 'Codex') {
  const script = agent === 'Codex' ? [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$p = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1',
    'if (-not $p) {',
    "  $id = Get-StartApps | Where-Object { $_.AppID -like 'OpenAI.Codex_*!App' } | Select-Object -First 1 -ExpandProperty AppID",
    '  if ($id) {',
    "    $family = $id.Split('!')[0]",
    '    $p = Get-AppxPackage | Where-Object PackageFamilyName -eq $family | Select-Object -First 1',
    '  }',
    '}',
    'if ($p) {',
    '  $manifest = Get-AppxPackageManifest -Package $p.PackageFullName',
    '  $apps = @($manifest.Package.Applications.Application)',
    "  $app = $apps | Where-Object Id -eq 'App' | Select-Object -First 1",
    '  if (-not $app) {',
    "    $app = $apps | Where-Object { [IO.Path]::GetFileName($_.Executable) -in @('ChatGPT.exe', 'Codex.exe') } | Select-Object -First 1",
    '  }',
    "  if (-not $app.Executable) { throw 'The desktop package has no desktop executable in its manifest.' }",
    '  Join-Path $p.InstallLocation $app.Executable',
    '}'
  ].join('\n') : [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$p = Get-AppxPackage -Name Claude | Select-Object -First 1',
    'if ($p) {',
    '  $manifest = Get-AppxPackageManifest -Package $p.PackageFullName',
    "  $app = $manifest.Package.Applications.Application | Where-Object { [IO.Path]::GetFileName($_.Executable) -eq 'claude.exe' } | Select-Object -First 1",
    "  if (!$app.Executable) { throw 'The desktop package has no desktop executable in its manifest.' }",
    '  Join-Path $p.InstallLocation $app.Executable',
    '}'
  ].join('\n');
  return readPowerShellPath(script);
}

export async function firstFile(paths: (string | undefined)[]) {
  for (const path of paths) {
    if (path && await stat(path).then(info => info.isFile(), () => false)) return path;
  }
}

export function launchPackage(executable: string, url: string) {
  return new Promise<void>((done, reject) => {
    const child = spawn(executable, [url], { cwd: dirname(executable), detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); done(); });
  });
}
