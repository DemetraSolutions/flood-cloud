import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../../../shared/ui/button/button';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { EmptyState } from '../../../shared/ui/empty-state/empty-state';
import { CompareRow, statsRowOf } from '../compare/compare-views';
import { ChangeTexts, changeOf, glyphOf, StatsComparison } from '../stats-compare';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsTable, TableCell } from '../stats-table';
import { diffOf, growthOf } from './growth';

/**
 * The products that grew and declined the most against the reference period, by the change of
 * the sold in currency (see {@link growthOf}): a diverging bar chart (green up, red down; the
 * numbers are also in its data table) and a table for each side with the reference value, the
 * current one, the difference and the percentage the server computed ("nuovo" for what the
 * reference did not sell, "non più venduto" for what sold only then). It needs the comparison:
 * with it off it invites to turn it on.
 */
@Component({
  selector: 'fc-stats-growth',
  imports: [Button, Chart, EmptyState, StatsTable, TPipe],
  templateUrl: './stats-growth.html',
  styleUrl: './stats-growth.css',
})
export class StatsGrowth {
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the chart (already translated). */
  readonly caption = input.required<string>();
  /** The `id` of the query by product the ranking is read from. */
  readonly query = input.required<string>();
  /** What the comparison says of each row, `null` until there is one. */
  readonly comparison = input<StatsComparison | null>(null);
  /** The page is comparing (the user did not turn the comparison off). */
  readonly comparing = input(true);
  /** The data is being read. */
  readonly loading = input(false);

  private readonly model = computed(() => growthOf(this.comparison()?.queries[this.query()]));
  protected readonly truncated = computed(() => this.model().truncated);
  protected readonly money = (value: number): string => this.format.money(value);

  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  protected readonly chart = computed<ChartData>(() => {
    const { growth, decline } = this.model();
    const rows = [...growth, ...decline];
    return {
      categories: rows.map((row) => this.format.dimension('product', statsRowOf(row))),
      series: [
        {
          name: this.i18n.t('STATS.GROWTH.UP'),
          values: rows.map((row) => (diffOf(row) > 0 ? diffOf(row) : null)),
          tone: 'good',
        },
        {
          name: this.i18n.t('STATS.GROWTH.DOWN'),
          values: rows.map((row) => (diffOf(row) < 0 ? diffOf(row) : null)),
          tone: 'bad',
        },
      ],
    };
  });

  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.product'),
    this.i18n.t('STATS.GROWTH.REFERENCE'),
    this.i18n.t('STATS.GROWTH.CURRENT'),
    this.i18n.t('STATS.GROWTH.DIFFERENCE'),
    this.i18n.t('STATS.GROWTH.CHANGE'),
  ]);

  /** The change of a row: "non più venduto" for what sold only in the reference period. */
  private changeCell(row: CompareRow): TableCell {
    if (row.presence === 'a') {
      return { text: this.i18n.t('STATS.GROWTH.GONE'), change: { glyph: '', tone: 'bad' } };
    }
    const cell = changeOf(
      row.values['lineRevenue'],
      row.presence,
      this.comparison()?.queries[this.query()]?.truncated.a === true,
      'lineRevenue',
      this.changeTexts(),
    );
    return { text: cell.text, change: { glyph: glyphOf(cell), tone: cell.tone } };
  }

  private rowsOf(rows: readonly CompareRow[]): (string | TableCell)[][] {
    return rows.map((row) => {
      const values = row.values['lineRevenue']!;
      const diff = values.diff;
      return [
        this.format.dimension('product', statsRowOf(row)),
        this.format.money(values.a),
        this.format.money(values.b),
        `${diff > 0 ? '+' : ''}${this.format.money(diff)}`,
        this.changeCell(row),
      ];
    });
  }

  protected readonly growthRows = computed(() => this.rowsOf(this.model().growth));
  protected readonly declineRows = computed(() => this.rowsOf(this.model().decline));

  /** Turns the comparison on (with the previous period, the default). */
  protected turnOn(): void {
    this.filters.setComparison('previous');
  }
}
