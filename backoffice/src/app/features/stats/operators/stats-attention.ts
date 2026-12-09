import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { EmptyState } from '../../../shared/ui/empty-state/empty-state';
import { StatsFormat } from '../stats-format';
import { AttentionResult, AttentionRow, AttentionSignal } from '../stats-views';

/** What the card says before there is an answer (it is hidden then): nothing analysed, nothing to list. */
const NO_ATTENTION: AttentionResult = {
  minSales: 0,
  factor: 0,
  signals: [],
  rows: [],
  analysed: 0,
  flagged: 0,
  noSales: 0,
  truncated: false,
};

/** The card of the attention a {@link StatsAttention} draws: the two big numbers or the table. */
export type AttentionPart = 'figures' | 'table';

/** A figure of a row: the text, what it is compared with, and whether it is flagged. */
interface FigureView {
  /** The ratio (or the ticket) of the operator. */
  readonly value: string;
  /** What the store has, or the amount when there is nothing to take a ratio of (empty for none). */
  readonly reference: string;
  readonly flagged: boolean;
}

/** A row of the table, as texts. */
interface RowView {
  readonly key: string;
  readonly operator: string;
  readonly place: string;
  /** Why the row is never flagged (empty when it can be). */
  readonly caveat: string;
  readonly low: boolean;
  readonly sales: string;
  readonly revenue: string;
  readonly signals: readonly FigureView[];
  readonly ticket: FigureView;
}

/**
 * One card of the operators worth a look (what the server derived, the view `operatorAttention`), by `part`: two big
 * numbers (the operators that could be flagged and the ones that are), or a table with a row per
 * operator and store, the ones with most flags first. Each ratio shows the operator's value with the store's under it, and
 * a flagged one says so in words ("Da guardare"), not only with a colour. A row with too few sales
 * is greyed and says so. It also says when an answer was cut and when a row has no sales.
 */
@Component({
  selector: 'fc-stats-attention',
  imports: [EmptyState, NgTemplateOutlet, TPipe],
  templateUrl: './stats-attention.html',
  styleUrl: './stats-attention.css',
})
export class StatsAttention {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the table (already translated). */
  readonly caption = input.required<string>();
  /** The card to draw. */
  readonly part = input.required<AttentionPart>();
  /** What the server derived, `null` until there is an answer. */
  readonly result = input<AttentionResult | null>(null);

  private readonly model = computed(() => this.result() ?? NO_ATTENTION);
  protected readonly analysed = computed(() => this.format.quantity(this.model().analysed));
  protected readonly flagged = computed(() => this.format.quantity(this.model().flagged));
  protected readonly truncated = computed(() => this.model().truncated);
  protected readonly noSales = computed(() => this.model().noSales);
  protected readonly empty = computed(() => this.model().rows.length === 0);
  protected readonly minSales = computed(() => this.model().minSales);

  protected readonly headers = computed(() => [
    ...this.model().signals.map((id) => this.i18n.t(`STATS.ATTENTION.SIGNAL.${id}`)),
    this.i18n.t('STATS.COLUMN.averageTicket'),
  ]);

  /** A ratio of the operator: its percentage with the store's, or the amount when the operator has no sold to take it of. */
  private signalOf(cell: AttentionSignal): FigureView {
    if (cell.ratio === null) {
      return {
        value: '–',
        reference:
          cell.amount === 0
            ? ''
            : this.i18n.t('STATS.ATTENTION.AMOUNT', { value: this.format.money(cell.amount) }),
        flagged: false,
      };
    }
    return {
      value: this.format.percent(cell.ratio),
      reference: this.averageOf(
        cell.placeRatio === null ? null : this.format.percent(cell.placeRatio),
      ),
      flagged: cell.flagged,
    };
  }

  private averageOf(text: string | null): string {
    return this.i18n.t('STATS.ATTENTION.AVERAGE', { value: text ?? '–' });
  }

  private caveatOf(row: AttentionRow): string {
    if (row.noSales) {
      return this.i18n.t('STATS.ATTENTION.NO_SALES');
    }
    return row.lowSales ? this.i18n.t('STATS.ATTENTION.LOW_SALES', { count: this.minSales() }) : '';
  }

  protected readonly rows = computed<RowView[]>(() =>
    this.model().rows.map((row) => ({
      key: `${String(row.place['place'])}|${String(row.operator['operator'])}`,
      operator: this.format.dimension('operator', row.operator),
      place: this.format.dimension('place', row.place),
      caveat: this.caveatOf(row),
      low: row.lowSales,
      sales: this.format.quantity(row.salesCount),
      revenue: this.format.money(row.revenue),
      signals: row.signals.map((cell) => this.signalOf(cell)),
      ticket: {
        value: row.ticket.value === null ? '–' : this.format.money(row.ticket.value),
        reference: this.averageOf(
          row.ticket.place === null ? null : this.format.money(row.ticket.place),
        ),
        flagged: row.ticket.flagged,
      },
    })),
  );
}
