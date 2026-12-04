import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { CompareRow, statsRowOf } from '../compare/compare-views';
import { ChangeTexts, changeOf, glyphOf } from '../stats-compare';
import { StatsFormat } from '../stats-format';
import { StatsTable, TableCell } from '../stats-table';
import { GrowthResult } from '../stats-views';

/** The ranking of an answer with no products: what the card draws before there is a result. */
const NO_GROWTH: GrowthResult = { growth: [], decline: [], truncated: { a: false, b: false } };

/** The change of the sold of a row, in currency (the exact difference `B − A` of the comparison; the view always reads `lineRevenue`). */
function diffOf(row: CompareRow): number {
  return row.values['lineRevenue']!.diff;
}

/** The card of the growth a {@link StatsGrowth} draws: the chart, the products that grew or the ones that declined. */
export type GrowthPart = 'chart' | 'up' | 'down';

/**
 * One card of the products that grew and declined the most against the reference period, by the
 * change of the sold in currency (the result of the view `growth` of the server), by `part`: a diverging bar chart (green
 * up, red down; the numbers are also in its data table), or the table of one side with the
 * reference value, the current one, the difference and the percentage the server computed
 * ("nuovo" for what the reference did not sell, "non più venduto" for what sold only then). It
 * needs the comparison: the card of the block invites to turn it on when it is off.
 */
@Component({
  selector: 'fc-stats-growth',
  imports: [Chart, StatsTable, TPipe],
  templateUrl: './stats-growth.html',
  styleUrl: './stats-growth.css',
})
export class StatsGrowth {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the chart or the table (already translated). */
  readonly caption = input.required<string>();
  /** The card to draw. */
  readonly part = input.required<GrowthPart>();
  /** The result of the view, `null` until there is one. */
  readonly result = input<GrowthResult | null>(null);

  private readonly model = computed(() => this.result() ?? NO_GROWTH);
  /** A side had more products than the ranking reads (either of the two). */
  protected readonly truncated = computed(() => {
    const { a, b } = this.model().truncated;
    return a || b;
  });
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
      this.model().truncated.a,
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
}
