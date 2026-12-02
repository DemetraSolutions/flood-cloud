import { Component, input, output } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { StatsProgressBar } from '../stats/stats-progress-bar';
import { StatsProgress } from '../stats/stats-stream';

/**
 * The states of a CRM read around the content of a page (projected): the failure (or the
 * cancelled extraction) in place of it, with a retry, and, while the server works, the progress
 * bar ("Elaborazione: blocco n di m") with "Annulla". The content is marked busy while it is read.
 *
 * @example
 * <fc-crm-state [errorMessage]="stats.errorMessage()" [requestId]="stats.requestId()"
 *   [loading]="stats.loading()" [progress]="stats.progress()"
 *   (retry)="stats.reload()" (cancel)="stats.cancel()">…</fc-crm-state>
 */
@Component({
  selector: 'fc-crm-state',
  imports: [ErrorState, StatsProgressBar, TPipe],
  template: `
    @if (errorMessage(); as message) {
      <fc-error-state
        [title]="'ERRORS.GENERIC.TITLE' | t"
        [message]="message"
        [requestId]="requestId()"
        (retry)="retry.emit()"
      />
    } @else {
      @if (loading()) {
        <fc-stats-progress-bar [progress]="progress()" (cancel)="cancel.emit()" />
      }
      <div class="content" [attr.aria-busy]="loading() ? 'true' : null">
        <ng-content />
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--page-gap);
      min-inline-size: 0;
    }

    .content {
      display: flex;
      flex-direction: column;
      gap: var(--page-gap);
      min-inline-size: 0;
    }
  `,
})
export class CrmState {
  /** Message of the failure (already translated), `null` when there is none. */
  readonly errorMessage = input<string | null>(null);
  /** Request id of the failure, for support. */
  readonly requestId = input<string | null>(null);
  /** A request is running. */
  readonly loading = input(false);
  /** How far the running request is. */
  readonly progress = input<StatsProgress | null>(null);
  /** The user asks to read again. */
  readonly retry = output();
  /** The user asks to stop. */
  readonly cancel = output();
}
