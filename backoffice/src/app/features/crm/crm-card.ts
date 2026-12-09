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
import { RouterLink } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData } from '../../shared/ui/chart/chart.types';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { StatsFilters } from '../stats/stats-filters';
import { StatsFormat } from '../stats/stats-format';
import { injectStatsRequest } from '../stats/stats-query';
import { StatsTable } from '../stats/stats-table';
import { CrmDefinitions } from './crm-definitions';
import { CrmTagChip } from './crm-tag-chip';
import { formatBirthday, formatDay, formatMonth } from './crm-format';
import { CrmState } from './crm-state';
import { CrmCardAnswer, CrmCustomerCard, CrmHabit } from './crm.types';
import { LinkButton } from '../../shared/ui/button/link-button';
import { StatsGuide } from '../stats/stats-guide';

/** The id of a customer in the URL: 24 lowercase hexadecimal characters. */
const CUSTOMER_ID = /^[0-9a-f]{24}$/;

/**
 * The card of one customer (`groups/:groupId/crm/customers/:customerId`): its figures over the
 * profiling window (visits, revenue, average ticket, first and last visit, days since the last
 * one, margin with how much of the revenue has a known cost), its habits (the most frequent
 * weekday, time slot, order channel and payment channel, with the share of visits they cover),
 * the five products it bought most, the visits by month and, for who may read contacts, what the
 * contact has (birthday without the year, whether there are an e-mail and a phone, points and
 * cards; never their values). A customer that does not exist, is out of the perimeter or has no
 * sale in the window answers the same `404`. The purchases are the ones of the contact page.
 * A tag panel shows the manual tags (who holds `crm:tag` adds and removes them here) and the
 * automatic ones, read only, with where each comes from ("dinamico": worked out at this read;
 * "conquistato": earned for good).
 */
@Component({
  selector: 'fc-crm-card',
  imports: [
    LinkButton,
    Button,
    Chart,
    CrmState,
    CrmTagChip,
    FormError,
    RouterLink,
    Select,
    Skeleton,
    StatsGuide,
    StatsTable,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './crm-card.html',
  styleUrl: './crm-card.css',
})
export class CrmCard {
  protected readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly session = inject(SessionService);
  protected readonly definitions = inject(CrmDefinitions);

  /** The customer of the route. */
  readonly customerId = input.required<string>();

  protected readonly stats = injectStatsRequest<CrmCardAnswer>(
    'crm/customer/stream',
    () => {
      const period = this.filters.body();
      return period === null || !CUSTOMER_ID.test(this.customerId())
        ? null
        : { ...period, customerId: this.customerId() };
    },
    (answer) => answer.meta.period,
  );
  protected readonly answer = this.stats.response;
  protected readonly customer = computed(() => this.answer()?.customer ?? null);
  /** The ids of the manual tags the customer holds: the card's, then what each tagging answered. */
  protected readonly manualIds = linkedSignal<CrmCustomerCard | null, readonly string[]>({
    source: this.customer,
    computation: (card) =>
      (card?.tags ?? []).filter((ref) => ref.origin === 'manual').map((ref) => ref.id),
  });
  /** The tags of a customer that the list knows (an id that is not in the list is not shown). */
  protected readonly manualTags = computed(() =>
    this.manualIds().flatMap((id) => {
      const tag = this.definitions.tagsById().get(id);
      return tag === undefined ? [] : [{ id, name: tag.name, color: tag.color }];
    }),
  );
  protected readonly automaticTags = computed(() =>
    (this.customer()?.tags ?? [])
      .filter((ref) => ref.origin !== 'manual')
      .flatMap((ref) => {
        const tag = this.definitions.tagsById().get(ref.id);
        return tag === undefined
          ? []
          : [{ id: ref.id, name: tag.name, color: tag.color, origin: ref.origin }];
      }),
  );
  protected readonly addOptions = computed<SelectOption[]>(() =>
    this.definitions
      .manualTags()
      .filter((tag) => !this.manualIds().includes(tag.id))
      .map((tag) => ({ value: tag.id, label: tag.name })),
  );
  protected readonly toAdd = signal('');
  protected readonly tagging = signal(false);
  protected readonly tagFailure = signal<string | null>(null);
  /** The definitions the read could not evaluate, by name and reason. */
  protected readonly staleNotes = computed(() =>
    (this.answer()?.stale ?? []).map((entry) =>
      this.i18n.t('CRM.STALE.NOTE', {
        kind: this.i18n.t(`CRM.STALE.KIND.${entry.kind}`),
        name:
          (entry.kind === 'tag'
            ? this.definitions.tagsById().get(entry.id ?? '')?.name
            : this.definitions.segments().find((one) => one.id === entry.id)?.name) ?? '–',
        reason: this.i18n.t(`CRM.STALE.${entry.reason}`),
      }),
    ),
  );

  constructor() {
    effect(() => {
      const stale = this.answer()?.stale;
      untracked(() => this.definitions.noteStale(stale));
    });
  }

  protected addTag(): Promise<void> {
    const id = this.toAdd();
    this.toAdd.set('');
    return this.change([id], []);
  }

  protected removeTag(id: string): Promise<void> {
    return this.change([], [id]);
  }

  private async change(add: readonly string[], remove: readonly string[]): Promise<void> {
    this.tagging.set(true);
    this.tagFailure.set(null);
    try {
      const result = await this.definitions.tagCustomer(this.customerId(), add, remove);
      this.manualIds.set(result.tags);
    } catch (error) {
      this.tagFailure.set(failureMessage(this.i18n, error));
    } finally {
      this.tagging.set(false);
    }
  }

  private readonly language = computed(() => this.i18n.language() ?? DEFAULT_LANGUAGE);

  /** The purchases are in the contact page: for who may read contacts and sales. */
  protected readonly purchases = computed(
    () => this.session.can('contacts:read') && this.session.can('sales:read'),
  );
  protected readonly contactRoute = computed(() => [
    '/groups',
    this.filters.groupId() as string,
    'contacts',
    this.customerId(),
  ]);
  protected readonly backRoute = computed(() => [
    '/groups',
    this.filters.groupId() as string,
    'crm',
    'customers',
  ]);

  protected readonly name = computed(
    () => this.customer()?.name ?? this.i18n.t('CRM.CUSTOMERS.UNNAMED'),
  );
  protected readonly window = computed(() => {
    const meta = this.answer()?.meta;
    return meta === undefined
      ? ''
      : this.i18n.t('CRM.CUSTOMERS.WINDOW_NOTE', {
          months: meta.window.months,
          from: formatDay(meta.window.from, this.language()),
          to: formatDay(meta.window.to, this.language()),
        });
  });

  /** The figures of the card, in order. */
  protected readonly figures = computed(() => {
    const customer = this.customer()!;
    const day = (value: string) => formatDay(value, this.language());
    const margin = customer.margin;
    const figures: { id: string; value: string; note: string | null }[] = [
      { id: 'visits', value: this.format.quantity(customer.visits), note: null },
      {
        id: 'visitsInPeriod',
        value: this.format.quantity(customer.visitsInPeriod),
        note: null,
      },
      { id: 'sales', value: this.format.quantity(customer.sales), note: null },
      { id: 'revenue', value: this.format.money(customer.revenue), note: null },
      {
        id: 'revenueInPeriod',
        value: this.format.money(customer.revenueInPeriod),
        note: null,
      },
      { id: 'averageTicket', value: this.format.money(customer.averageTicket), note: null },
      { id: 'averagePerVisit', value: this.format.money(customer.averagePerVisit), note: null },
      { id: 'firstVisit', value: day(customer.firstVisit), note: null },
      { id: 'lastVisit', value: day(customer.lastVisit), note: null },
      {
        id: 'daysSinceLastVisit',
        value: this.format.quantity(customer.daysSinceLastVisit),
        note: null,
      },
    ];
    if (margin !== undefined) {
      figures.push({
        id: 'margin',
        value: this.format.money(margin.amount),
        note:
          margin.coverage === null
            ? this.i18n.t('CRM.CARD.COVERAGE_NONE')
            : this.i18n.t('CRM.CARD.COVERAGE', { share: this.format.percent(margin.coverage) }),
      });
    }
    return figures;
  });

  /** One line per habit: what it is, its value and the share of the visits it covers. */
  protected readonly habitHeaders = computed(() =>
    ['HABIT', 'VALUE', 'SHARE', 'VISITS'].map((key) => this.i18n.t(`CRM.CARD.COLUMN.${key}`)),
  );
  protected readonly habitRows = computed(() => {
    const { habits } = this.customer()!;
    const line = <T extends string | number>(
      id: string,
      habit: CrmHabit<T> | null,
      text: (value: T) => string,
    ) => [
      this.i18n.t(`CRM.CARD.HABIT.${id}`),
      habit === null ? '–' : text(habit.value),
      habit === null ? '–' : this.format.percent(habit.share),
      habit === null ? '–' : this.format.quantity(habit.visits),
    ];
    return [
      line('weekday', habits.weekday, (value) => this.format.code('weekday', String(value))),
      line('timeSlot', habits.timeSlot, (value) => value),
      line('orderChannel', habits.orderChannel, (value) => this.format.code('orderChannel', value)),
      line('paymentChannel', habits.paymentChannel, (value) =>
        this.format.code('paymentChannel', value),
      ),
    ];
  });

  protected readonly productHeaders = computed(() =>
    ['PRODUCT', 'CODE', 'QUANTITY'].map((key) => this.i18n.t(`CRM.CARD.COLUMN.${key}`)),
  );
  protected readonly productRows = computed(() =>
    this.customer()!.favoriteProducts.map((product) => [
      product.name ?? this.i18n.t('CRM.CARD.PRODUCT_UNNAMED'),
      product.code ?? '–',
      this.format.quantity(product.quantity),
    ]),
  );

  protected readonly monthsChart = computed<ChartData>(() => {
    const months = this.customer()!.visitsByMonth;
    return {
      categories: months.map((month) => formatMonth(month.month, this.language())),
      series: [
        {
          name: this.i18n.t('CRM.CARD.COLUMN.VISITS'),
          values: months.map((month) => month.visits),
        },
      ],
    };
  });
  protected readonly quantityChart = (value: number): string => this.format.quantity(value);
  protected readonly monthHeaders = computed(() =>
    ['MONTH', 'VISITS', 'REVENUE'].map((key) => this.i18n.t(`CRM.CARD.COLUMN.${key}`)),
  );
  protected readonly monthRows = computed(() =>
    this.customer()!.visitsByMonth.map((month) => [
      formatMonth(month.month, this.language()),
      this.format.quantity(month.visits),
      this.format.money(month.revenue),
    ]),
  );

  /** What the contact has (only for who may read contacts). */
  protected readonly contact = computed(() => {
    const contact = this.customer()?.contact;
    if (contact === undefined) {
      return null;
    }
    const yes = (value: boolean) => this.i18n.t(value ? 'COMMON.YES' : 'COMMON.NO');
    return [
      {
        id: 'birthday',
        value:
          contact.birthday === null
            ? '–'
            : formatBirthday(contact.birthday.month, contact.birthday.day, this.language()),
      },
      { id: 'hasEmail', value: yes(contact.hasEmail) },
      { id: 'hasPhone', value: yes(contact.hasPhone) },
      { id: 'points', value: this.format.quantity(contact.points) },
      { id: 'cards', value: this.format.quantity(contact.cards) },
    ];
  });
}
