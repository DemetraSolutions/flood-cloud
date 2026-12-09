import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { injectStatsCardCsv } from '../stats-card-csv';
import { productPairsTable } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';
import {
  AnyViewResponse,
  isProductPairs,
  isViewResponse,
  PairProduct,
  ProductPairs,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';

/** What the card asks: the pairs of products sold together, and nothing else. */
const SPEC = { view: 'productPairs' } as const;

/**
 * The products sold together (the card "Prodotti venduti insieme" of the tab Baskets), read from
 * the view `productPairs` with its own request: a table of the pairs of products that appear in
 * the same sale, with the sales together, the support (the share of all the sales), the
 * confidence from the first product to the second and from the second to the first (the share of
 * the sales of one that contain the other) and the lift (how much more often they sell together
 * than chance says). The note says how many sales and how many products were read and the fewest
 * sales a pair needs. It follows the period, the hours and the stores of the filters (the category
 * does not apply). It shows the extraction with "Annulla", a failure with "Riprova" and an empty
 * state when there is nothing to show (also for an answer that is not its own). It needs
 * {@link StatsFilters}.
 */
@Component({
  selector: 'fc-stats-product-pairs',
  imports: [StatsExtractionStatus, StatsGuide, TPipe, WidgetCard],
  templateUrl: './stats-product-pairs.html',
  styleUrls: ['./stats-product-cards.css', './stats-basket-cards.css'],
})
export class StatsProductPairs {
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

  /** The pairs of the answer, `null` while there are none (before the answer, nothing to show or another answer). */
  protected readonly result = computed<ProductPairs | null>(() => {
    const response = this.stats.response();
    if (response === null || !isViewResponse(response) || response.view !== 'productPairs') {
      return null;
    }
    const { model } = viewAnswerOf(response);
    return isProductPairs(model) ? model : null;
  });
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.PRODUCT_PAIRS'));
  /** The title of the empty state: with an answer it names the fewest sales a pair needs. */
  protected readonly emptyTitle = computed(() => {
    const result = this.result();
    return result === null
      ? null
      : this.i18n.t('STATS.PRODUCT_PAIRS.EMPTY', { min: this.format.quantity(result.minTogether) });
  });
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
      (result === null || result.pairs.length === 0)
      ? 'empty'
      : 'ready';
  });

  /** The card offers its CSV once it shows pairs. */
  protected readonly exportable = computed(
    () => !this.waiting() && this.error() === null && (this.result()?.pairs.length ?? 0) > 0,
  );

  /** Saves the CSV: a row per pair of products. */
  protected exportCsv(): void {
    this.saveCsv(this.title(), [productPairsTable(this.title(), this.result()!, this.texts)], {
      days: viewAnswerOf(this.stats.response()!).meta.period,
    });
  }

  /** The note: the sales and the products read, and the fewest sales of a pair. */
  protected readonly note = computed(() => {
    const { sales, consideredProducts, minTogether } = this.result()!;
    return this.i18n.t('STATS.PRODUCT_PAIRS.NOTE', {
      sales: this.format.quantity(sales),
      products: this.format.quantity(consideredProducts),
      min: this.format.quantity(minTogether),
    });
  });

  /** A product of a pair: its name and its code (`null` without one). */
  private productOf(product: PairProduct): { name: string; code: string | null } {
    return { name: this.format.dimension('product', product), code: product.productCode };
  }

  /** The lines of the table, already written. */
  protected readonly lines = computed(() =>
    this.result()!.pairs.map((pair) => ({
      a: this.productOf(pair.a),
      b: this.productOf(pair.b),
      together: this.format.quantity(pair.together),
      support: this.format.percent(pair.support),
      confidenceAB: this.format.percent(pair.confidenceAB),
      confidenceBA: this.format.percent(pair.confidenceBA),
      lift: this.format.ratio(pair.lift),
    })),
  );
}
