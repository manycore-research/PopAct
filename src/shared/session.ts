const DAY = 86_400_000;

export type LuxRealRegion = 'cn' | 'global';

export const luxRealHostnames = { cn: 'www.luxreal.com', global: 'www.luxreal.ai' } as const;

export interface LuxRealSession {
  kind: 'signed-in';
  region: LuxRealRegion;
  siteKey: string;
  id: string;
  name: string;
  avatar: string | null;
  availableCredit: number | null;
}

export type SessionState =
  | { kind: 'welcome' }
  | { kind: 'guest' }
  | LuxRealSession;

export function restoreSession(record: unknown, now = Date.now()): SessionState {
  if (record && typeof record === 'object' && 'kind' in record && record.kind === 'skipped' &&
      'since' in record && typeof record.since === 'number' && Number.isSafeInteger(record.since) &&
      record.since > 0 && record.since <= now && now < record.since + 7 * DAY) return { kind: 'guest' };
  return { kind: 'welcome' };
}
