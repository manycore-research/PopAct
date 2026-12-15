export type ClientUpdate =
  | { phase: 'checking' | 'current' | 'error' | 'unconfigured' | 'unsupported' }
  | { phase: 'downloading' | 'ready' | 'installing'; version: string; percent: number };
