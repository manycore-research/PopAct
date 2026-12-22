import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ClientUpdate, ReleaseSource } from '../shared/client-update';
import { UpdateRegistry } from './update-registry';

export function clientRelease(packaged: boolean, manifest: { version: string; source?: unknown; updateBaseUrl?: string }) {
  let source: ReleaseSource = 'unknown';
  if (!packaged) source = 'source';
  else if (manifest.source === 'official' || manifest.source === 'self-built') source = manifest.source;
  return { version: manifest.version, source, updateBaseUrl: source === 'official' ? manifest.updateBaseUrl : undefined };
}

interface UpdateOptions {
  current: string;
  suffix?: string;
  directory: string;
  notify: (state: ClientUpdate) => void;
  install: (path: string) => Promise<void>;
}

export class ClientUpdater {
  private state: ClientUpdate = { phase: 'checking' };
  private operation?: Promise<ClientUpdate>;
  private installer?: string;

  constructor(private readonly options: UpdateOptions, private readonly registry?: UpdateRegistry) {}

  private set(state: ClientUpdate) {
    this.state = state;
    this.options.notify(state);
    return state;
  }

  check(): ClientUpdate {
    if (this.operation || this.state.phase === 'ready' || this.state.phase === 'installing') return this.state;
    if (!this.options.suffix) return this.set({ phase: 'unsupported' });
    if (!this.registry) return this.set({ phase: 'unconfigured' });
    this.set({ phase: 'checking' });
    this.operation = this.run(this.options.suffix, this.registry).finally(() => { this.operation = undefined; });
    return this.state;
  }

  private async run(suffix: string, registry: UpdateRegistry) {
    let work: string | undefined;
    try {
      const release = await registry.latest(this.options.current, suffix);
      if (!release) return this.set({ phase: 'current' });
      this.set({ phase: 'downloading', version: release.version, percent: 0 });
      await mkdir(this.options.directory, { recursive: true, mode: 0o700 });
      work = await mkdtemp(join(this.options.directory, 'download-'));
      const path = join(work, release.filename);
      await registry.download(release, path, percent => {
        this.set({ phase: 'downloading', version: release.version, percent });
      });
      this.installer = path;
      return this.set({ phase: 'ready', version: release.version, percent: 100 });
    } catch (error) {
      if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
      console.warn('Client update failed', error instanceof Error ? error.message : 'Unknown failure');
      return this.set({ phase: 'error' });
    }
  }

  async install() {
    if (this.state.phase !== 'ready' || !this.installer) return this.state;
    this.set({ ...this.state, phase: 'installing' });
    try {
      await this.options.install(this.installer);
      return this.state;
    } catch (error) {
      console.warn('Could not install client update', error instanceof Error ? error.message : 'Unknown failure');
      this.installer = undefined;
      return this.set({ phase: 'error' });
    }
  }
}
