import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { formatChoices } from '../../shared/ui/export-menu/export-file';
import { ExportMenu } from '../../shared/ui/export-menu/export-menu';
import { Select } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { DealerRecord } from '../dealers/dealer.types';
import { apiErrorOf } from '../profile/sessions';
import { ActivationsApi } from './activations-api';
import { FeeItems } from './fee-items';
import {
  currentMonth,
  DetailLine,
  DetailResponse,
  flagText,
  fliteNote,
  formatCents,
  isFlite,
  isMonth,
  isPeriodInOrder,
  NO_DEALER,
  productText,
  WARNING_FLAGS,
} from './activations.types';
import { createListNavigation } from '../../shared/util/list-navigation';

/** Page sizes offered by the paginator. */
export const DETAIL_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 50;
/** Most dealers read for the filter (the API limit of a page). */
const DEALERS_LIMIT = 100;
const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Shown for a missing value. */
const DASH = '—';

/** The detail before it is read. */
const EMPTY_DETAIL: DetailResponse = {
  data: [],
  page: { limit: DEFAULT_LIMIT, next: null },
  totals: {
    places: 0,
    monthlyCents: 0,
    amountCents: 0,
    projection12Cents: 0,
    anomalies: 0,
    flite: { accounts: 0, monthlyCents: 0, amountCents: 0 },
  },
  from: null,
  to: '',
  referenceYear: 0,
};


/**
 * The detail of all the activations of a period (tab "Dettaglio attivazioni" of
 * `/activations`): every place activated between two months, with the items that make up
 * its monthly fee, the months invoiced, the amount and the projection to 12 months. It is an
 * analysis computed live from the current data and prices, not an invoice. Period and dealer
 * (platform administrators) live in the URL; a wrong period shows a message on its field and the
 * API is not called. The start month is optional: empty, everything from the beginning up to the
 * end month is shown (no `from` in the URL nor in the request), and the period has no maximum
 * length. With no query parameters at all both months are the current one. The same filters drive
 * the CSV.
 */
@Component({
  selector: 'fc-activations-detail',
  imports: [
    Button,
    CursorPaginator,
    EmptyState,
    ErrorState,
    ExportMenu,
    FeeItems,
    RouterLink,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './activations-detail.html',
  styleUrl: './activations-detail.css',
})
export class ActivationsDetail {
  private readonly session = inject(SessionService);
  private readonly api = inject(ActivationsApi);
  protected readonly i18n = inject(I18nService);

  /** Query parameters (bound by the page). */
  readonly from = input<string>();
  readonly to = input<string>();
  readonly dealerId = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly pageSizes = DETAIL_PAGE_SIZES;
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (DETAIL_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly listNav = createListNavigation(() => this.cursor());

  /**
   * What the month fields show: the URL. With no `from` the start is empty (everything from the
   * beginning), except on a page opened with no period at all, where it is the current month.
   */
  protected readonly fromText = linkedSignal(
    () => this.from() ?? (this.to() === undefined ? currentMonth() : ''),
  );
  protected readonly toText = linkedSignal(() => this.to() ?? currentMonth());
  protected readonly fromError = computed(() =>
    this.fromText() === '' || isMonth(this.fromText())
      ? null
      : this.i18n.t('ACTIVATIONS.DETAIL.ERROR.MONTH'),
  );
  protected readonly toError = computed(() => {
    if (!isMonth(this.toText())) {
      return this.i18n.t('ACTIVATIONS.DETAIL.ERROR.MONTH');
    }
    const ordered =
      this.fromError() !== null ||
      this.fromText() === '' ||
      isPeriodInOrder(this.fromText(), this.toText());
    return ordered ? null : this.i18n.t('ACTIVATIONS.DETAIL.ERROR.ORDER');
  });
  /** The period to read (`from` only when the start is given), `null` while the fields are not right. */
  private readonly period = computed<Record<string, string> | null>(() => {
    if (this.fromError() !== null || this.toError() !== null) {
      return null;
    }
    const period: Record<string, string> = { to: this.toText() };
    if (this.fromText() !== '') {
      period['from'] = this.fromText();
    }
    return period;
  });

  /** Between group, company and place in the heading of a card. */
  protected readonly separator = '›';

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
    { value: NO_DEALER, label: this.i18n.t('ACTIVATIONS.DETAIL.NO_DEALER') },
  ]);

  /** Filters shared by the table and the export; an invalid dealer of the URL is dropped. */
  private readonly filters = computed(() => {
    const period = this.period();
    if (period === null) {
      return null;
    }
    const dealer = this.dealerId() ?? '';
    const result: Record<string, string> = { ...period };
    if (this.showDealerFilter() && (OBJECT_ID.test(dealer) || dealer === NO_DEALER)) {
      result['dealerId'] = dealer;
    }
    return result;
  });

  protected readonly detail = httpResource<DetailResponse>(() => {
    const filters = this.filters();
    if (filters === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...filters, limit: this.pageSize() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: '/v1/activations/lines', params };
  });
  private readonly body = computed<DetailResponse>(() =>
    this.detail.hasValue() ? this.detail.value() : EMPTY_DETAIL,
  );
  protected readonly lines = computed(() => this.body().data);
  protected readonly totals = computed(() => this.body().totals);
  /** The share of the fLite accounts in the totals, `null` when there is none. */
  protected readonly fliteTotal = computed(() => {
    const flite = this.totals().flite;
    return fliteNote(this.t, this.i18n.locale(), flite, flite.amountCents, 'ACTIVATIONS.FLITE.VALUE');
  });
  protected readonly referenceYear = computed(() => this.body().referenceYear);
  protected readonly nextCursor = computed(() => this.body().page.next);
  protected readonly loadError = computed(() => apiErrorOf(this.detail.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (error === null) {
      return this.i18n.t('ERRORS.GENERIC.MESSAGE');
    }
    return this.i18n.t(
      error.details.some((detail) => detail.issue === 'tooManyLines')
        ? 'ACTIVATIONS.DETAIL.TOO_MANY_LINES'
        : apiErrorMessageKey(error),
    );
  });

  // Links to the existing pages, where the user may open them.
  protected readonly canGroup = computed(() => this.session.can('groups:read'));
  protected readonly canCompany = computed(() => this.session.can('companies:read'));
  protected readonly canPlace = computed(() => this.session.can('places:read'));
  protected readonly canFlite = computed(() => this.session.can('flite:read'));

  /** The files of the menu follow the filters of the view, never the page or the cursor. */
  protected readonly exportChoices = computed(() =>
    // The menu is disabled while the period is not valid (`filters()` is `null`).
    formatChoices((format) => this.api.linesFile(this.filters() as Record<string, string>, format), 'attivazioni-dettaglio'),
  );

  private readonly t = (key: string, params?: Record<string, string | number>): string =>
    this.i18n.t(key, params);

  protected onFrom(value: string): void {
    this.fromText.set(value);
    this.syncUrl();
  }

  protected onTo(value: string): void {
    this.toText.set(value);
    this.syncUrl();
  }

  protected onDealer(value: string): void {
    void this.listNav.change({ dealerId: value === '' ? null : value });
  }

  protected onLimit(limit: number): void {
    void this.listNav.change({ limit: String(limit) });
  }

  protected print(): void {
    window.print();
  }

  protected money(cents: number): string {
    return formatCents(cents, this.i18n.locale());
  }

  protected number(value: number): string {
    return formatNumber(value, this.i18n.locale());
  }

  /** The activation date in Italy, or a dash when the backend sent something that is not a date. */
  protected day(value: string): string {
    return Number.isNaN(Date.parse(value))
      ? DASH
      : formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeZone: 'Europe/Rome' });
  }

  /** Whether the line is an fLite account (otherwise a place of Flood Cloud). */
  protected flite(line: DetailLine): boolean {
    return isFlite(line);
  }

  /** The id of the fLite account of a line (the id of the line itself when the account is not given). */
  protected fliteId(line: DetailLine): string {
    return line.fliteAccount?.id ?? line.placeId;
  }

  /** The name of the product of a line. */
  protected product(line: DetailLine): string {
    return productText(this.t, line);
  }

  protected flags(line: DetailLine): { text: string; warning: boolean }[] {
    return line.flags.map((flag) => ({
      text: flagText((key, params) => this.i18n.t(key, params), flag),
      warning: WARNING_FLAGS.has(flag),
    }));
  }

  /** Writes the period to the URL once the months are right (first page again); no start, no `from`. */
  private syncUrl(): void {
    const period = this.period();
    if (period !== null) {
      void this.listNav.change({ from: period['from'] ?? null, to: period['to'] });
    }
  }
}
