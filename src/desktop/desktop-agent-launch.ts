import { join } from 'node:path';
import { firstFile, launchPackage, windowsPackageExecutable, windowsWorkBuddyExecutable } from './windows-desktop';
import type { DesktopAgent } from '../shared/project';
import type { CodexConfiguration } from './codex-launch';

const imageWorkflow = 'When connected, invite me to send a reference image. The first reference image in this chat, even with no text '
  + 'or attached now, requests a new PopAct project. Follow the PopAct skills, call create_project with generating: true, '
  + 'open the returned projectId and add the first models with update_scene in the same turn without asking. '
  + 'Use later references in that project. Follow explicit requests including connection checks only.';

const verify = 'Verify with open_popact and list_projects. On failure report the error and stop.';

export function desktopAgentLaunchUrl(agent: DesktopAgent, connection?: CodexConfiguration['connection'], retestPrompt?: string) {
  if (agent === 'WorkBuddy') {
    const url = new URL('workbuddy://task');
    const workflow = retestPrompt ?? (connection ? imageWorkflow : 'Report the connection status.');
    const prompt = 'Use the configured popact MCP server. Find its list_projects tool and call it to verify the connection. '
      + 'If the tool is unavailable or needs authorization, use ToolSearch to load workbuddy_request_mcp_connection '
      + 'and call it with {"servers":["popact"]}. After a connected result, discover and retry list_projects. '
      + 'Keep tool discovery quiet. If the connection card is unavailable or trust is pending, present a brief first-time setup guide in my language: open MCP Servers in WorkBuddy, '
      + 'select popact, choose Trust if prompted, and connect. If popact is missing, reopen WorkBuddy to reload its configuration. '
      + 'End the setup guide by asking me to return to PopAct and open a new WorkBuddy chat after enabling popact. Then wait. '
      + 'If I skip the request or the connection fails, report the result and stop. '
      + 'After successful verification: ' + workflow + ' Reply in my language.';
    url.searchParams.set('action', 'start');
    url.searchParams.set('prompt', prompt);
    url.searchParams.set('promptAnimation', 'none');
    return url.href;
  }

  const url = new URL('claude://code/new');
  const workflow = retestPrompt ?? (connection ? imageWorkflow : 'Report the connection status.');
  url.searchParams.set('q', 'Use the configured popact MCP server. ' + verify + ' ' + workflow + ' Reply in my language.');
  return url.href;
}

async function windowsClaudeExecutable() {
  const local = process.env.LOCALAPPDATA;
  const installed = local && await firstFile([
    join(local, 'AnthropicClaude', 'claude.exe'),
    join(local, 'Programs', 'Claude', 'Claude.exe')
  ]);
  return installed || await windowsPackageExecutable('Claude');
}

export async function launchDesktopAgent(agent: DesktopAgent, url: string, openExternal: (url: string) => Promise<void>, {
  platform = process.platform, findExecutable = agent === 'WorkBuddy' ? windowsWorkBuddyExecutable : windowsClaudeExecutable,
  launch = launchPackage
} = {}) {
  if (platform === 'win32' && agent === 'WorkBuddy') {
    // The shell can accept the URL before WorkBuddy reports a startup failure.
    const executable = await findExecutable().catch(() => undefined);
    if (executable) {
      try {
        await launch(executable, url);
        return;
      } catch {
        // The registered protocol may still open another installation.
      }
    }
    await openExternal(url);
    return;
  }

  try {
    await openExternal(url);
  } catch (error) {
    if (platform !== 'win32') throw error;
    const executable = await findExecutable();
    if (!executable) throw error;
    await launch(executable, url);
  }
}
