import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Sparkline } from '../../../shared/ui/sparkline/sparkline';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { ChangeTexts } from '../stats-compare';
import { StatsDelta } from '../stats-delta';
import { injectStatsCardCsv } from '../stats-card-csv';
import { priceTrendTables } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { grainOf, periodMaxDays } from '../stats-period';
import { injectStatsRequest } from '../stats-query';
import {
  AnyViewResponse,
  isProductPriceTrend,
  isViewResponse,
  ProductPriceTrend,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';
import { ratioChangeOf } from '../sales/sales-changes';

/** What the card asks: the average price of the best selling products, by the granularity of the page. */
const SPEC = { view: 'productPriceTrend', grain: true } as const;

/** The text of a figure that is not there (no price, no change). */
const NONE = '–';

/**
 * The average sale price of the best selling products over time (the card "Prezzo medio di
 * vendita nel tempo" of the tab Products), read from the view `productPriceTrend` with its own
 * request, so the tables of the tab stay as they are: for each product the average price of the
 * period (the sold over the quantity, VAT included, after the discounts), the first and the last
 * price, the change between them and a small line of the price in each day, week or month (a
 * period without sales is a gap). It follows the period, the stores and the granularity of the
 * filters (by day up to 62 days of period, by week or month beyond). It shows the extraction with
 * "Annulla", a failure with "Riprova" and an empty state when there is nothing to show (also for an
 * answer that is not its own). It needs {@link StatsFilters}.
 */
@Component({
  selector: 'fc-stats-price-trend',
  imports: [StatsDelta, StatsExtractionStatus, StatsGuide, Sparkline, TPipe, WidgetCard],
  templateUrl: './stats-price-trend.html',
  styleUrl: './stats-product-cards.css',
})
export class StatsPriceTrend {
  protected readonly none = NONE;
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };
  private readonly saveCsv = injectStatsCardCsv();

  /** The filters to send with the granularity of the series, `null` while the filters have no period. */
  private readonly asked = computed(() => {
    const body = this.filters.body();
    return body === null
      ? null
      : { body, grain: grainOf(this.filters.grain(), periodMaxDays(body)) };
  });
  protected readonly stats = injectStatsRequest<AnyViewResponse>('stats/views/stream', () => {
    const asked = this.asked();
    return asked === null ? null : viewRequestOf(SPEC, asked.body, null, asked.grain);
  });

  /** The prices of the answer, `null` while there are none (before the answer, nothing to show or another answer). */
  protected readonly result = computed<ProductPriceTrend | null>(() => {
    const response = this.stats.response();
    if (response === null || !isViewResponse(response) || response.view !== 'productPriceTrend') {
      return null;
    }
    const { model } = viewAnswerOf(response);
    return isProductPriceTrend(model) ? model : null;
  });
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.PRICE_TREND'));
  /** The extraction runs, or the user cancelled it. */
  protected readonly waiting = computed(() => this.stats.loading() || this.stats.cancelled());
  protected readonly error = computed(() =>
    this.stats.cancelled() ? null : this.stats.errorMessage(),
  );
  protected readonly state = computed<WidgetCardState>(() => {
    if (this.error() !== null) {
      return 'error';
    }
    return !this.waiting() && this.stats.response() !== null && this.result() === null
      ? 'empty'
      : 'ready';
  });

  /** The card offers its CSV once it shows its products. */
  protected readonly exportable = computed(
    () => !this.waiting() && this.error() === null && this.result() !== null,
  );

  /** Saves the CSV: the prices of each product, and its average price in each period. */
  protected exportCsv(): void {
    this.saveCsv(this.title(), priceTrendTables(this.result()!, this.texts), {
      days: viewAnswerOf(this.stats.response()!).meta.period,
    });
  }

  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  /** The money of a price, a dash where there is none. */
  private price(value: number | null): string {
    return value === null ? NONE : this.format.money(value);
  }

  /** The lines of the table, already written. */
  protected readonly lines = computed(() =>
    this.result()!.lines.map((line) => {
      const name = this.format.dimension('product', line.key);
      return {
        name,
        average: this.price(line.averagePrice),
        first: this.price(line.first),
        last: this.price(line.last),
        // The server only answers a change when it has the two prices it is made of.
        change:
          line.change === null
            ? null
            : {
                ...ratioChangeOf(
                  line.last!,
                  line.first!,
                  line.change,
                  'lineRevenue',
                  this.changeTexts(),
                ),
                // A price that goes up is neither good nor bad in itself: no colour.
                tone: 'none' as const,
              },
        prices: line.prices,
        spark: this.i18n.t('STATS.PRICE_TREND.SPARK', { product: name }),
      };
    }),
  );
}
