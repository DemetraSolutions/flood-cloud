import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData } from '../../shared/ui/chart/chart.types';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { StatsExport } from '../stats/stats-export';
import { StatsFilters } from '../stats/stats-filters';
import { StatsFormat } from '../stats/stats-format';
import { StatsGuide } from '../stats/stats-guide';
import { injectStatsRequest } from '../stats/stats-query';
import { StatsTable } from '../stats/stats-table';
import { formatDay, formatMonth } from './crm-format';
import { CrmState } from './crm-state';
import { CrmOverviewAnswer, RFM_SEGMENTS } from './crm.types';

/** The groups of customers of the overview's KPI, in order. */
const FIGURES = ['active', 'new', 'returning', 'dormant'] as const;

/**
 * The overview of the CRM (`groups/:groupId/crm`): how many customers were active in the period
 * and how many of them are new, returning or dormant; how often they came and how concentrated the
 * revenue is; how many sales carry an identified customer, month by month; the cohorts (what share
 * of the customers of a month came back after 1, 3, 6 and 12 months); the RFM segments with their
 * meaning; the loyalty cards, when the caller may see them; and the horizon of every number (the
 * profiling window of the group and the history). The server computes everything on demand and
 * the page keeps only the answer in view: it is dropped when the page is left or the group
 * changes. The "Esporta" menu is for who holds `crm:export`.
 */
@Component({
  selector: 'fc-crm-overview',
  imports: [Can, Chart, CrmState, RouterLink, Skeleton, StatsExport, StatsGuide, StatsTable, TPipe],
  templateUrl: './crm-overview.html',
  styleUrl: './crm-overview.css',
})
export class CrmOverview {
  protected readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  protected readonly stats = injectStatsRequest<CrmOverviewAnswer>(
    'crm/overview/stream',
    () => this.filters.body(),
    (answer) => answer.meta.period,
  );
  protected readonly answer = this.stats.response;
  protected readonly loading = this.stats.loading;

  private readonly language = computed(() => this.i18n.language() ?? DEFAULT_LANGUAGE);
  protected readonly exportSource = computed(() => {
    const query = this.filters.body();
    return query === null || this.answer() === null ? null : { query };
  });
  protected readonly percent = (value: number | null): string =>
    value === null ? '–' : this.format.percent(value);
  protected readonly percentChart = (value: number): string => this.format.percent(value);
  protected readonly quantityChart = (value: number): string => this.format.quantity(value);
  protected readonly segments = RFM_SEGMENTS;

  /** The horizons of the numbers, in words. */
  protected readonly horizons = computed(() => {
    const { meta } = this.answer()!;
    const day = (value: string) => formatDay(value, this.language());
    return {
      window: this.i18n.t('CRM.OVERVIEW.HORIZON_WINDOW', {
        months: meta.window.months,
        from: day(meta.window.from),
        to: day(meta.window.to),
      }),
      history:
        meta.dataSince === null
          ? this.i18n.t('CRM.OVERVIEW.HORIZON_HISTORY_NONE')
          : this.i18n.t('CRM.OVERVIEW.HORIZON_HISTORY', { since: day(meta.dataSince) }),
    };
  });

  protected readonly figures = computed(() => {
    const { customers } = this.answer()!;
    const day = formatDay(customers.dormant.asOf, this.language());
    return FIGURES.map((id) => {
      switch (id) {
        case 'active':
          return { id, value: this.format.quantity(customers.active), note: null };
        case 'dormant':
          return {
            id,
            value: this.format.quantity(customers.dormant.customers),
            note: this.i18n.t('CRM.OVERVIEW.DORMANT_AS_OF', { day }),
          };
        default:
          return {
            id,
            value: this.format.quantity(customers[id].customers),
            note: this.format.money(customers[id].revenue),
          };
      }
    });
  });

  // Frequency ------------------------------------------------------------------------------

  protected readonly frequencyHeaders = computed(() =>
    ['BUCKET', 'CUSTOMERS', 'REVENUE', 'SHARE'].map((key) =>
      this.i18n.t(`CRM.OVERVIEW.COLUMN.${key}`),
    ),
  );
  protected readonly frequencyRows = computed(() =>
    this.answer()!.frequency.map((row) => [
      this.i18n.t(`CRM.OVERVIEW.BUCKET.${row.bucket}`),
      this.format.quantity(row.customers),
      this.format.money(row.revenue),
      this.percent(row.share),
    ]),
  );
  protected readonly frequencyChart = computed<ChartData>(() => ({
    categories: this.answer()!.frequency.map((row) =>
      this.i18n.t(`CRM.OVERVIEW.BUCKET.${row.bucket}`),
    ),
    series: [
      {
        name: this.i18n.t('CRM.OVERVIEW.COLUMN.CUSTOMERS'),
        values: this.answer()!.frequency.map((row) => row.customers),
      },
    ],
  }));

  // Concentration --------------------------------------------------------------------------

  protected readonly concentration = computed(() => {
    const { concentration } = this.answer()!;
    return [
      {
        id: 'customers',
        label: 'CUSTOMERS',
        value: this.format.quantity(concentration.customers),
        note: null,
      },
      {
        id: 'revenue',
        label: 'REVENUE',
        value: this.format.money(concentration.revenue),
        note: null,
      },
      {
        id: 'top10',
        label: 'TOP10',
        value: this.percent(concentration.top10.share),
        note: this.i18n.t('CRM.OVERVIEW.TOP_NOTE', {
          customers: concentration.top10.customers,
          revenue: this.format.money(concentration.top10.revenue),
        }),
      },
      {
        id: 'top10Percent',
        label: 'TOP10_PERCENT',
        value: this.percent(concentration.top10Percent.share),
        note: this.i18n.t('CRM.OVERVIEW.TOP_NOTE', {
          customers: concentration.top10Percent.customers,
          revenue: this.format.money(concentration.top10Percent.revenue),
        }),
      },
    ];
  });

  // Identification -------------------------------------------------------------------------

  protected readonly identificationChart = computed<ChartData>(() => {
    const { months } = this.answer()!.identification;
    return {
      categories: months.map((month) => formatMonth(month.month, this.language())),
      series: [
        {
          name: this.i18n.t('CRM.OVERVIEW.COLUMN.SALES_SHARE'),
          values: months.map((month) => month.salesShare),
        },
        {
          name: this.i18n.t('CRM.OVERVIEW.COLUMN.REVENUE_SHARE'),
          values: months.map((month) => month.revenueShare),
        },
      ],
    };
  });
  protected readonly identificationHeaders = computed(() =>
    ['MONTH', 'SALES', 'IDENTIFIED_SALES', 'SALES_SHARE', 'REVENUE_SHARE', 'COPIES'].map((key) =>
      this.i18n.t(`CRM.OVERVIEW.COLUMN.${key}`),
    ),
  );
  protected readonly identificationRows = computed(() =>
    this.answer()!.identification.months.map((month) => [
      formatMonth(month.month, this.language()),
      this.format.quantity(month.sales),
      this.format.quantity(month.identifiedSales),
      this.percent(month.salesShare),
      this.percent(month.revenueShare),
      this.format.quantity(month.copiesWithoutId),
    ]),
  );
  protected readonly identificationTotals = computed(() => {
    const { totals } = this.answer()!.identification;
    return [
      this.i18n.t('STATS.TOTAL'),
      this.format.quantity(totals.sales),
      this.format.quantity(totals.identifiedSales),
      this.percent(totals.salesShare),
      this.percent(totals.revenueShare),
      this.format.quantity(totals.copiesWithoutId),
    ];
  });

  // Cohorts --------------------------------------------------------------------------------

  protected readonly cohortHeaders = computed(() => [
    this.i18n.t('CRM.OVERVIEW.COLUMN.COHORT'),
    this.i18n.t('CRM.OVERVIEW.COLUMN.CUSTOMERS'),
    ...[1, 3, 6, 12].map((months) => this.i18n.t('CRM.OVERVIEW.COHORT_AFTER', { months })),
  ]);
  protected readonly cohortRows = computed(() =>
    this.answer()!.cohorts.map((cohort) => ({
      month: formatMonth(cohort.month, this.language()),
      customers: this.format.quantity(cohort.customers),
      returns: cohort.returns.map((one) => ({
        months: one.months,
        // A cohort too small shows the count only; the share is hidden under 20 customers.
        text:
          one.rate === null
            ? `${this.format.quantity(one.customers)} (–)`
            : `${this.format.percent(one.rate)} (${this.format.quantity(one.customers)})`,
        heat: one.rate ?? 0,
        incomplete: !one.complete,
      })),
    })),
  );

  // RFM ------------------------------------------------------------------------------------

  protected readonly rfmHeaders = computed(() =>
    ['SEGMENT', 'CUSTOMERS', 'REVENUE', 'SHARE'].map((key) =>
      this.i18n.t(`CRM.OVERVIEW.COLUMN.${key}`),
    ),
  );
  protected readonly rfmRows = computed(() =>
    this.answer()!.rfm.segments.map((row) => [
      this.i18n.t(`CRM.SEGMENT.${row.segment}`),
      this.format.quantity(row.customers),
      this.format.money(row.revenue),
      this.percent(row.share),
    ]),
  );
  protected readonly rfmChart = computed<ChartData>(() => ({
    categories: this.answer()!.rfm.segments.map((row) => this.i18n.t(`CRM.SEGMENT.${row.segment}`)),
    series: [
      {
        name: this.i18n.t('CRM.OVERVIEW.COLUMN.CUSTOMERS'),
        values: this.answer()!.rfm.segments.map((row) => row.customers),
      },
    ],
  }));
  /** The dimensions of the RFM score that did not tell customers apart (most shared one value). */
  protected readonly blunt = computed(() => {
    const { discriminating } = this.answer()!.rfm;
    return (['recency', 'frequency', 'monetary'] as const)
      .filter((name) => !discriminating[name])
      .map((name) => this.i18n.t(`CRM.RFM.DIMENSION.${name}`));
  });

  // Loyalty --------------------------------------------------------------------------------

  protected readonly loyalty = computed(() => {
    const loyalty = this.answer()!.loyalty;
    if (loyalty === null) {
      return null;
    }
    const count = (value: number | null) => (value === null ? '–' : this.format.quantity(value));
    const money = (value: number | null) => (value === null ? '–' : this.format.money(value));
    return {
      perimeter: loyalty.scope === 'perimeter',
      figures: [
        { id: 'pointsEarned', value: count(loyalty.totals.pointsEarned) },
        { id: 'pointsUsed', value: count(loyalty.totals.pointsUsed) },
        { id: 'creditLoaded', value: money(loyalty.totals.creditLoaded) },
        { id: 'creditUsed', value: money(loyalty.totals.creditUsed) },
        { id: 'activeCards', value: count(loyalty.activeCards) },
        { id: 'prepaidInCirculation', value: money(loyalty.prepaidInCirculation) },
        { id: 'pointsHeld', value: count(loyalty.pointsHeld) },
        { id: 'cardHolders', value: count(loyalty.cardHolders) },
      ].filter((figure) => loyalty.scope === 'group' || !GROUP_ONLY.has(figure.id)),
    };
  });
}

/** Loyalty figures that exist only for the whole group (a perimeter never sees balances). */
const GROUP_ONLY: ReadonlySet<string> = new Set([
  'prepaidInCirculation',
  'pointsHeld',
  'cardHolders',
]);
