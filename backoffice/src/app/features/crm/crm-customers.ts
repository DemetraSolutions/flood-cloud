import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../shared/util/debouncer';
import { StatsExport } from '../stats/stats-export';
import { StatsFilters } from '../stats/stats-filters';
import { StatsFormat } from '../stats/stats-format';
import { injectStatsRequest } from '../stats/stats-query';
import { CrmBulkTags } from './crm-bulk-tags';
import { CrmDefinitions } from './crm-definitions';
import { CrmTagChip } from './crm-tag-chip';
import { formatDay } from './crm-format';
import { CrmState } from './crm-state';
import {
  CRM_SORT_FIELDS,
  CRM_STATUSES,
  CrmCustomerRow,
  CrmCustomersAnswer,
  CrmSortField,
  CrmStatus,
  RFM_SEGMENTS,
  RfmSegment,
} from './crm.types';
import { StatsGuide } from '../stats/stats-guide';

const PAGE_SIZES = [25, 50, 100, 200];
const DEFAULT_LIMIT = 50;
/** Shortest and longest search the server accepts. */
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 50;
const WHOLE = /^\d{1,12}$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Most tags a tag filter names (the server's limit). */
export const MAX_TAG_FILTER = 20;

/** The filters on numbers: URL parameter, whether it is a whole number. */
const NUMERIC = [
  { key: 'minVisits', whole: true },
  { key: 'maxVisits', whole: true },
  { key: 'minRevenue', whole: false },
  { key: 'maxRevenue', whole: false },
  { key: 'minDaysSinceLastVisit', whole: true },
  { key: 'maxDaysSinceLastVisit', whole: true },
] as const;

type NumericKey = (typeof NUMERIC)[number]['key'];

/** The number of a text of the URL, `undefined` when it is not one the server accepts. */
function numberOf(text: string | undefined, whole: boolean): number | undefined {
  return text !== undefined && (whole ? WHOLE : AMOUNT).test(text.trim())
    ? Number(text.trim())
    : undefined;
}

/**
 * The directory of the customers (`groups/:groupId/crm/customers`): the customers of the
 * profiling window with their status, RFM segment, visits, revenue, last visit and, for who may
 * read them, the margin and the facts of the contact (presence of e-mail and phone, points,
 * cards: never the values). The filters (status, segment, visits, revenue, days since the last
 * visit, card) and the sort live in the URL; the name search does NOT: it stays in the memory of
 * the page, is never logged and goes only in the body of the request. Pages follow the cursor of
 * the server (kept in memory too). A customer opens its card. "Esporta" (`crm:export`) writes the
 * whole filtered list with the same filters.
 */
@Component({
  selector: 'fc-crm-customers',
  imports: [
    Can,
    CellTemplate,
    Checkbox,
    CrmBulkTags,
    CrmState,
    CrmTagChip,
    CursorPaginator,
    DataTable,
    RouterLink,
    Select,
    StatsExport,
    StatsGuide,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './crm-customers.html',
  styleUrl: './crm-customers.css',
})
export class CrmCustomers {
  protected readonly filters = inject(StatsFilters);
  protected readonly definitions = inject(CrmDefinitions);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly debouncer = createDebouncer();
  private readonly numberDebouncer = createDebouncer();

  /** Query parameters of the URL (bound by the router). */
  readonly status = input<string>();
  readonly segment = input<string>();
  readonly hasCard = input<string>();
  readonly minVisits = input<string>();
  readonly maxVisits = input<string>();
  readonly minRevenue = input<string>();
  readonly maxRevenue = input<string>();
  readonly minDaysSinceLastVisit = input<string>();
  readonly maxDaysSinceLastVisit = input<string>();
  /** The tags of the filter (ids separated by commas), how they combine and the saved segment (its id). */
  readonly tags = input<string>();
  readonly tagMatch = input<string>();
  readonly segmentId = input<string>();
  readonly sort = input<string>();
  readonly direction = input<string>();
  readonly limit = input<string>();

  /** Whether the caller reads contacts: the filter on the cards and the contact columns need it. */
  protected readonly contactData = computed(() => this.session.can('contacts:read'));

  protected readonly statusValue = computed<CrmStatus | ''>(
    () => CRM_STATUSES.find((value) => value === this.status()) ?? '',
  );
  protected readonly segmentValue = computed<RfmSegment | ''>(
    () => RFM_SEGMENTS.find((value) => value === this.segment()) ?? '',
  );
  protected readonly hasCardValue = computed<'yes' | 'no' | ''>(() =>
    this.contactData() && (this.hasCard() === 'yes' || this.hasCard() === 'no')
      ? (this.hasCard() as 'yes' | 'no')
      : '',
  );
  /** The ids the URL names, as far as they are well formed (the server has the last word). */
  private readonly urlTagIds = computed(() => [
    ...new Set((this.tags() ?? '').split(',').filter((id) => OBJECT_ID.test(id))),
  ]);
  private readonly urlSegmentId = computed(() => {
    const id = this.segmentId() ?? '';
    return OBJECT_ID.test(id) ? id : '';
  });
  /** The lists are needed to check the ids of the URL: the request waits for them. */
  private readonly listsReady = computed(
    () =>
      (this.urlTagIds().length === 0 && this.urlSegmentId() === '') || !this.definitions.loading(),
  );
  /** The tags of the filter that exist and the reader may use (an unknown id is dropped, never sent). */
  protected readonly tagIds = computed(() =>
    this.urlTagIds()
      .filter((id) => this.definitions.tagsById().get(id)?.unavailable === false)
      .slice(0, MAX_TAG_FILTER),
  );
  protected readonly tagMatchValue = computed<'all' | 'any'>(() =>
    this.tagMatch() === 'any' ? 'any' : 'all',
  );
  protected readonly savedSegment = computed(() => {
    const found = this.definitions.segments().find((one) => one.id === this.urlSegmentId());
    return found !== undefined && !found.unavailable ? found.id : '';
  });
  protected readonly tagOptions = computed(() =>
    this.definitions.tags().filter((tag) => !tag.unavailable),
  );
  protected readonly savedSegmentOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('CRM.CUSTOMERS.ALL') },
    ...this.definitions
      .segments()
      .filter((one) => !one.unavailable)
      .map((one) => ({ value: one.id, label: one.name })),
  ]);
  protected readonly tagMatchOptions = computed<SelectOption[]>(() => [
    { value: 'all', label: this.i18n.t('CRM.CUSTOMERS.TAG_MATCH.all') },
    { value: 'any', label: this.i18n.t('CRM.CUSTOMERS.TAG_MATCH.any') },
  ]);

  protected readonly sortValue = computed<CrmSortField>(
    () => CRM_SORT_FIELDS.find((value) => value === this.sort()) ?? 'name',
  );
  protected readonly directionValue = computed<'asc' | 'desc' | null>(() =>
    this.direction() === 'asc' || this.direction() === 'desc' ? (this.direction() as 'asc') : null,
  );
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return PAGE_SIZES.includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly tableSort = computed<TableSort>(() => ({
    key: this.sortValue(),
    direction:
      this.directionValue() ??
      (['name', 'daysSinceLastVisit'].includes(this.sortValue()) ? 'asc' : 'desc'),
  }));

  /** The numeric filters as the user is typing them (the URL follows after a short pause). */
  protected readonly numericDraft = linkedSignal<Record<NumericKey, string>>(() => ({
    minVisits: this.minVisits() ?? '',
    maxVisits: this.maxVisits() ?? '',
    minRevenue: this.minRevenue() ?? '',
    maxRevenue: this.maxRevenue() ?? '',
    minDaysSinceLastVisit: this.minDaysSinceLastVisit() ?? '',
    maxDaysSinceLastVisit: this.maxDaysSinceLastVisit() ?? '',
  }));
  private readonly pending: Partial<Record<NumericKey, string | null>> = {};

  /** The name typed in the search (memory only) and the one the requests use (2 to 50 characters). */
  protected readonly searchText = signal('');
  private readonly appliedSearch = signal('');
  /** Dictionary key of what is wrong with the search typed (too short or too long), `null` when it is fine. */
  protected readonly searchError = computed<string | null>(() => {
    const length = this.searchText().trim().length;
    if (length === 0) {
      return null;
    }
    if (length < SEARCH_MIN) {
      return 'CRM.CUSTOMERS.SEARCH_TOO_SHORT';
    }
    return length > SEARCH_MAX ? 'CRM.CUSTOMERS.SEARCH_TOO_LONG' : null;
  });

  private readonly numericFilters = computed(() => {
    const result: Partial<Record<NumericKey, number>> = {};
    for (const { key, whole } of NUMERIC) {
      const value = numberOf(this[key](), whole);
      if (value !== undefined) {
        result[key] = value;
      }
    }
    return result;
  });

  /** The request without its page: what the export sends too. */
  private readonly base = computed(() => {
    const period = this.filters.body();
    if (period === null || !this.listsReady()) {
      return null;
    }
    const filters = {
      ...(this.statusValue() === '' ? {} : { status: this.statusValue() }),
      ...(this.segmentValue() === '' ? {} : { segment: this.segmentValue() }),
      ...(this.hasCardValue() === '' ? {} : { hasCard: this.hasCardValue() === 'yes' }),
      ...(this.tagIds().length === 0
        ? {}
        : { tags: { match: this.tagMatchValue(), ids: this.tagIds() } }),
      ...(this.savedSegment() === '' ? {} : { segmentId: this.savedSegment() }),
      ...this.numericFilters(),
    };
    return {
      ...period,
      ...(this.appliedSearch() === '' ? {} : { search: this.appliedSearch() }),
      ...(Object.keys(filters).length === 0 ? {} : { filters }),
      sort: this.sortValue(),
      ...(this.directionValue() === null ? {} : { direction: this.directionValue() }),
    };
  });

  /** The page in view: the cursor of the server (never in the URL) and the ones to go back to. */
  private readonly pageKey = computed(() =>
    JSON.stringify([this.filters.groupId(), this.base(), this.pageSize()]),
  );
  protected readonly cursor = linkedSignal<string, string | null>({
    source: this.pageKey,
    computation: () => null,
  });
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: this.pageKey,
    computation: () => [],
  });

  protected readonly stats = injectStatsRequest<CrmCustomersAnswer>(
    'crm/customers/stream',
    () => {
      const base = this.base();
      return base === null
        ? null
        : {
            ...base,
            limit: this.pageSize(),
            ...(this.cursor() === null ? {} : { cursor: this.cursor() }),
          };
    },
    (answer) => answer.meta.period,
  );
  protected readonly answer = this.stats.response;
  protected readonly rows = computed(() => this.answer()?.items ?? []);

  /** The rows ticked for the bulk tagging; a new page, filter or answer starts from none. */
  protected readonly selection = linkedSignal<readonly CrmCustomerRow[], ReadonlySet<string>>({
    source: this.rows,
    computation: () => new Set<string>(),
  });
  protected readonly selectedIds = computed(() =>
    this.rows()
      .filter((row) => this.selection().has(row.id))
      .map((row) => row.id),
  );
  protected readonly allSelected = computed(
    () => this.rows().length > 0 && this.selectedIds().length === this.rows().length,
  );
  /** The definitions the last answer could not evaluate, by name and reason. */
  protected readonly staleNotes = computed(() =>
    (this.answer()?.stale ?? []).map((entry) => {
      const name =
        entry.kind === 'tag'
          ? this.definitions.tagsById().get(entry.id ?? '')?.name
          : this.definitions.segments().find((one) => one.id === entry.id)?.name;
      return this.i18n.t('CRM.STALE.NOTE', {
        kind: this.i18n.t(`CRM.STALE.KIND.${entry.kind}`),
        name: name ?? '–',
        reason: this.i18n.t(`CRM.STALE.${entry.reason}`),
      });
    }),
  );

  constructor() {
    effect(() => {
      const stale = this.answer()?.stale;
      untracked(() => this.definitions.noteStale(stale));
    });
  }

  /** The export reads the whole filtered list: no page, no cursor. */
  protected readonly exportSource = computed(() => {
    const query = this.base();
    return query === null || this.answer() === null ? null : { query };
  });

  private readonly language = computed(() => this.i18n.language() ?? DEFAULT_LANGUAGE);

  protected readonly statusOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('CRM.CUSTOMERS.ALL') },
    ...CRM_STATUSES.map((value) => ({ value, label: this.i18n.t(`CRM.STATUS.${value}`) })),
  ]);
  protected readonly segmentOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('CRM.CUSTOMERS.ALL') },
    ...RFM_SEGMENTS.map((value) => ({ value, label: this.i18n.t(`CRM.SEGMENT.${value}`) })),
  ]);
  protected readonly cardOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('CRM.CUSTOMERS.ALL') },
    { value: 'yes', label: this.i18n.t('CRM.CUSTOMERS.CARD_YES') },
    { value: 'no', label: this.i18n.t('CRM.CUSTOMERS.CARD_NO') },
  ]);
  protected readonly numeric = NUMERIC;

  protected readonly columns = computed<TableColumn<CrmCustomerRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`CRM.CUSTOMERS.COLUMN.${key}`);
    const number = (value: number) => this.format.quantity(value);
    const day = (value: string) => formatDay(value, this.language());
    const columns: TableColumn<CrmCustomerRow>[] = [
      ...(this.definitions.canTag()
        ? [{ key: 'select', header: col('SELECT'), narrow: true }]
        : []),
      { key: 'name', header: col('NAME'), sortable: true },
      { key: 'status', header: col('STATUS') },
      ...(this.definitions.tags().length > 0
        ? [{ key: 'tags', header: col('TAGS'), hideNarrow: true }]
        : []),
      { key: 'segment', header: col('SEGMENT'), hideNarrow: true },
      {
        key: 'visits',
        header: col('VISITS'),
        sortable: true,
        align: 'end',
        cell: (row) => number(row.visits),
      },
      {
        key: 'revenue',
        header: col('REVENUE'),
        sortable: true,
        align: 'end',
        cell: (row) => this.format.money(row.revenue),
      },
      {
        key: 'averageTicket',
        header: col('AVERAGE_TICKET'),
        align: 'end',
        hideNarrow: true,
        cell: (row) => this.format.money(row.averageTicket),
      },
      {
        key: 'lastSale',
        header: col('LAST_VISIT'),
        sortable: true,
        align: 'end',
        hideNarrow: true,
        cell: (row) => day(row.lastVisit),
      },
      {
        key: 'daysSinceLastVisit',
        header: col('DAYS_SINCE'),
        sortable: true,
        align: 'end',
        hideNarrow: true,
        cell: (row) => number(row.daysSinceLastVisit),
      },
    ];
    if (this.rows().some((row) => row.margin !== undefined)) {
      columns.push({
        key: 'margin',
        header: col('MARGIN'),
        align: 'end',
        hideNarrow: true,
        cell: (row) => this.marginOf(row),
      });
    }
    if (this.rows().some((row) => row.contact !== undefined)) {
      columns.push(
        {
          key: 'contact',
          header: col('CONTACT'),
          hideNarrow: true,
          cell: (row) => this.contactOf(row),
        },
        {
          key: 'points',
          header: col('POINTS'),
          align: 'end',
          hideNarrow: true,
          cell: (row) => (row.contact === undefined ? '–' : number(row.contact.points)),
        },
        {
          key: 'cards',
          header: col('CARDS'),
          align: 'end',
          hideNarrow: true,
          cell: (row) => (row.contact === undefined ? '–' : number(row.contact.cards)),
        },
      );
    }
    return columns;
  });

  /** The totals of what the filters kept. */
  protected readonly totals = computed(() => {
    const totals = this.answer()?.totals;
    return totals === undefined
      ? []
      : [
          { id: 'customers', value: this.format.quantity(totals.customers) },
          { id: 'visits', value: this.format.quantity(totals.visits) },
          { id: 'sales', value: this.format.quantity(totals.sales) },
          { id: 'revenue', value: this.format.money(totals.revenue) },
        ];
  });

  /** What the page declares about its numbers: window and how the segments were scored. */
  protected readonly note = computed(() => {
    const answer = this.answer();
    if (answer === null) {
      return null;
    }
    const day = (value: string) => formatDay(value, this.language());
    const { window } = answer.meta;
    const blunt = (['recency', 'frequency', 'monetary'] as const)
      .filter((name) => !answer.rfm.discriminating[name])
      .map((name) => this.i18n.t(`CRM.RFM.DIMENSION.${name}`));
    return {
      window: this.i18n.t('CRM.CUSTOMERS.WINDOW_NOTE', {
        months: window.months,
        from: day(window.from),
        to: day(window.to),
      }),
      rfm: this.i18n.t('CRM.CUSTOMERS.RFM_NOTE', {
        count: answer.rfm.customers,
        method: this.i18n.t(`CRM.RFM.METHOD.${answer.rfm.method}`),
      }),
      blunt:
        blunt.length === 0
          ? null
          : this.i18n.t('CRM.OVERVIEW.RFM_BLUNT', { dimensions: blunt.join(', ') }),
    };
  });

  protected readonly rowKey = (row: CrmCustomerRow): string => row.id;

  /** The name of a customer (a copy without a name is told apart). */
  protected nameOf(row: CrmCustomerRow): string {
    return row.name ?? this.i18n.t('CRM.CUSTOMERS.UNNAMED');
  }

  /** The route of the card of a customer. */
  protected cardRoute(row: CrmCustomerRow): string[] {
    return ['/groups', this.filters.groupId() as string, 'crm', 'customers', row.id];
  }

  /** The text of the margin of a row: the amount, "parziale" when only part of the revenue has a cost. */
  private marginOf(row: CrmCustomerRow): string {
    if (row.margin === undefined || row.margin.coverage === null || row.margin.coverage === 0) {
      return '–';
    }
    const text = this.format.money(row.margin.amount);
    return row.margin.coverage < 1 ? `${text} (${this.i18n.t('STATS.PARTIAL')})` : text;
  }

  /** Which contact data a customer has: only presence, never the values. */
  private contactOf(row: CrmCustomerRow): string {
    if (row.contact === undefined) {
      return '–';
    }
    const have = [
      ...(row.contact.hasEmail ? [this.i18n.t('CRM.CUSTOMERS.HAS_EMAIL')] : []),
      ...(row.contact.hasPhone ? [this.i18n.t('CRM.CUSTOMERS.HAS_PHONE')] : []),
    ];
    return have.length === 0 ? this.i18n.t('CRM.CUSTOMERS.NO_CONTACT') : have.join(', ');
  }

  /** The tags of a row that the list knows (an id that is not in the list is not shown). */
  protected tagsOf(row: CrmCustomerRow) {
    return (row.tags ?? []).flatMap((ref) => {
      const tag = this.definitions.tagsById().get(ref.id);
      return tag === undefined ? [] : [{ id: tag.id, name: tag.name, color: tag.color }];
    });
  }

  protected isSelected(row: CrmCustomerRow): boolean {
    return this.selection().has(row.id);
  }

  protected toggleRow(row: CrmCustomerRow, checked: boolean): void {
    this.selection.update((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(row.id);
      } else {
        next.delete(row.id);
      }
      return next;
    });
  }

  protected toggleAll(checked: boolean): void {
    this.selection.set(new Set(checked ? this.rows().map((row) => row.id) : []));
  }

  protected selectLabel(row: CrmCustomerRow): string {
    return this.i18n.t('CRM.CUSTOMERS.SELECT_ROW', { name: this.nameOf(row) });
  }

  protected isTagChosen(id: string): boolean {
    return this.tagIds().includes(id);
  }

  protected onTag(id: string, checked: boolean): void {
    const ids = this.tagIds().filter((one) => one !== id);
    const next = checked ? [...ids, id] : ids;
    this.change({ tags: next.length === 0 ? null : next.join(',') });
  }

  protected onTagMatch(value: string): void {
    this.change({ tagMatch: value === 'any' ? 'any' : null });
  }

  protected onSavedSegment(value: string): void {
    this.change({ segmentId: value === '' ? null : value });
  }

  /** The tagging was applied: the rows are read again to show the new tags. */
  protected onTagged(): void {
    this.stats.reload();
  }

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(() => {
      const term = text.trim();
      this.appliedSearch.set(term.length >= SEARCH_MIN && term.length <= SEARCH_MAX ? term : '');
    });
  }

  protected onStatus(value: string): void {
    this.change({ status: value === '' ? null : value });
  }

  protected onSegment(value: string): void {
    this.change({ segment: value === '' ? null : value });
  }

  protected onCard(value: string): void {
    this.change({ hasCard: value === '' ? null : value });
  }

  protected onNumber(key: NumericKey, text: string): void {
    this.numericDraft.update((draft) => ({ ...draft, [key]: text }));
    this.pending[key] = text.trim() === '' ? null : text.trim();
    this.numberDebouncer.schedule(() => {
      const changes = { ...this.pending };
      for (const name of Object.keys(this.pending)) {
        delete this.pending[name as NumericKey];
      }
      this.change(changes);
    });
  }

  protected onSort(sort: TableSort): void {
    this.change({ sort: sort.key, direction: sort.direction });
  }

  protected onLimit(limit: number): void {
    this.change({ limit: String(limit) });
  }

  protected onNext(cursor: string): void {
    this.cursorStack.update((stack) => [...stack, this.cursor()]);
    this.cursor.set(cursor);
  }

  protected onPrevious(): void {
    const stack = this.cursorStack();
    this.cursorStack.set(stack.slice(0, -1));
    this.cursor.set(stack[stack.length - 1] ?? null);
  }

  private change(change: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: change,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
