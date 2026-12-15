export type CodexLaunch =
  | { phase: 'idle' | 'opening' | 'waiting' | 'connected' | 'expired' }
  | { phase: 'conflict'; location: string }
  | { phase: 'error'; reason: 'notInstalled' | 'desktop' | 'cli' | 'config' | 'thread' | 'studio'; detail?: string };

export function codexLaunchError(reason: Extract<CodexLaunch, { phase: 'error' }>['reason'], error?: unknown): CodexLaunch {
  // Deep links can contain the user's entire draft. Only show the first line of the diagnostic.
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const detail = message.trim().split(/[\r\n]/, 1)[0].replace(/codex:\/\/[^\s]+/gi, 'codex://…').slice(0, 320);
  return { phase: 'error', reason, ...(detail && { detail }) };
}
