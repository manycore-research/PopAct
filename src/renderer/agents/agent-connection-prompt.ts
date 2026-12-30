import type { StudioBridge } from '../../shared/project';
import projectConnectionCopy from '../i18n/dict/zh-CN/project-connection';
import type { getLanguageSnapshot } from '../i18n/locale';

type Translate = ReturnType<typeof getLanguageSnapshot>['t'];
export type McpConnectionSettings = Awaited<ReturnType<StudioBridge['getMcpConnection']>>;

export function projectConnectionText(t: Translate, key: keyof typeof projectConnectionCopy,
  params: Record<string, string> = {}) {
  const translated = t(key, params);
  if (translated !== key) return translated;
  // A window can retain an older dictionary after the connection UI is hot reloaded.
  return projectConnectionCopy[key].replace(/\{(\w+)\}/g, (token, name: string) => params[name] ?? token);
}

export function agentConnectionPrompt(t: Translate, connection: McpConnectionSettings, projectId?: string) {
  const config = JSON.stringify({ popact: connection }, null, 2);
  if (!projectId) return t('home.connectionPrompt', { config });
  const projectPrompt = projectConnectionText(t, 'agent.projectConnectionTarget', { projectId });
  return projectConnectionText(t, 'agent.projectConnectionPrompt', { config, projectPrompt });
}
