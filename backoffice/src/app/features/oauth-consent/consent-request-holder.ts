import { Service } from '@angular/core';
import { isRequestId } from './oauth-consent.types';

/** How long a held request id is kept: the server forgets a pending request after 10 minutes. */
export const HOLD_MS = 10 * 60 * 1000;

/**
 * Keeps, in memory only, the id of the consent request that arrived in the URL fragment while the
 * user signs in. It is never written to a storage, a URL or a log; it is lost on a reload.
 */
@Service()
export class ConsentRequestHolder {
  private id: string | null = null;
  private heldAt = 0;

  /** Holds an id when it has the right shape (anything else is ignored). */
  hold(id: string): void {
    if (isRequestId(id)) {
      this.id = id;
      this.heldAt = Date.now();
    }
  }

  /** Returns the held id, if any and not too old, and forgets it. */
  take(): string | null {
    const id = this.id;
    this.id = null;
    return id !== null && Date.now() - this.heldAt <= HOLD_MS ? id : null;
  }
}
