import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { injectStatsCardCsv } from '../stats-card-csv';
import { categoryAttachTables } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { MatrixCell, MatrixRow, StatsMatrix } from '../stats-matrix';
import { injectStatsRequest } from '../stats-query';
import {
  AnyViewResponse,
  CategoryAttach,
  isCategoryAttach,
  isViewResponse,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';

/** What the card asks: how often the categories sell together, and nothing else. */
const SPEC = { view: 'categoryAttach' } as const;

/** Fewest categories the card has something to say about: with one there is nothing to pair. */
const MIN_CATEGORIES = 2;

/** The text of a lift that cannot be told. */
const NONE = '–';

/**
 * How often the categories sell together (the card "Abbinamento tra categorie" of the tab
 * Baskets), read from the view `categoryAttach` with its own request: a matrix of the top-level
 * categories by the top-level categories where each line is a category ("delle vendite con…"),
 * each column another one ("…hanno anche") and each cell the share of the sales with the line
 * that also have the column (the colour is more intense where the share is higher; the diagonal
 * is empty), with the number of sales of each line at its end; under it the table of the
 * strongest pairs with the sales together, the share and the lift. It follows the period, the
 * hours and the stores of the filters (the category does not apply). It shows the extraction with
 * "Annulla", a failure with "Riprova" and an empty state when there is nothing to show (fewer
 * than two categories, or an answer that is not its own). It needs {@link StatsFilters}.
 */
@Component({
  selector: 'fc-stats-category-attach',
  imports: [StatsExtractionStatus, StatsGuide, StatsMatrix, TPipe, WidgetCard],
  templateUrl: './stats-category-attach.html',
  styleUrls: ['./stats-product-cards.css', './stats-basket-cards.css'],
})
export class StatsCategoryAttach {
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

  /** The categories of the answer, `null` while there are none (before the answer, nothing to show or another answer). */
  protected readonly result = computed<CategoryAttach | null>(() => {
    const response = this.stats.response();
    if (response === null || !isViewResponse(response) || response.view !== 'categoryAttach') {
      return null;
    }
    const { model } = viewAnswerOf(response);
    return isCategoryAttach(model) ? model : null;
  });
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.CATEGORY_ATTACH'));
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
      (result === null || result.categories.length < MIN_CATEGORIES)
      ? 'empty'
      : 'ready';
  });

  /** The card offers its CSV once it shows the categories. */
  protected readonly exportable = computed(
    () =>
      !this.waiting() &&
      this.error() === null &&
      (this.result()?.categories.length ?? 0) >= MIN_CATEGORIES,
  );

  /** Saves the CSV: the matrix of the shares and the table of the pairs. */
  protected exportCsv(): void {
    this.saveCsv(this.title(), categoryAttachTables(this.title(), this.result()!, this.texts), {
      days: viewAnswerOf(this.stats.response()!).meta.period,
    });
  }

  /** The note: what is read, how to read a cell and the fewest sales of a pair. */
  protected readonly note = computed(() => {
    const { sales, minTogether } = this.result()!;
    return this.i18n.t('STATS.CATEGORY_ATTACH.NOTE', {
      sales: this.format.quantity(sales),
      min: this.format.quantity(minTogether),
    });
  });

  /** The name of each category, in the order of the answer. */
  private readonly names = computed(() =>
    this.result()!.categories.map((category) => this.format.dimension('rootCategory', category.key)),
  );

  /** The matrix: the categories across the top and down the side, the sales of each line at its end. */
  protected readonly matrix = computed(() => {
    const { categories, cells } = this.result()!;
    const names = this.names();
    const rows: MatrixRow[] = categories.map((category, line) => ({
      label: names[line]!,
      cells: cells[line]!.map(
        (share) =>
          share === null
            ? null
            : ({ text: this.format.percent(share), level: share } satisfies MatrixCell),
      ),
      total: {
        text: this.format.quantity(category.sales),
        detail: this.format.percent(category.share),
      },
    }));
    return { columns: names, rows };
  });

  /** The lines of the table of the pairs, already written. */
  protected readonly pairs = computed(() => {
    const names = this.names();
    return this.result()!.pairs.map((pair) => ({
      from: names[pair.a]!,
      to: names[pair.b]!,
      together: this.format.quantity(pair.together),
      attach: this.format.percent(pair.attach),
      lift: pair.lift === null ? NONE : this.format.ratio(pair.lift),
    }));
  });
}
