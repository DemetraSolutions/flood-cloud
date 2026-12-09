import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { injectStatsCardCsv } from '../stats-card-csv';
import { stoppedProductsTables } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';
import {
  AnyViewResponse,
  isStoppedProducts,
  isViewResponse,
  StoppedProducts,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';

/** What the card asks: the products that stopped selling, and nothing else. */
const SPEC = { view: 'stoppedProducts' } as const;

/** The text of a day that is not there. */
const NONE = '–';

/**
 * The products that stopped selling (the card "Prodotti fermi" of the tab Baskets), read from the
 * view `stoppedProducts` with its own request: the products sold in the previous period of equal
 * length and not in the chosen one. It shows the days of the previous period, how many products
 * are stopped and what they sold before, how many products sold in the chosen period, and a table
 * with, for each product, what it sold in the previous period (the sold, the quantity, the number
 * of sales) and the last day it sold. It follows the period, the hours and the stores of the
 * filters (the category does not apply). It shows the extraction with "Annulla", a failure with
 * "Riprova" (also when the server finds the request too heavy) and an empty state when there is
 * nothing to show (also for an answer that is not its own). It needs {@link StatsFilters}.
 */
@Component({
  selector: 'fc-stats-stopped-products',
  imports: [StatsExtractionStatus, StatsGuide, TPipe, WidgetCard],
  templateUrl: './stats-stopped-products.html',
  styleUrls: ['./stats-product-cards.css', './stats-basket-cards.css'],
})
export class StatsStoppedProducts {
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };
  private readonly saveCsv = injectStatsCardCsv();

  protected readonly stats = injectStatsRequest<AnyViewResponse>('stats/views/stream', () => {
    const body = this.filters.body();
    return body === null ? null : viewRequestOf(SPEC, body, null);
  });

  /** The products of the answer, `null` while there are none (before the answer, nothing to show or another answer). */
  protected readonly result = computed<StoppedProducts | null>(() => {
    const response = this.stats.response();
    if (response === null || !isViewResponse(response) || response.view !== 'stoppedProducts') {
      return null;
    }
    const { model } = viewAnswerOf(response);
    return isStoppedProducts(model) ? model : null;
  });
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.STOPPED_PRODUCTS'));
  protected readonly emptyTitle = computed(() => this.i18n.t('STATS.STOPPED_PRODUCTS.EMPTY'));
  /** Why there is nothing: the previous period sold nothing (no answer of the view) or every product kept selling. */
  protected readonly emptyMessage = computed(() =>
    this.result() === null ? this.i18n.t('STATS.STOPPED_PRODUCTS.EMPTY_NO_HISTORY') : null,
  );
  /** The extraction runs, or the user cancelled it. */
  protected readonly waiting = computed(() => this.stats.loading() || this.stats.cancelled());
  protected readonly error = computed(() =>
    this.stats.cancelled() ? null : this.stats.errorMessage(),
  );
  protected readonly state = computed<WidgetCardState>(() => {
    if (this.error() !== null) {
      return 'error';
    }
    const result = this.result();
    return !this.waiting() &&
      this.stats.response() !== null &&
      (result === null || result.products.length === 0)
      ? 'empty'
      : 'ready';
  });

  /** The card offers its CSV once it shows stopped products. */
  protected readonly exportable = computed(
    () =>
      !this.waiting() && this.error() === null && (this.result()?.products.length ?? 0) > 0,
  );

  /** Saves the CSV: the three figures and the products, the file saying the days of the previous period. */
  protected exportCsv(): void {
    const result = this.result()!;
    this.saveCsv(this.title(), stoppedProductsTables(result, this.texts), {
      days: viewAnswerOf(this.stats.response()!).meta.period,
      header: [
        {
          label: this.i18n.t('STATS.CARD.CSV_PREVIOUS_PERIOD'),
          value: this.format.range(result.previousDays),
        },
      ],
    });
  }

  /** The note: the definition and the days of the previous period. */
  protected readonly note = computed(() =>
    this.i18n.t('STATS.STOPPED_PRODUCTS.NOTE', {
      days: this.format.range(this.result()!.previousDays),
    }),
  );

  /** The three figures over the top of the table, already written. */
  protected readonly figures = computed(() => {
    const { totals, soldProducts } = this.result()!;
    return [
      { label: 'STATS.STOPPED_PRODUCTS.STOPPED', value: this.format.quantity(totals.products) },
      { label: 'STATS.STOPPED_PRODUCTS.WAS_SELLING', value: this.format.money(totals.previousRevenue) },
      { label: 'STATS.STOPPED_PRODUCTS.SOLD_PRODUCTS', value: this.format.quantity(soldProducts) },
    ];
  });

  /** The lines of the table, already written. */
  protected readonly lines = computed(() =>
    this.result()!.products.map((line) => ({
      name: this.format.dimension('product', line.key),
      code: typeof line.key['productCode'] === 'string' ? line.key['productCode'] : null,
      revenue: this.format.money(line.previousRevenue),
      quantity: this.format.quantity(line.previousQuantity),
      sales: this.format.quantity(line.previousSales),
      last: line.lastSoldDay === null ? NONE : this.format.dayMonth(line.lastSoldDay),
    })),
  );
}
