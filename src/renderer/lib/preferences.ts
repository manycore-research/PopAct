export const agentSetupKey = 'studio.home.agentsReviewed';

export function readPreference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export function removePreference(key: string) {
  try { localStorage.removeItem(key); return true; } catch { return false; }
}
