import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData } from '../../shared/ui/chart/chart.types';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select } from '../../shared/ui/select/select';
import { DealerRecord } from '../dealers/dealer.types';
import { apiErrorOf } from '../profile/sessions';
import {
  ActivationStats,
  ActivationStatsResponse,
  categoryText,
  DealerStats,
  deviceText,
  planText,
  roleText,
  shareText,
  shortMonth,
  singleSeries,
  statKeyText,
  sum,
  TOP_ENTRIES,
} from './activations-stats.types';
import { flagText, formatCents, NO_DEALER } from './activations.types';

/** Most dealers read for the filter (the API limit of a page). */
const DEALERS_LIMIT = 100;
const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Months of the year, to turn a monthly fee into the yearly one. */
const MONTHS = 12;

/** States of the resource in which the statistics are there (also while they are read again). */
const READ_STATUSES: readonly string[] = ['resolved', 'reloading', 'local'];

/** The statistics before they are read. */
const EMPTY_STATS: ActivationStats = {
  totals: {
    groups: 0,
    companies: 0,
    places: 0,
    users: 0,
    excludedPlaces: 0,
    fliteAccounts: 0,
    fliteDemoExcluded: 0,
  },
  usersByRole: [],
  devices: [],
  placesByPlan: [],
  feeItems: [],
  integrations: [],
  revenue: { monthlyCents: 0, annualCents: 0, byCategory: [] },
  trend: [],
  byDealer: null,
  anomalies: [],
  generatedAt: '1970-01-01T00:00:00.000Z',
};

/** A row of a table that has a name, a count and a share of the total. */
interface ShareRow {
  readonly name: string;
  readonly count: number;
  readonly share: string;
}

/**
 * The statistics of the activations (`/activations/stats`) for platform administrators and
 * dealers: the picture of the whole fleet of places at this moment (no period), with the
 * revenue by category, the places by plan, the items of the fee, the integrations, the devices,
 * the users by role, the trend of the last 24 months, the dealers (platform administrators
 * without a filter) and the anomalies of the statements. Every chart has its table beside it.
 * The amounts are the exact ones of the statements, in cents; the page only adds up, takes
 * shares and multiplies a monthly fee by 12. The dealer filter (platform administrators only)
 * lives in the URL. Printing leaves out the shell and the controls.
 */
@Component({
  selector: 'fc-activations-stats-page',
  imports: [Button, Chart, EmptyState, ErrorState, PageHeader, RouterLink, Select, TPipe],
  templateUrl: './activations-stats-page.html',
  styleUrl: './activations-stats-page.css',
})
export class ActivationsStatsPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);

  /** Query parameter (bound by the router): a dealer id or `none`. */
  readonly dealerId = input<string>();

  /** The dealer filter is for platform administrators (the server refuses it to a dealer). */
  protected readonly showDealerFilter = computed(
    () => this.session.me()?.role === 'PSA' && this.session.can('dealers:read'),
  );
  private readonly dealersResource = httpResource<ApiPage<DealerRecord>>(() =>
    this.showDealerFilter()
      ? { url: '/v1/dealers', params: { limit: DEALERS_LIMIT, sort: 'businessName' } }
      : undefined,
  );
  protected readonly dealerOptions = computed(() => [
    ...(this.dealersResource.hasValue() ? this.dealersResource.value().data : []).map((dealer) => ({
      value: dealer.id,
      label: dealer.businessName,
    })),
    { value: NO_DEALER, label: this.i18n.t('ACTIVATIONS.STATS.NO_DEALER') },
  ]);

  /** The dealer sent to the server: the one of the URL when it is valid and the user may filter. */
  private readonly dealer = computed(() => {
    const value = this.dealerId() ?? '';
    return this.showDealerFilter() && (OBJECT_ID.test(value) || value === NO_DEALER) ? value : null;
  });

  protected readonly stats = httpResource<ActivationStatsResponse>(
    () => {
      const dealer = this.dealer();
      return {
        url: '/v1/activations/stats',
        params: dealer === null ? ({} as Record<string, string>) : { dealerId: dealer },
      };
    },
    { defaultValue: { data: EMPTY_STATS } },
  );
  /** Whether the statistics have been read (and are shown, also while they are read again). */
  protected readonly loaded = computed(() => READ_STATUSES.includes(this.stats.status()));
  /** What the page shows: the statistics once read, nothing while they are not. */
  protected readonly body = computed<ActivationStats>(() => this.stats.value().data);
  protected readonly loadError = computed(() => apiErrorOf(this.stats.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  /** Date and time of the computation, in Italy. */
  protected readonly generated = computed(() =>
    formatDate(this.body().generatedAt, this.i18n.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/Rome',
    }),
  );

  // Chart formats.
  protected readonly moneyChart = (cents: number): string => this.money(cents);
  protected readonly countChart = (value: number): string => this.number(value);

  // Revenue by category.
  protected readonly categoryRows = computed(() =>
    this.body().revenue.byCategory.map((item) => ({
      name: categoryText(this.t, item.category),
      monthlyCents: item.monthlyCents,
      annualCents: item.monthlyCents * MONTHS,
      share: shareText(item.monthlyCents, this.body().revenue.monthlyCents, this.locale()),
    })),
  );
  protected readonly categoryChart = computed<ChartData>(() =>
    singleSeries(
      this.categoryRows().map((row) => row.name),
      this.i18n.t('ACTIVATIONS.STATS.MONTHLY'),
      this.categoryRows().map((row) => row.monthlyCents),
    ),
  );

  // Places by plan.
  protected readonly planRows = computed(() => {
    const plans = this.body().placesByPlan;
    const total = sum(plans.map((item) => item.count));
    return plans.map((item) => ({
      name: planText(this.t, item.plan),
      count: item.count,
      share: shareText(item.count, total, this.locale()),
      monthlyCents: item.monthlyCents,
      annualCents: item.monthlyCents * MONTHS,
    }));
  });
  protected readonly planTotals = computed(() => ({
    count: sum(this.planRows().map((row) => row.count)),
    monthlyCents: sum(this.planRows().map((row) => row.monthlyCents)),
    annualCents: sum(this.planRows().map((row) => row.annualCents)),
  }));
  protected readonly planChart = computed(() =>
    this.countChartOf(this.planRows(), this.i18n.t('ACTIVATIONS.STATS.PLACES')),
  );

  // Items of the fee.
  protected readonly feeRows = computed(() =>
    this.body().feeItems.map((item) => ({
      name: statKeyText(this.t, item.key),
      quantity: item.quantity,
      places: item.places,
      monthlyCents: item.monthlyCents,
      annualCents: item.monthlyCents * MONTHS,
    })),
  );
  protected readonly feeChart = computed<ChartData>(() => {
    const top = this.feeRows().slice(0, TOP_ENTRIES);
    return singleSeries(
      top.map((row) => row.name),
      this.i18n.t('ACTIVATIONS.STATS.MONTHLY'),
      top.map((row) => row.monthlyCents),
    );
  });

  // Integrations.
  protected readonly integrationRows = computed(() =>
    this.body().integrations.map((item) => ({
      name: statKeyText(this.t, item.key),
      places: item.places,
    })),
  );
  protected readonly integrationChart = computed<ChartData>(() => {
    const top = this.integrationRows().slice(0, TOP_ENTRIES);
    return singleSeries(
      top.map((row) => row.name),
      this.i18n.t('ACTIVATIONS.STATS.PLACES'),
      top.map((row) => row.places),
    );
  });

  // Devices and users by role.
  protected readonly deviceRows = computed(() => {
    const devices = this.body().devices;
    return this.shareRows(
      devices.map((item) => ({ name: deviceText(this.t, item.type), count: item.count })),
    );
  });
  protected readonly deviceChart = computed(() =>
    this.countChartOf(this.deviceRows(), this.i18n.t('ACTIVATIONS.STATS.PLACES')),
  );
  protected readonly roleRows = computed(() => {
    const roles = this.body().usersByRole;
    return this.shareRows(
      roles.map((item) => ({ name: roleText(this.t, item.role), count: item.count })),
    );
  });
  protected readonly roleChart = computed(() =>
    this.countChartOf(this.roleRows(), this.i18n.t('ACTIVATIONS.STATS.USERS')),
  );

  // Trend of the last 24 months.
  protected readonly trendRows = computed(() =>
    this.body().trend.map((point) => ({
      month: shortMonth(point.month, this.locale()),
      places: point.places,
      monthlyCents: point.monthlyCents,
      fliteAccounts: point.fliteAccounts,
      fliteMonthlyCents: point.fliteMonthlyCents,
    })),
  );
  protected readonly trendPlacesChart = computed<ChartData>(() => ({
    categories: this.trendRows().map((row) => row.month),
    series: [
      {
        name: this.i18n.t('ACTIVATIONS.STATS.NEW_PLACES'),
        values: this.trendRows().map((row) => row.places),
      },
      {
        name: this.i18n.t('ACTIVATIONS.STATS.NEW_FLITE'),
        values: this.trendRows().map((row) => row.fliteAccounts),
      },
    ],
  }));
  protected readonly trendMonthlyChart = computed<ChartData>(() => ({
    categories: this.trendRows().map((row) => row.month),
    series: [
      {
        name: this.i18n.t('ACTIVATIONS.STATS.NEW_MONTHLY'),
        values: this.trendRows().map((row) => row.monthlyCents),
      },
      {
        name: this.i18n.t('ACTIVATIONS.STATS.NEW_FLITE_MONTHLY'),
        values: this.trendRows().map((row) => row.fliteMonthlyCents),
      },
    ],
  }));

  // Dealers (platform administrators without a filter).
  protected readonly dealerRows = computed(() =>
    // Read only while the section is shown, that is when the breakdown is there.
    (this.body().byDealer as readonly DealerStats[]).map((item) => ({
      segment: item.dealerId ?? NO_DEALER,
      name: item.dealerName,
      groups: item.groups,
      places: item.places,
      fliteAccounts: item.fliteAccounts,
      fliteMonthlyCents: item.fliteMonthlyCents,
      monthlyCents: item.monthlyCents,
      annualCents: item.monthlyCents * MONTHS,
    })),
  );
  protected readonly dealerChart = computed<ChartData>(() => {
    const top = this.dealerRows().slice(0, TOP_ENTRIES);
    return singleSeries(
      top.map((row) => row.name),
      this.i18n.t('ACTIVATIONS.STATS.MONTHLY'),
      top.map((row) => row.monthlyCents),
    );
  });

  // Anomalies of the statements.
  protected readonly anomalyRows = computed(() =>
    this.body().anomalies.map((item) => ({
      name: flagText(this.t, item.flag),
      count: item.count,
    })),
  );

  private readonly t = (key: string, params?: Record<string, string | number>): string =>
    this.i18n.t(key, params);

  protected onDealer(value: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { dealerId: value === '' ? null : value },
      queryParamsHandling: 'merge',
    });
  }

  protected print(): void {
    window.print();
  }

  protected money(cents: number): string {
    return formatCents(cents, this.locale());
  }

  protected number(value: number): string {
    return formatNumber(value, this.locale());
  }

  private locale() {
    return this.i18n.locale();
  }

  /** Adds each row's share of the total of the list. */
  private shareRows(items: readonly { name: string; count: number }[]): ShareRow[] {
    const total = sum(items.map((item) => item.count));
    return items.map((item) => ({ ...item, share: shareText(item.count, total, this.locale()) }));
  }

  /** A horizontal bar chart of the first rows of a list of counts, each bar with its share. */
  private countChartOf(
    rows: readonly { name: string; count: number; share: string }[],
    name: string,
  ) {
    const top = rows.slice(0, TOP_ENTRIES);
    return singleSeries(
      top.map((row) => row.name),
      name,
      top.map((row) => row.count),
      top.map((row) => row.share),
    );
  }
}
