import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { StatsResult } from '../stats.types';
import { TGM_KINDS, trendOf } from './trend';

/** A big number of the page. */
interface Figure {
  readonly id: 'games' | 'wins' | 'balance';
  readonly label: string;
  readonly value: string;
}

/**
 * The tobaccos, games and monopoly over time (by day, week or month, as the shared bar says): the
 * sold of each kind as stacked bars, and the games with what they sold, what they paid out and
 * their balance (the sold minus the winnings, as on the page of the wins) as lines, with the
 * three totals of the period. The kinds come from the category of the products; the games of the
 * balance are the products of type game, so the two can differ.
 */
@Component({
  selector: 'fc-stats-trend',
  imports: [Chart, TPipe],
  templateUrl: './stats-trend.html',
  styleUrl: './stats-trend.css',
})
export class StatsTrend {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** The answers of the page: `kinds`, `games` and `wins`. */
  readonly results = input.required<Readonly<Record<string, StatsResult>>>();

  private readonly trend = computed(() => {
    const { kinds, games, wins } = this.results();
    return trendOf(kinds, games, wins);
  });
  protected readonly truncated = computed(() => this.trend().truncated);
  protected readonly categories = computed(() => {
    const { dimension, periods } = this.trend();
    return periods.map((period) => this.format.dimension(dimension, { [dimension]: period }));
  });

  private kindName(kind: string | null): string {
    if (kind === null) {
      return this.i18n.t('STATS.TGM.TREND.KIND.OTHER');
    }
    return (TGM_KINDS as readonly string[]).includes(kind)
      ? this.i18n.t(`STATS.TGM.TREND.KIND.${kind}`)
      : kind;
  }

  protected readonly kinds = computed<ChartData>(() => ({
    categories: this.categories(),
    series: this.trend().kinds.map((one) => ({
      name: this.kindName(one.kind),
      values: one.values,
    })),
  }));

  protected readonly games = computed<ChartData>(() => {
    const { games, wins, balance } = this.trend();
    return {
      categories: this.categories(),
      series: [
        { name: this.i18n.t('STATS.TGM.TREND.SOLD'), values: games },
        { name: this.i18n.t('STATS.TGM.TREND.WINS'), values: wins },
        { name: this.i18n.t('STATS.TGM.TREND.BALANCE'), values: balance, dashed: true },
      ],
    };
  });

  protected readonly figures = computed<Figure[]>(() => {
    const { totals } = this.trend();
    return (['games', 'wins', 'balance'] as const).map((id) => ({
      id,
      label: this.i18n.t(`STATS.TGM.TREND.TOTAL.${id}`),
      value: this.format.measure('lineRevenue', totals[id]),
    }));
  });

  protected readonly formatMoney = computed(
    () => (value: number) => this.format.measure('lineRevenue', value),
  );
}
