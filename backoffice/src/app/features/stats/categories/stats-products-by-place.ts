import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { injectStatsCardCsv } from '../stats-card-csv';
import { productsByPlaceTables } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { MatrixCell, MatrixRow, MatrixTotals, StatsMatrix } from '../stats-matrix';
import { injectStatsRequest } from '../stats-query';
import {
  AnyViewResponse,
  isProductsByPlace,
  isViewResponse,
  ProductsByPlace,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';

/** What the card asks: the best selling products by store, and nothing else. */
const SPEC = { view: 'productsByPlace' } as const;

/** Fewest stores the card has something to say about: with one store there is nothing to compare. */
const MIN_PLACES = 2;

/**
 * The best selling products by store (the card "Prodotti per punto vendita" of the tab Products),
 * read from the view `productsByPlace` with its own request, so the tables of the tab stay as
 * they are: a matrix of the products with the most sold (down the side) by store (across the top),
 * with the sold of each cell, its share of the sold of the product (the colour is more intense
 * where a store weighs more on the product), a dash where the product did not sell, and the total
 * of each product. It follows the period and the stores of the filters; the filters on what is
 * counted (the category of the tab) are the server's. It shows the extraction with "Annulla", a
 * failure with "Riprova" and an empty state when there is nothing to show (also for an answer that
 * is not its own); with a single store the card is not there at all. It needs {@link StatsFilters}.
 */
@Component({
  selector: 'fc-stats-products-by-place',
  imports: [StatsExtractionStatus, StatsGuide, StatsMatrix, TPipe, WidgetCard],
  templateUrl: './stats-products-by-place.html',
  styleUrl: './stats-product-cards.css',
})
export class StatsProductsByPlace {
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
  protected readonly result = computed<ProductsByPlace | null>(() => {
    const response = this.stats.response();
    if (response === null || !isViewResponse(response) || response.view !== 'productsByPlace') {
      return null;
    }
    const { model } = viewAnswerOf(response);
    return isProductsByPlace(model) ? model : null;
  });
  /** The answer is of a single store: there is nothing to compare, so the card is not there. */
  protected readonly single = computed(() => {
    const result = this.result();
    return result !== null && result.places.length < MIN_PLACES;
  });
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.PRODUCTS_BY_PLACE'));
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

  /** Saves the CSV: the sold of each product in each store with the totals, and the shares. */
  protected exportCsv(): void {
    this.saveCsv(this.title(), productsByPlaceTables(this.result()!, this.texts), {
      days: viewAnswerOf(this.stats.response()!).meta.period,
    });
  }

  /** The note: how many products and how to read a cell. */
  protected readonly note = computed(() =>
    this.i18n.t('STATS.PRODUCTS_BY_PLACE.NOTE', { limit: this.result()!.limit }),
  );

  /** The matrix: the stores across the top, the products with their cells, and the totals of the stores. */
  protected readonly matrix = computed(() => {
    const { places, products } = this.result()!;
    const rows: MatrixRow[] = products.map((product) => ({
      label: this.format.dimension('product', product.key),
      cells: product.cells.map((cell) =>
        cell === null
          ? null
          : ({
              text: this.format.money(cell.revenue),
              detail: cell.share === null ? undefined : this.format.percent(cell.share),
              level: cell.share ?? 0,
            } satisfies MatrixCell),
      ),
      total: { text: this.format.money(product.revenue) },
    }));
    const totals: MatrixTotals = {
      label: this.i18n.t('STATS.TOTAL'),
      cells: places.map((place) => ({ text: this.format.money(place.revenue) })),
      total: {
        text: this.format.money(products.reduce((sum, product) => sum + product.revenue, 0)),
      },
    };
    return {
      columns: places.map((place) => this.format.dimension('place', place.key)),
      rows,
      totals,
    };
  });
}
