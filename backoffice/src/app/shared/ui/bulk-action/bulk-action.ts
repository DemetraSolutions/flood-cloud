import { Component, computed, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { BulkApi } from '../../bulk/bulk-api';
import { BulkActionConfig, BulkItem, BulkResult } from '../../bulk/bulk.types';
import { failureMessage } from '../../forms/form-errors';
import { Button } from '../button/button';
import { Dialog } from '../dialog/dialog';
import { BulkSummary } from '../bulk-summary/bulk-summary';
import { ToastService } from '../toast/toast.service';

/**
 * Hosts one bulk action of a list page: the confirmation that says how many elements it reaches
 * and what it leaves out, the run (in blocks when the selection is larger than the limit of the
 * route), and the summary of what was done and what was skipped, with the reason of each. Place
 * it once per action, call {@link start} with the selected elements and reload the list on `done`.
 * An action that did everything only shows a toast; one that skipped something or stopped on a
 * failure opens the summary.
 */
@Component({
  selector: 'fc-bulk-action',
  imports: [BulkSummary, Button, Dialog, TPipe],
  templateUrl: './bulk-action.html',
  styleUrl: './bulk-action.css',
})
export class BulkAction {
  private readonly api = inject(BulkApi);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  /** What the action is: route, limit and texts. */
  readonly config = input.required<BulkActionConfig>();
  /** Emitted after a run that did at least one element: the page reads the list again. */
  readonly done = output<void>();

  private readonly items = signal<readonly BulkItem[]>([]);
  protected readonly confirmOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly summaryOpen = signal(false);
  protected readonly results = signal<readonly BulkResult[]>([]);
  protected readonly failure = signal<string | null>(null);
  protected readonly names = computed<ReadonlyMap<string, string>>(
    () => new Map(this.items().map((item) => [item.id, item.label])),
  );
  protected readonly count = computed(() => this.items().length);
  /** More ids than one call takes: the user is told it runs in several calls. */
  protected readonly blocks = computed(() => Math.ceil(this.count() / this.config().limit));

  /**
   * Opens the confirmation for some elements.
   *
   * @param items The selected elements (an empty selection does nothing).
   */
  start(items: readonly BulkItem[]): void {
    if (items.length === 0) {
      return;
    }
    this.items.set(items);
    this.confirmOpen.set(true);
  }

  protected async confirm(): Promise<void> {
    const config = this.config();
    this.busy.set(true);
    const run = await this.api.run(
      config.url,
      this.items().map((item) => item.id),
      config.limit,
    );
    this.busy.set(false);
    this.confirmOpen.set(false);
    this.results.set(run.results);
    this.failure.set(run.error === null ? null : failureMessage(this.i18n, run.error));
    const done = run.results.filter((result) => result.outcome === config.okOutcome).length;
    if (run.error === null && done === run.results.length) {
      this.toast.success(this.i18n.t(`${config.text}.DONE`, { count: done }));
    } else {
      this.summaryOpen.set(true);
    }
    if (done > 0) {
      this.done.emit();
    }
  }
}
