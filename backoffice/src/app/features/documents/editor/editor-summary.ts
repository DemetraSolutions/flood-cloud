import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { StatusBadge } from '../../../shared/ui/status-badge/status-badge';
import { DASH, formatAmount, formatDay, formatQuantity } from '../documents-format';
import { DocumentPreview } from './editor.types';

/** A problem the server found in the form, as the summary lists it. */
export interface SummaryProblem {
  /** The text for the user (already translated). */
  readonly text: string;
}

/**
 * What the server calculated for the document in the form (the preview): the number it would get,
 * the VAT summary and the totals, the amount due and the problems of the payments of an invoice,
 * the anomalies of the calculation and of the electronic invoice, what the invoice is made from
 * and what the invoice of a credit note has credited already. It only shows: no figure is
 * calculated here, and nothing is saved until the form is submitted.
 */
@Component({
  selector: 'fc-editor-summary',
  imports: [StatusBadge, TPipe],
  templateUrl: './editor-summary.html',
  styleUrl: './editor-summary.css',
})
export class EditorSummary {
  private readonly i18n = inject(I18nService);

  /** The last preview the server answered, `null` while there is none. */
  readonly preview = input<DocumentPreview | null>(null);
  /** A preview is being calculated. */
  readonly loading = input(false);
  /** What the server refused in the form (`422` of the preview). */
  readonly problems = input<readonly SummaryProblem[]>([]);
  readonly currency = input.required<string>();

  protected readonly invoice = computed(() => this.preview()?.invoice ?? null);
  protected readonly isInvoice = computed(() => this.preview()?.type === 'invoice');
  protected readonly issues = computed(() => this.preview()?.xml?.issues ?? []);
  protected readonly hasAdjustment = computed(() => this.preview()?.totals.adjustmentType != null);
  protected readonly anomalies = computed(() =>
    (this.preview()?.anomalies ?? []).map((anomaly) =>
      this.i18n.t(`DOCUMENTS.EDITOR.ANOMALY.${anomaly.code.toUpperCase()}`, {
        line: anomaly.line + 1,
        requested: formatQuantity(this.i18n, anomaly.requested ?? null),
        applied: formatQuantity(this.i18n, anomaly.applied ?? null),
        max: formatQuantity(this.i18n, anomaly.max ?? null),
      }),
    ),
  );
  protected readonly warnings = computed(() =>
    (this.invoice()?.warnings ?? []).map((warning) =>
      this.i18n.t(`DOCUMENTS.EDITOR.WARNING.${warning.issue.toUpperCase()}`, { amount: this.money(warning.amount ?? null) }),
    ),
  );
  protected readonly blocking = computed(() => (this.preview()?.sources?.blocking.length ?? 0) > 0);
  protected readonly creditWarning = computed(() => this.preview()?.credit?.warnings.includes('alreadyCredited') === true);

  protected money(value: number | null): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected taxText(rate: number, nature: string | null): string {
    return nature === null ? `${formatQuantity(this.i18n, rate)}%` : `${formatQuantity(this.i18n, rate)}% ${nature}`;
  }

  protected day(value: string | null): string {
    return formatDay(this.i18n, value);
  }

  protected text(value: string | null): string {
    return value ?? DASH;
  }
}
