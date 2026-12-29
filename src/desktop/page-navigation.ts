import { randomUUID } from 'node:crypto';
import type { PageRequest, StudioPage } from '../shared/navigation';
import { StudioError } from '../runtime/workspace';

// The dev server reloads the entry page when an HMR update is no longer available.
export function isDevelopmentReload(devUrl: URL | undefined, event: Electron.WebContentsWillNavigateEventParams) {
  if (!devUrl || !event.isMainFrame || event.url !== devUrl.href) return false;
  if (!event.frame || event.frame.url !== devUrl.href) return false;
  return !event.initiator || event.initiator === event.frame;
}

export class PageNavigation {
  private pending?: { request: PageRequest; finish: (error?: Error) => void };

  constructor(private send: (request: PageRequest) => void) {}

  open(page: StudioPage): Promise<void> {
    this.pending?.finish(new StudioError('navigation_superseded', 'Another page was requested.'));
    const request = { id: randomUUID(), page };
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.pending = undefined;
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new StudioError('navigation_timeout', 'The renderer did not confirm the page.')), 8000);
      this.pending = { request, finish };
      try { this.send(request); }
      catch { finish(new StudioError('unavailable', 'The PopAct window is unavailable.')); }
    });
  }

  mounted({ id, page }: PageRequest) {
    if (this.pending?.request.id === id && this.pending.request.page === page) this.pending.finish();
  }
}
