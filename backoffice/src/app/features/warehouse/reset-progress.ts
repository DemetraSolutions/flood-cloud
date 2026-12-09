import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { formatQuantity } from '../documents/documents-format';
import { formatDateTime } from './warehouse-format';
import { errorKey, isActive, percentOf, phaseKey, ResetJob, stateKey, stateTone } from './reset.types';

/**
 * The progress of a reset job: the state, the phase in words (the movements are being deleted, then the stock is being
 * recalculated), a progress bar (indeterminate while the server has no estimate), the counts and, when it is over, the
 * outcome (done, or failed with a generic reason). The page that holds it does the reading.
 */
@Component({
  selector: 'fc-reset-progress',
  imports: [StatusBadge, TPipe],
  templateUrl: './reset-progress.html',
  styleUrl: './reset-progress.css',
})
export class ResetProgress {
  protected readonly i18n = inject(I18nService);

  /** The job. */
  readonly job = input.required<ResetJob>();

  protected readonly active = computed(() => isActive(this.job()));
  protected readonly percent = computed(() => percentOf(this.job()));
  protected readonly stateText = computed(() => this.i18n.t(stateKey(this.job().state)));
  protected readonly tone = computed(() => stateTone(this.job().state));
  protected readonly phaseText = computed(() => this.i18n.t(phaseKey(this.job().phase)));
  protected readonly errorText = computed(() => {
    const error = this.job().error;
    return error === null ? null : this.i18n.t(errorKey(error, this.job().phase));
  });
  protected readonly movements = computed(() => this.count(this.job().progress.movementsDeleted, this.job().progress.movementsTotal));
  protected readonly products = computed(() => this.count(this.job().progress.productsProcessed, this.job().progress.productsTotal));
  protected readonly finished = computed(() => formatDateTime(this.i18n, this.job().finishedAt));

  /** "n of about m" when the estimate is known, else just "n". */
  private count(done: number, total: number | null): string {
    const current = formatQuantity(this.i18n, done);
    return total === null ? current : this.i18n.t('WAREHOUSE.RESET.OF_ABOUT', { done: current, total: formatQuantity(this.i18n, total) });
  }
}
