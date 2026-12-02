import { TestBed } from '@angular/core/testing';
import { SessionService } from '../app/core/session/session.service';

/** Turns the elevated ("UM") mode on for the signed-in user, as `PUT /v1/me/stats-um` would. */
export function activateUm(until: string = new Date(Date.now() + 3_600_000).toISOString()): void {
  TestBed.inject(SessionService).setStatsUmUntil(until);
}

/** Turns the elevated ("UM") mode off. */
export function deactivateUm(): void {
  TestBed.inject(SessionService).setStatsUmUntil(null);
}
