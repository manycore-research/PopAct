import { dirname, isAbsolute, join } from 'node:path';
import { activateWindowsCodex, firstFile, isWindowsAppsExecutable, launchPackage, startWindowsTarget, windowsCodexAppId,
  windowsCodexAppUserModelId, windowsCodexExecutable } from './windows-desktop';

function windowsCliPaths(app?: string) {
  if (!app || !isAbsolute(app)) return [];
  const resources = join(dirname(app), 'resources');
  return [join(resources, 'codex.exe'), join(resources, 'codex-cli', 'codex.exe'), join(resources, 'codex-cli', 'bin', 'codex.exe')];
}

async function settled(pending: Promise<unknown>) {
  try {
    await pending;
    return true;
  } catch {
    return false;
  }
}

async function windowsStartTarget(target: string) {
  if (process.platform !== 'win32') throw new Error('Windows protocol activation is unavailable.');
  await startWindowsTarget(target);
}

async function windowsActivate(appId: string, argument: string) {
  if (process.platform !== 'win32') throw new Error('Windows app activation is unavailable.');
  await activateWindowsCodex(appId, argument);
}

async function windowsAppId() {
  if (process.platform !== 'win32') return undefined;
  return windowsCodexAppUserModelId();
}

export function codexDesktop(findHandler: () => Promise<string | undefined>, openExternal: (url: string) => Promise<void>, {
  platform = process.platform, env = process.env, findPackage = () => windowsCodexExecutable(env.LOCALAPPDATA), launch = launchPackage,
  startTarget = windowsStartTarget, findAppId = windowsAppId, activate = windowsActivate
} = {}) {
  async function cli() {
    // undefined means the lookup completed and found no handler. A failed lookup is inconclusive.
    const desktop = await findHandler().catch(error => {
      if (platform !== 'win32') throw error;
      return null;
    });
    if (platform !== 'win32') {
      if (!desktop) return undefined;
      const resources = platform === 'darwin' ? join(desktop, 'Contents', 'Resources') : join(dirname(desktop), 'resources');
      return await firstFile([join(resources, 'codex-cli/CodexCLI.app/Contents/MacOS/codex'), join(resources, 'codex')]) ?? 'codex';
    }
    const packaged = !desktop ? await findPackage().catch(() => null) : undefined;
    if (desktop === undefined && packaged === undefined) {
      // A failed Start menu lookup is inconclusive. Only a completed miss means Codex is absent.
      const appId = await findAppId().catch(() => null);
      if (appId === undefined) return undefined;
    }
    const override = env.CODEX_CLI_PATH?.trim();
    const local = env.LOCALAPPDATA;
    const installed = await firstFile([
      override && isAbsolute(override) ? override : undefined,
      local && join(local, 'OpenAI', 'Codex', 'bin', 'codex.exe'),
      local && join(local, 'OpenAI', 'Codex', 'codex.exe'),
      local && join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
      ...windowsCliPaths(desktop ?? undefined),
      ...windowsCliPaths(packaged ?? undefined)
    ]);
    if (installed) return installed;
    // A handler may point at the Windows activation broker rather than the package.
    const fallback = desktop ? await findPackage().catch(() => undefined) : undefined;
    return await firstFile(windowsCliPaths(fallback)) ?? 'codex.exe';
  }

  async function open(url: string) {
    try {
      await openExternal(url);
    } catch (error) {
      if (platform !== 'win32') throw error;
      if (await settled(startTarget(url))) return;
      const executable = await findPackage().catch(() => undefined);
      if (executable && !isWindowsAppsExecutable(executable)) {
        await launch(executable, url);
        return;
      }
      const appId = windowsCodexAppId(await findAppId().catch(() => '') ?? '');
      if (!appId) throw error;
      try {
        await activate(appId, url);
      } catch {
        await startTarget('shell:AppsFolder\\' + appId);
      }
    }
  }
  return { cli, open };
}
