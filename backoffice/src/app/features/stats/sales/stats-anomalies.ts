import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { EmptyState } from '../../../shared/ui/empty-state/empty-state';
import { CardCsv } from '../stats-card-csv';
import { anomaliesTable } from '../stats-card-tables';
import { ChangeTexts } from '../stats-compare';
import { CsvTexts } from '../stats-export-tables';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { isDailyGrain } from '../stats-grain';
import { StatsModelCard } from '../stats-model-card';
import { STATS_REQUEST } from '../stats-request';
import { StatsTable } from '../stats-table';
import { anomaliesOf } from '../stats-views';
import { changeCellOf, ratioChangeOf } from './sales-changes';

/**
 * The anomalous days of the sold by day (the card "Giorni anomali"): the days that sold more or
 * less than the average of their weekday by more than the threshold of the server, each with what
 * it sold, what was expected and the distance in percent (with its arrow and colour). A period
 * with no such day says so. It draws what the server derived (`anomalies` of the view
 * `salesByDay`, the `model` of the request of the page it is projected in), so it is only there
 * by day and when the answer has it.
 */
@Component({
  selector: 'fc-stats-anomalies',
  imports: [EmptyState, StatsModelCard, StatsTable, TPipe],
  templateUrl: './stats-anomalies.html',
  styleUrl: './sales-cards.css',
})
export class StatsAnomalies {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly request = inject(STATS_REQUEST);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };

  /** The page reads its days one by one: the view only exists by day. */
  protected readonly daily = computed(() =>
    isDailyGrain(this.filters.body(), this.filters.grain()),
  );
  /** The anomalies of the answer with their threshold, `null` when it has none (an older server, nothing to show). */
  protected readonly found = computed(() => anomaliesOf(this.request.model()));
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.ANOMALIES'));

  /** The CSV of the anomalous days, `null` when there is none. */
  protected readonly csv = computed<CardCsv | null>(() => {
    const found = this.found();
    return found === null || found.anomalies.length === 0
      ? null
      : { tables: [anomaliesTable(this.title(), found, this.texts)] };
  });

  /** The note: what an anomalous day is, by the numbers of the server. */
  protected readonly note = computed(() => {
    const found = this.found()!;
    return this.i18n.t('STATS.ANOMALIES.NOTE', {
      threshold: this.format.percent(found.threshold),
      days: found.minDays,
    });
  });

  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.day'),
    this.i18n.t('STATS.COLUMN.weekday'),
    this.i18n.t('STATS.COLUMN.revenue'),
    this.i18n.t('STATS.ANOMALIES.EXPECTED'),
    this.i18n.t('STATS.ANOMALIES.DEVIATION'),
  ]);

  protected readonly rows = computed(() =>
    this.found()!.anomalies.map((one) => [
      this.format.dimension('day', { day: one.day }),
      this.format.code('weekday', String(one.weekday)),
      this.format.money(one.value),
      this.format.money(one.expected),
      changeCellOf(
        ratioChangeOf(one.value, one.expected, one.deviation, 'revenue', this.changeTexts()),
      ),
    ]),
  );
}
