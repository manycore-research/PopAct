import type { CodexLaunch } from '../../shared/codex-launch';
import type { Message } from '../i18n/locale';

const messages = {
  opening: 'home.codexOpening', waiting: 'home.codexWaiting', connected: 'home.codexConnected',
  expired: 'home.codexExpired', notInstalled: 'home.codexNotInstalled', desktop: 'home.codexDesktop',
  cli: 'home.codexCli', config: 'home.codexConfig', thread: 'home.codexThread', studio: 'home.codexStudio'
} as const;

export function codexLaunchMessage(launch: CodexLaunch, t: (key: Message, params?: Record<string, string>) => string) {
  if (launch.phase === 'idle') return '';
  if (launch.phase === 'conflict') return t('home.codexConflict', { location: launch.location });
  if (launch.phase !== 'error') return t(messages[launch.phase]);
  const message = t(messages[launch.reason]);
  return launch.detail ? message + '\n' + launch.detail : message;
}
