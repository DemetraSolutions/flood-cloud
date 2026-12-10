import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ServerClock } from '../../core/session/server-clock';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { BadgeTone, StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { apiErrorOf } from '../profile/sessions';
import {
  DASH,
  elapsedLabel,
  formatAmount,
  formatCount,
  formatDateTime,
  readErrorMessage,
} from './table-state-format';
import {
  localizedName,
  PlaceLookup,
  SendState,
  staleDays,
  statusKey,
  statusTone,
  TableStateDetail,
  TableStateLine,
  TableStateVariant,
} from './table-state.types';
import { TableStatesApi } from './table-states-api';
import { groupLookup } from '../../core/reference/group-lookup';

/** A line of the check as the table shows it (the API gives lines no identity: the key is its place). */
interface LineRow {
  readonly key: string;
  readonly line: TableStateLine;
  readonly name: string;
  readonly state: string;
  readonly tone: BadgeTone;
  readonly variants: readonly { kind: string; text: string }[];
}

/** Everything the page shows of a check, already formatted. */
interface CheckView {
  readonly check: TableStateDetail;
  readonly title: string;
  readonly status: string;
  readonly tone: BadgeTone;
  readonly seats: string;
  readonly operator: string;
  /** `false` while the time zone of the place is being read: the opening is not shown yet. */
  readonly zoneReady: boolean;
  readonly opened: string;
  readonly zoneNote: string;
  readonly elapsed: string;
  readonly updated: string;
  /** `null` for a fresh check, `-1` when its last save is unknown, the days otherwise. */
  readonly stale: number | null;
  readonly consumed: string;
  readonly service: string;
  readonly total: string;
  readonly lines: readonly LineRow[];
  /** How many lines the check has beyond the ones the API returned. */
  readonly hiddenLines: number;
}

/** Tone of the badge of each send state. */
const SEND_TONES: Readonly<Record<SendState, BadgeTone>> = {
  sent: 'success',
  notSent: 'warning',
  locked: 'danger',
};

/** The kinds of variant of a line, in the order they are shown. */
const VARIANT_KINDS = ['plus', 'minus', 'info'] as const;

/**
 * One open check of a table (`/groups/:groupId/table-states/:tableStateId`), read only: the
 * table, its state, covers, operator, customer, note, opening and amounts, and the lines with
 * their variants, output and send state. The id of a check changes every time a point of sale
 * synchronizes, so a `404` is the expected end of a visit: the page says the table is no longer
 * available and leads back to the list. Everything the point of sale sent (note, names,
 * customer) is hostile text and is only ever interpolated. The time of the opening is shown in
 * the time zone of the place when the page can read it, otherwise in the one of the browser, and
 * the page says which.
 */
@Component({
  selector: 'fc-table-state-detail',
  imports: [
    Button,
    CellTemplate,
    DataTable,
    ErrorState,
    LinkButton,
    PageHeader,
    RouterLink,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './table-state-detail.html',
  styleUrl: './table-state-detail.css',
})
export class TableStateDetailPage {
  private readonly api = inject(TableStatesApi);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly tableStateId = input.required<string>();

  protected readonly read = httpResource<ApiData<TableStateDetail>>(
    () => `${this.api.baseUrl(this.groupId())}/${encodeURIComponent(this.tableStateId())}`,
  );
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());
  /** The place of the check, for its time zone (a failure leaves the one of the browser). */
  private readonly place = httpResource<ApiData<PlaceLookup>>(() => {
    const placeId = this.detail()?.placeId;
    return placeId === undefined || placeId === null
      ? undefined
      : `/v1/groups/${encodeURIComponent(this.groupId())}/places/${encodeURIComponent(placeId)}`;
  });

  protected readonly detail = computed(() =>
    this.read.hasValue() ? this.read.value().data : null,
  );
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'table-states']);
  protected readonly currency = computed(() =>
    this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR',
  );
  /** The time the check was read, the one the durations are counted to. */
  protected readonly now = linkedSignal<TableStateDetail | null, number>({
    source: this.detail,
    computation: () => this.clock.nowSeconds() * 1000,
  });

  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  /** The check is gone: the point of sale saved it again (new id) or closed it. */
  protected readonly unavailable = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => readErrorMessage(this.i18n, this.loadError()));
  protected readonly columns = computed<TableColumn<LineRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`TABLE_STATES.LINE.${key}`);
    return [
      { key: 'name', header: col('NAME') },
      {
        key: 'qt',
        header: col('QUANTITY'),
        align: 'end',
        cell: (row) => formatCount(this.i18n, row.line.qt),
      },
      {
        key: 'price',
        header: col('PRICE'),
        align: 'end',
        cell: (row) => formatAmount(this.i18n, row.line.price, this.currency()),
      },
      {
        key: 'exit',
        header: col('EXIT'),
        align: 'end',
        cell: (row) => formatCount(this.i18n, row.line.exit),
      },
      { key: 'sendState', header: col('SEND_STATE') },
      { key: 'variants', header: col('VARIANTS') },
    ];
  });
  protected readonly dash = DASH;
  protected readonly rowKey = (row: LineRow): string => row.key;

  /** Everything the page shows of the check, `null` until it is read. */
  protected readonly view = computed<CheckView | null>(() => {
    const check = this.detail();
    if (check === null) {
      return null;
    }
    const language = this.i18n.language();
    const currency = this.currency();
    const now = this.now();
    const place = this.place.hasValue() ? this.place.value().data : null;
    const opened = formatDateTime(this.i18n, check.openedAt, place?.openingHours?.timezone ?? null);
    const operator = check.operator;
    return {
      check,
      title: check.tableName ?? this.i18n.t('TABLE_STATES.NO_NAME'),
      status: this.i18n.t(statusKey(check.status)),
      tone: statusTone(check.status),
      seats:
        check.configuredSeats === null
          ? formatCount(this.i18n, check.covers)
          : this.i18n.t('TABLE_STATES.COVERS_OF', {
              covers: formatCount(this.i18n, check.covers),
              seats: formatCount(this.i18n, check.configuredSeats),
            }),
      operator:
        operator === null
          ? this.i18n.t('TABLE_STATES.DETAIL.OPERATOR_NONE')
          : (operator.name ?? this.i18n.t('TABLE_STATES.DETAIL.OPERATOR_NOT_FOUND')),
      zoneReady: !this.place.isLoading(),
      opened: opened.text,
      zoneNote:
        opened.zone === null
          ? this.i18n.t('TABLE_STATES.DETAIL.ZONE_BROWSER')
          : this.i18n.t('TABLE_STATES.DETAIL.ZONE_PLACE', { zone: opened.zone }),
      elapsed: elapsedLabel(this.i18n, check.openedAt, now),
      updated: formatDateTime(this.i18n, check.updatedAt, null).text,
      stale: staleDays(check.updatedAt, now),
      consumed: formatAmount(this.i18n, check.consumed, currency),
      service: formatAmount(this.i18n, check.service, currency),
      total: formatAmount(this.i18n, check.total, currency),
      lines: check.lines.map((line, index) => ({
        key: String(index),
        line,
        name: localizedName(line.name, language) ?? DASH,
        state: this.i18n.t(`TABLE_STATES.SEND.${line.sendState}`),
        tone: SEND_TONES[line.sendState],
        variants: this.variantGroups(line, language, currency),
      })),
      hiddenLines: Math.max(0, check.linesCount - check.lines.length),
    };
  });

  /** Reads the check again (the page never does it by itself). */
  protected reload(): void {
    this.read.reload();
  }

  /** The variants of a line, one entry per kind that has any: "Bacon ×2 (€ 1,00), Olive". */
  private variantGroups(
    line: TableStateLine,
    language: string | null,
    currency: string,
  ): { kind: string; text: string }[] {
    return VARIANT_KINDS.flatMap((kind) => {
      const variants = line.variants[kind];
      return variants.length === 0
        ? []
        : [
            {
              kind,
              text: variants
                .map((variant) => this.variantText(variant, language, currency))
                .join(', '),
            },
          ];
    });
  }

  private variantText(
    variant: TableStateVariant,
    language: string | null,
    currency: string,
  ): string {
    const name = localizedName(variant.name, language) ?? DASH;
    const quantity =
      variant.qt === null || variant.qt === 1 ? '' : ` ×${formatCount(this.i18n, variant.qt)}`;
    const price =
      variant.price === null || variant.price === 0
        ? ''
        : ` (${formatAmount(this.i18n, variant.price, currency)})`;
    return `${name}${quantity}${price}`;
  }
}
