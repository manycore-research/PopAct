import { join } from 'node:path';
import { z } from 'zod';
import type { LuxRealRegion } from '../shared/session';
import { GenerationJournal } from './generation-journal';

export const luxRealRegion = z.enum(['cn', 'global']);

const origins = { cn: 'https://www.luxreal.com', global: 'https://www.luxreal.ai' };

export function luxRealSite(region: LuxRealRegion) {
  // Keep existing session partitions and render journals for production sites.
  return { region, key: region === 'cn' ? 'production' : 'production-global', origin: origins[region] };
}
export type LuxRealSite = ReturnType<typeof luxRealSite>;

// Strip retired environment keys when loading preferences written by older clients.
const preferences = z.object({ production: luxRealRegion.optional() });
export function openSitePreferences(userData: string) {
  return new GenerationJournal<z.infer<typeof preferences>>(join(userData, 'luxreal-sites.json'),
    value => preferences.parse(value), () => ({}),
    stored => typeof stored === 'object' && stored !== null && Object.keys(stored).some(key => key !== 'production'));
}

export function suggestedRegion(country: string): LuxRealRegion | null {
  if (!/^[a-z]{2}$/i.test(country)) return null;
  return country.toUpperCase() === 'CN' ? 'cn' : 'global';
}

export async function resolveLoginRegion(saved: LuxRealRegion | undefined, system: LuxRealRegion,
  fetchCountry: (url: string, options: RequestInit) => Promise<Response>): Promise<LuxRealRegion> {
  if (saved) return saved;
  try {
    const response = await fetchCountry('https://api.country.is/', {
      headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(2000)
    });
    if (response.ok) {
      const body = await response.json();
      if (typeof body?.country === 'string') return suggestedRegion(body.country) ?? system;
    }
  } catch { /* The login page can still open using the system region. */ }
  return system;
}
