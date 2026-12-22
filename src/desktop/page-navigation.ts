import { randomUUID } from 'node:crypto';
import type { PageRequest, StudioPage } from '../shared/navigation';
import { StudioError } from '../runtime/workspace';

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
