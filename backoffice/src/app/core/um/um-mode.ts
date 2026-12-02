import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, linkedSignal, Service, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../api/api.types';
import { SessionService } from '../session/session.service';
import { removeSessionStorage } from '../storage';

/** Clicks on the name of the application that ask for the PIN. */
export const UM_CLICKS = 7;
/** Window, in milliseconds, in which those clicks must happen. */
export const UM_WINDOW_MS = 3000;
/** `sessionStorage` key the earlier, PIN-less version of the mode used: it is removed at startup. */
export const LEGACY_UM_KEY = 'fc.nonFiscalVisible';
/** Longest delay a browser timer accepts. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The elevated ("UM") mode (decision of 2026-11-30): while it is on, the statistics and the reads
 * of the sales include the non fiscal sales ("Preventivo", `nonFiscal=include`). The server owns
 * it: {@link UM_CLICKS} clicks on the name of the application within {@link UM_WINDOW_MS} open a
 * dialog that asks for the PIN of the user (`PUT /v1/me/stats-um`), and the elevation then lives
 * on the session of the server until the `expiresAt` it answered (`statsUmUntil` of
 * `GET /v1/me`). One click while it is on asks to turn it off (`DELETE /v1/me/stats-um`). The
 * mode ends by itself at the expiry (a timer), with sign-out (the profile is gone) and when the
 * server answers `UM_REQUIRED` (see {@link expire}). Nothing is kept in the browser.
 */
@Service()
export class UmMode {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private taps: number[] = [];

  /** End of the elevation in epoch milliseconds, `null` when the profile reports none. */
  private readonly until = computed(() => {
    const parsed = Date.parse(this.session.me()?.statsUmUntil ?? '');
    return Number.isNaN(parsed) ? null : parsed;
  });
  /** The clock of the mode: fresh whenever the end changes, then moved by the expiry timer. */
  private readonly now = linkedSignal<number | null, number>({
    source: this.until,
    computation: () => Date.now(),
  });

  /** Whether the mode is on: the non fiscal sales are asked for. */
  readonly active = computed(() => {
    const until = this.until();
    return until !== null && until > this.now();
  });
  /** Whether the dialog that asks for the PIN is open. */
  readonly pinOpen = signal(false);
  /** Whether the dialog that asks to turn the mode off is open. */
  readonly offOpen = signal(false);

  constructor() {
    removeSessionStorage(LEGACY_UM_KEY);
    // Wakes the mode at its expiry (again, when the expiry is further than a timer can wait).
    effect((onCleanup) => {
      const until = this.until();
      const now = this.now();
      if (until === null || until <= now) {
        return;
      }
      const timer = setTimeout(() => this.now.set(Date.now()), Math.min(until - now, MAX_TIMER_MS));
      onCleanup(() => clearTimeout(timer));
    });
  }

  /**
   * A click on the name of the application: with the mode on it asks to turn it off; otherwise
   * {@link UM_CLICKS} of them within {@link UM_WINDOW_MS} ask for the PIN. Users who cannot read
   * the statistics (the permission the server asks for) get nothing at all.
   *
   * @param now Time of the click in milliseconds (the clock, unless a test gives it).
   */
  brandClick(now: number = Date.now()): void {
    if (!this.session.can('stats:read')) {
      return;
    }
    if (this.active()) {
      this.taps = [];
      this.offOpen.set(true);
      return;
    }
    this.taps = [...this.taps.filter((tap) => now - tap < UM_WINDOW_MS), now];
    if (this.taps.length >= UM_CLICKS) {
      this.taps = [];
      this.pinOpen.set(true);
    }
  }

  /**
   * Turns the mode on with the PIN of the user.
   *
   * @param pin The PIN, 3 to 6 digits.
   * @throws ApiError `UM_PIN_INVALID` for a wrong PIN, `RATE_LIMITED` (with `retryAfterSeconds`)
   *   after too many attempts, or any other failure of the request.
   */
  async activate(pin: string): Promise<void> {
    const response = await firstValueFrom(
      this.http.put<ApiData<{ expiresAt: string }>>('/v1/me/stats-um', { pin }),
    );
    this.session.setStatsUmUntil(response.data.expiresAt);
  }

  /**
   * Turns the mode off on the server and here.
   *
   * @throws ApiError when the request fails (the mode then stays as it was).
   */
  async deactivate(): Promise<void> {
    await firstValueFrom(this.http.delete<void>('/v1/me/stats-um'));
    this.session.setStatsUmUntil(null);
  }

  /**
   * The server no longer honours the mode (`UM_REQUIRED`: the elevation is over): turns it off
   * here, without a request, so that the pages read again without the non fiscal sales.
   */
  expire(): void {
    this.taps = [];
    if (this.until() !== null) {
      this.session.setStatsUmUntil(null);
    }
  }
}
