import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { SelectOption } from '../../../shared/ui/select/select';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { comparisonOf, sideAOf, statsChangeOf } from '../stats-compare';
import { StatsChange, StatsDelta } from '../stats-delta';
import { StatsExportApi } from '../stats-export-api';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { csvOf, CsvTable, fileNameOf } from '../stats-export-csv';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { GRAINS } from '../stats-period';
import { STATS_REQUEST } from '../stats-request';
import { StatsResult } from '../stats.types';
import { TGM_KINDS, trendOf } from './trend';

const CSV_TYPE = 'text/csv;charset=utf-8';

/** A big number of the page. */
interface Figure {
  readonly id: 'games' | 'wins' | 'balance';
  readonly label: string;
  readonly value: string;
  /** Comparing, the change against the same total of the reference, and what that total was. */
  readonly change?: StatsChange;
  readonly reference?: string;
}

/**
 * The tobaccos, games and monopoly over time, in three cards of the grid of the page (the host is
 * `display: contents`, so each card is a cell of it): the three totals of the period (what the
 * games sold, what they paid out and their balance, the sold minus the winnings, as on the page of
 * the wins), the sold of each kind as stacked bars, and the games with what they sold, what they
 * paid out and their balance as lines. The kinds come from the category of the products; the games
 * of the balance are the products of type game, so the two can differ.
 *
 * Every card has the subtitle of the page under its title (the period and, comparing, the
 * reference), the guide in the info corner and "Esporta CSV" with what it shows (made here); the
 * two series by time also have the granularity (day, week, month), which the page reads again.
 * The cards follow the request of the page they are projected in ({@link STATS_REQUEST}): while the
 * extraction runs they show it, a failure is their error state with "Riprova"; without answers
 * they are loading and an answer with no period has the two charts empty. Comparing, each total
 * has its change against the same total computed from the rows of the reference.
 */
@Component({
  selector: 'fc-stats-trend',
  imports: [
    Chart,
    NgTemplateOutlet,
    StatsDelta,
    StatsExtractionStatus,
    StatsGuide,
    TPipe,
    WidgetCard,
  ],
  templateUrl: './stats-trend.html',
  styleUrls: ['../stats-control.css', './stats-trend.css'],
})
export class StatsTrend {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly exportApi = inject(StatsExportApi);
  /** The request of the page the cards are projected in. */
  protected readonly request = inject(STATS_REQUEST);

  /** The answers of the page (`kinds`, `games` and `wins`), `null` until they arrive. */
  readonly results = input.required<Readonly<Record<string, StatsResult>> | null>();

  private readonly trend = computed(() => {
    const results = this.results();
    return results === null ? null : trendOf(results['kinds'], results['games'], results['wins']);
  });
  /** The extraction runs, or the user cancelled it: the cards show it in place of their data. */
  protected readonly waiting = computed(() => this.request.loading() || this.request.cancelled());
  /** What the cards show: the failure, the extraction, loading until the answer, ready after it. */
  protected readonly state = computed<WidgetCardState>(() => {
    if (this.request.error() !== null) {
      return 'error';
    }
    return this.waiting() || this.trend() !== null ? 'ready' : 'loading';
  });
  /** What the two charts show: as the totals, and empty when the period has no data. */
  protected readonly chartState = computed<WidgetCardState>(() => {
    const state = this.state();
    return state === 'ready' && !this.waiting() && this.trend()!.periods.length === 0
      ? 'empty'
      : state;
  });
  /** A card offers its CSV once it shows its data. */
  protected readonly exportable = computed(() => this.state() === 'ready' && !this.waiting());
  protected readonly truncated = computed(() => this.trend()?.truncated === true);
  /** The line under the title of every card, the one of the page. */
  protected readonly subtitle = this.request.subtitle;
  protected readonly categories = computed(() => {
    const trend = this.trend();
    return trend === null
      ? []
      : trend.periods.map((period) =>
          this.format.dimension(trend.dimension, { [trend.dimension]: period }),
        );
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
    series: (this.trend()?.kinds ?? []).map((one) => ({
      name: this.kindName(one.kind),
      values: one.values,
    })),
  }));

  protected readonly games = computed<ChartData>(() => {
    const trend = this.trend();
    return {
      categories: this.categories(),
      series: [
        { name: this.i18n.t('STATS.TGM.TREND.SOLD'), values: trend?.games ?? [] },
        { name: this.i18n.t('STATS.TGM.TREND.WINS'), values: trend?.wins ?? [] },
        {
          name: this.i18n.t('STATS.TGM.TREND.BALANCE'),
          values: trend?.balance ?? [],
          dashed: true,
        },
      ],
    };
  });

  /** The totals of the reference, from its rows read the same way; `null` when the page does not compare. */
  private readonly totalsA = computed(() => {
    const queries = this.request.comparison()?.queries;
    const [kinds, games, wins] = [queries?.['kinds'], queries?.['games'], queries?.['wins']];
    return kinds === undefined || games === undefined || wins === undefined
      ? null
      : trendOf(sideAOf(kinds), sideAOf(games), sideAOf(wins)).totals;
  });

  /** What the reference is, for the line under a total: its days (read only while comparing). */
  private readonly referencePeriod = computed(() =>
    this.format.range(this.request.comparison()!.a.period),
  );

  protected readonly figures = computed<Figure[]>(() => {
    const trend = this.trend();
    const before = this.totalsA();
    return (['games', 'wins', 'balance'] as const).map((id) => {
      const value = trend?.totals[id] ?? 0;
      const money = (amount: number) => this.format.measure('lineRevenue', amount);
      const change =
        before === null
          ? null
          : statsChangeOf(comparisonOf(before[id], value), 'both', false, 'lineRevenue', {
              percent: this.format.percent,
              added: this.i18n.t('STATS.COMPARISON.NEW'),
              unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
            });
      return {
        id,
        label: this.i18n.t(`STATS.TGM.TREND.TOTAL.${id}`),
        value: money(value),
        // Nothing to say (both sides are 0) shows no badge.
        ...(change === null || change.text === '–'
          ? {}
          : {
              change,
              reference: this.i18n.t('STATS.COMPARISON.REFERENCE', {
                value: money(before![id]),
                period: this.referencePeriod(),
              }),
            }),
      };
    });
  });

  protected readonly formatMoney = computed(
    () => (value: number) => this.format.measure('lineRevenue', value),
  );

  /** The granularities, the automatic one first (it is the empty value). */
  protected readonly grainOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('STATS.FILTER.GRAIN_AUTO') },
    ...GRAINS.map((value) => ({
      value,
      label: this.i18n.t(`STATS.FILTER.GRAIN_${value.toUpperCase()}`),
    })),
  ]);
  protected readonly grain = computed(() => this.filters.grain() ?? '');

  /** The user chose the granularity of the series by time: the page reads it again. */
  protected pickGrain(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.filters.setGrain(GRAINS.find((grain) => grain === value) ?? null);
  }

  /** Saves the CSV of the totals. */
  protected exportFigures(): void {
    const money = (value: number) => ({ kind: 'amount' as const, value });
    const totals = this.trend()!.totals;
    this.save(this.i18n.t('STATS.TGM.TREND.FIGURES'), {
      title: this.i18n.t('STATS.TGM.TREND.FIGURES'),
      columns: [this.i18n.t('STATS.TGM.TREND.ITEM'), this.i18n.t('STATS.TGM.TREND.AMOUNT')],
      rows: this.figures().map((figure) => [figure.label, money(totals[figure.id])]),
    });
  }

  /** Saves the CSV of the sold by kind: a row per period. */
  protected exportKinds(): void {
    const { categories, series } = this.kinds();
    const title = this.i18n.t('STATS.TGM.TREND.BY_KIND');
    this.save(title, this.seriesTable(title, categories, series));
  }

  /** Saves the CSV of the games: a row per period. */
  protected exportGames(): void {
    const { categories, series } = this.games();
    const title = this.i18n.t('STATS.TGM.TREND.GAMES');
    this.save(title, this.seriesTable(title, categories, series));
  }

  private seriesTable(
    title: string,
    categories: readonly string[],
    series: ChartData['series'],
  ): CsvTable {
    return {
      title,
      columns: [this.i18n.t('STATS.TGM.TREND.PERIOD'), ...series.map((one) => one.name)],
      rows: categories.map((category, index) => [
        category,
        ...series.map((one) => ({ kind: 'amount' as const, value: one.values[index] })),
      ]),
    };
  }

  private save(title: string, table: CsvTable): void {
    const days = this.filters.resolved();
    const header =
      days === null
        ? []
        : [{ label: this.i18n.t('STATS.CARD.CSV_PERIOD'), value: this.format.range(days) }];
    const text = csvOf({ title, header, tables: [table] }, this.format.decimalSeparator());
    this.exportApi.saveText(text, CSV_TYPE, fileNameOf(title, 'csv', days));
  }
}
