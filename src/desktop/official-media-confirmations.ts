import { randomUUID } from 'node:crypto';
import type { OfficialMediaConfirmation } from '../shared/official-media';

interface PendingConfirmation {
  confirmation: OfficialMediaConfirmation;
  resolve(approved: boolean): void;
}

export class OfficialMediaConfirmations {
  private readonly pending: PendingConfirmation[] = [];
  private ready = false;

  constructor(private readonly send: (confirmation: OfficialMediaConfirmation | null) => void) {}

  connect() {
    this.ready = true;
    this.publish();
  }

  disconnect() {
    this.ready = false;
    this.cancelAll();
  }

  request(details: Omit<OfficialMediaConfirmation, 'id'>): Promise<boolean> {
    if (!this.ready) return Promise.reject(new Error('OFFICIAL_MEDIA_CONFIRMATION_UNAVAILABLE'));
    return new Promise(resolve => {
      this.pending.push({ confirmation: { ...details, id: randomUUID() }, resolve });
      if (this.pending.length === 1) this.publish();
    });
  }

  complete(id: unknown, approved: unknown) {
    const active = this.pending[0];
    if (!active || active.confirmation.id !== id || typeof approved !== 'boolean') return;
    this.pending.shift();
    active.resolve(approved);
    this.publish();
  }

  cancelAll() {
    if (!this.pending.length) return;
    for (const entry of this.pending.splice(0)) entry.resolve(false);
    this.publish();
  }

  private publish() {
    if (!this.ready) return;
    try {
      this.send(this.pending[0]?.confirmation ?? null);
    } catch {
      this.disconnect();
    }
  }
}
