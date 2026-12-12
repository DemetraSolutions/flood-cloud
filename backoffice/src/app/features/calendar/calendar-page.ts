import { httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { readStorage, writeStorage } from '../../core/storage';
import { Button } from '../../shared/ui/button/button';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SelectOption } from '../../shared/ui/select/select';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { loadAll } from '../places/lookup-loader';
import { apiErrorOf } from '../profile/sessions';
import { AppointmentForm } from './appointment-form';
import { AppointmentMove, MoveTarget } from './appointment-move';
import { CalendarApi } from './calendar-api';
import { calendarFailure, periodTitle, weekdayName } from './calendar-format';
import { holidayOf } from './calendar-holidays';
import { dayBlocks, eventsByDay, staffColumns } from './calendar-layout';
import { CalendarMonth } from './calendar-month';
import {
  addDays,
  addMonths,
  DateString,
  isBeyondHorizon,
  firstOfMonth,
  minutesOfDay,
  minutesToTime,
  monthWeeks,
  startOfWeek,
  todayIn,
  weekDates,
  zonedToInstant,
} from './calendar-time';
import { BlockDrop, CalendarTimeGrid, GridCreate, TimeGridColumn } from './calendar-time-grid';
import { CalendarToolbar } from './calendar-toolbar';
import { CalendarYear } from './calendar-year';
import { EventDetails } from './event-details';
import { EventForm } from './event-form';
import {
  CalendarEvents,
  CalendarOptions,
  CalendarView,
  DEFAULT_VIEW,
  parseDay,
  parseView,
  VersionedEvent,
  viewStorageKey,
} from './calendar.types';

const OBJECT_ID = /^[0-9a-f]{24}$/;
const NO_EVENTS: CalendarEvents = { truncated: false, events: [] };
const MINUTE_MS = 60_000;

/** What the open dialog is about. */
type DialogState =
  | { readonly kind: 'details'; readonly eventId: string }
  | { readonly kind: 'new-appointment' }
  | { readonly kind: 'edit-appointment'; readonly versioned: VersionedEvent }
  | { readonly kind: 'new-event'; readonly date: DateString; readonly time: string }
  | { readonly kind: 'edit-event'; readonly versioned: VersionedEvent }
  | { readonly kind: 'move'; readonly eventId: string; readonly target: MoveTarget | null };

/**
 * The calendar and the appointments of a point of sale (`/groups/:groupId/calendar`). The point of
 * sale, the view (day, week, month, year, staff) and the day live in the URL, and the last view
 * the user chose is remembered. Everything is shown in the time zone of the point of sale, not of
 * the browser. The page orchestrates: it reads the options and the events of the period, draws
 * the view, and opens the dialogs (card, booking, generic event, move) that do the writes.
 * Without `calendar:write` it is read only; without the appointments function of the group the
 * server refuses and the page says so.
 */
@Component({
  selector: 'fc-calendar-page',
  imports: [
    AppointmentForm,
    AppointmentMove,
    Button,
    CalendarMonth,
    CalendarTimeGrid,
    CalendarToolbar,
    CalendarYear,
    EmptyState,
    ErrorState,
    EventDetails,
    EventForm,
    PageHeader,
    TPipe,
  ],
  templateUrl: './calendar-page.html',
  styleUrl: './calendar-page.css',
})
export class CalendarPage {
  private readonly api = inject(CalendarApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly placeId = input<string>();
  readonly view = input<string>();
  readonly date = input<string>();

  protected readonly canWrite = computed(() => this.session.can('calendar:write'));

  // The current time, for "today" and the line of now (once a minute).
  protected readonly now = signal(Date.now());

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), MINUTE_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  // Places and companies.
  protected readonly placesRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  private readonly companiesRead = resource({
    params: () => (this.session.can('companies:read') ? this.groupId() : undefined),
    loader: ({ params }) => loadAll(this.store, params, 'companies'),
  });
  protected readonly company = signal('');
  protected readonly companyOptions = computed<SelectOption[]>(() =>
    (this.companiesRead.hasValue() ? this.companiesRead.value() : []).map((item) => ({
      value: item.id,
      label: item.name,
    })),
  );
  protected readonly showCompany = computed(() => this.companyOptions().length > 1);
  private readonly placeItems = computed(() =>
    (this.placesRead.hasValue() ? this.placesRead.value() : []).filter(
      (place) => place.trashed !== true && (this.company() === '' || place.companyId === this.company()),
    ),
  );
  protected readonly placeOptions = computed<SelectOption[]>(() =>
    this.placeItems().map((place) => ({ value: place.id, label: place.name })),
  );
  /** The point of sale shown: the one in the URL, or the only one the user can see. */
  protected readonly activePlaceId = computed(() => {
    const id = this.placeId() ?? '';
    if (OBJECT_ID.test(id)) {
      return id;
    }
    const items = this.placeItems();
    return items.length === 1 ? items[0]!.id : '';
  });
  private readonly placeName = computed(
    () => this.placeItems().find((place) => place.id === this.activePlaceId())?.name ?? '',
  );
  protected readonly placesFailure = computed(() => apiErrorOf(this.placesRead.error()));
  protected readonly placesMessage = computed(() => calendarFailure(this.i18n, this.placesRead.error()));

  // Options of the point of sale.
  protected readonly optionsRead = httpResource<ApiData<CalendarOptions>>(() => {
    const placeId = this.activePlaceId();
    return placeId === ''
      ? undefined
      : { url: `${this.api.baseUrl(this.groupId())}/options`, params: { placeId } };
  });
  protected readonly options = computed(() =>
    this.optionsRead.hasValue() ? this.optionsRead.value().data : null,
  );
  protected readonly timeZone = computed(() => this.options()?.timeZone ?? null);
  protected readonly optionsError = computed(() => apiErrorOf(this.optionsRead.error()));
  protected readonly featureOff = computed(() => this.optionsError()?.code === 'FEATURE_DISABLED');
  protected readonly optionsMessage = computed(() => calendarFailure(this.i18n, this.optionsRead.error()));

  // The view, the day and the period.
  private readonly preferred = computed<CalendarView>(
    () => parseView(readStorage(viewStorageKey(this.session.me()?.id))) ?? DEFAULT_VIEW,
  );
  protected readonly activeView = computed<CalendarView>(() => parseView(this.view()) ?? this.preferred());
  protected readonly today = computed(() =>
    todayIn(this.now(), this.timeZone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  protected readonly activeDate = computed<DateString>(() => parseDay(this.date()) ?? this.today());
  protected readonly title = computed(() =>
    periodTitle(this.activeView(), this.activeDate(), this.i18n.locale()),
  );
  protected readonly year = computed(() => Number(this.activeDate().slice(0, 4)));
  protected readonly month = computed(() => Number(this.activeDate().slice(5, 7)));

  /** The instants the events are read for; `null` where none are (the year view, no time zone yet). */
  private readonly range = computed(() => {
    const zone = this.timeZone();
    const view = this.activeView();
    if (zone === null || view === 'year') {
      return null;
    }
    const date = this.activeDate();
    let first = date;
    let after = addDays(date, 1);
    if (view === 'week') {
      first = startOfWeek(date);
      after = addDays(first, 7);
    } else if (view === 'month') {
      const weeks = monthWeeks(date);
      first = weeks[0]![0]!;
      after = addDays(weeks[weeks.length - 1]![6]!, 1);
    }
    return {
      from: new Date(zonedToInstant(first, '00:00', zone)).toISOString(),
      to: new Date(zonedToInstant(after, '00:00', zone)).toISOString(),
    };
  });
  protected readonly eventsRead = httpResource<ApiData<CalendarEvents>>(() => {
    const range = this.range();
    return range === null
      ? undefined
      : {
          url: `${this.api.baseUrl(this.groupId())}/events`,
          params: { placeId: this.activePlaceId(), ...range },
        };
  });
  /** The events on screen: the ones just read, or the previous ones of the same point of sale while others load. */
  private readonly events = linkedSignal<
    { value: CalendarEvents | undefined; place: string },
    CalendarEvents
  >({
    source: () => ({
      value: this.eventsRead.hasValue() ? this.eventsRead.value().data : undefined,
      place: this.activePlaceId(),
    }),
    computation: (source, previous) =>
      source.value ??
      (previous !== undefined && previous.source.place === source.place ? previous.value : NO_EVENTS),
  });
  protected readonly truncated = computed(() => this.events().truncated);
  protected readonly eventsError = computed(() => apiErrorOf(this.eventsRead.error()));
  protected readonly eventsMessage = computed(() => calendarFailure(this.i18n, this.eventsRead.error()));

  // What the views draw.
  protected readonly columns = computed<TimeGridColumn[]>(() => {
    const zone = this.timeZone();
    const options = this.options();
    const view = this.activeView();
    if (zone === null || options === null || (view !== 'day' && view !== 'week' && view !== 'staff')) {
      return [];
    }
    const events = this.events().events;
    const date = this.activeDate();
    if (view === 'staff') {
      const staff = [...new Map(options.services.flatMap((service) => service.staff).map((p) => [p.id, p])).values()];
      return staffColumns(events, date, zone, staff).map((column) => ({
        key: column.staff?.id ?? 'unassigned',
        date,
        heading: column.staff?.name ?? this.i18n.t('CALENDAR.STAFF.UNASSIGNED'),
        subheading: null,
        today: false,
        staffId: column.staff?.id ?? null,
        blocks: column.blocks,
      }));
    }
    return (view === 'day' ? [date] : weekDates(date)).map((day) => {
      const holiday = holidayOf(day);
      return {
        key: day,
        date: day,
        heading: `${weekdayName(day, this.i18n.locale(), 'short')} ${Number(day.slice(8))}`,
        subheading: holiday === null ? null : this.i18n.t(`CALENDAR.HOLIDAY.${holiday}`),
        today: day === this.today(),
        staffId: undefined,
        blocks: dayBlocks(events, day, zone),
      };
    });
  });
  protected readonly weeks = computed(() => monthWeeks(this.activeDate()));
  protected readonly monthDays = computed(() => {
    const zone = this.timeZone();
    return zone === null || this.activeView() !== 'month'
      ? new Map()
      : eventsByDay(this.events().events, this.weeks().flat(), zone);
  });
  protected readonly gridLabel = computed(() =>
    this.i18n.t('CALENDAR.GRID.LABEL', { period: this.title(), place: this.placeName() }),
  );
  protected readonly announcement = computed(() =>
    this.i18n.t('CALENDAR.ANNOUNCE.PERIOD', {
      view: this.i18n.t(`CALENDAR.VIEW.${this.activeView()}`),
      period: this.title(),
    }),
  );
  /** Whether appointments can be dragged: the user may write, the point of sale has a step. */
  protected readonly canMove = computed(
    () => this.canWrite() && this.options()?.appointment.stepMinutes != null,
  );

  // Dialogs.
  protected readonly dialog = signal<DialogState | null>(null);
  protected readonly detailsId = computed(() => {
    const dialog = this.dialog();
    return dialog?.kind === 'details' ? dialog.eventId : null;
  });
  protected readonly appointmentDialog = computed(() => {
    const dialog = this.dialog();
    if (dialog?.kind === 'new-appointment') {
      return { current: null };
    }
    return dialog?.kind === 'edit-appointment' ? { current: dialog.versioned } : null;
  });
  protected readonly eventDialog = computed(() => {
    const dialog = this.dialog();
    if (dialog?.kind === 'new-event') {
      return { current: null, date: dialog.date, time: dialog.time };
    }
    return dialog?.kind === 'edit-event'
      ? { current: dialog.versioned, date: this.activeDate(), time: '09:00' }
      : null;
  });
  protected readonly moveDialog = computed(() => {
    const dialog = this.dialog();
    return dialog?.kind === 'move' ? dialog : null;
  });

  // The way around.
  private navigate(change: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: change,
      queryParamsHandling: 'merge',
    });
  }

  protected onPlace(placeId: string): void {
    this.navigate({ placeId: placeId === '' ? null : placeId });
  }

  protected onCompany(companyId: string): void {
    this.company.set(companyId);
    this.navigate({ placeId: null });
  }

  protected setView(view: CalendarView): void {
    writeStorage(viewStorageKey(this.session.me()?.id), view);
    this.navigate({ view });
  }

  protected step(direction: 1 | -1): void {
    const date = this.activeDate();
    const view = this.activeView();
    const next =
      view === 'week'
        ? addDays(date, 7 * direction)
        : view === 'month'
          ? addMonths(date, direction)
          : view === 'year'
            ? addMonths(date, 12 * direction)
            : addDays(date, direction);
    this.navigate({ date: next });
  }

  protected goToday(): void {
    this.navigate({ date: this.today() });
  }

  protected setMonth(month: number): void {
    this.navigate({ date: addMonths(this.activeDate(), month - this.month()) });
  }

  protected setYear(year: number): void {
    this.navigate({ date: addMonths(this.activeDate(), (year - this.year()) * 12) });
  }

  protected showDay(date: DateString): void {
    this.navigate({ view: 'day', date });
  }

  protected showMonth(month: number): void {
    this.navigate({ view: 'month', date: firstOfMonth(this.year(), month) });
  }

  // Opening things.
  protected openEvent(eventId: string): void {
    this.dialog.set({ kind: 'details', eventId });
  }

  protected newAppointment(): void {
    this.dialog.set({ kind: 'new-appointment' });
  }

  protected newEvent(date: DateString = this.activeDate(), time = '09:00'): void {
    this.dialog.set({ kind: 'new-event', date, time });
  }

  protected createAt(target: GridCreate): void {
    if (this.canWrite()) {
      this.newEvent(target.date, minutesToTime(target.minutes));
    }
  }

  protected createOn(date: DateString): void {
    if (this.canWrite()) {
      this.newEvent(date);
    }
  }

  protected edit(versioned: VersionedEvent): void {
    this.dialog.set({
      kind: versioned.item.kind === 'appointment' ? 'edit-appointment' : 'edit-event',
      versioned,
    });
  }

  protected startMove(eventId: string): void {
    this.dialog.set({ kind: 'move', eventId, target: null });
  }

  /** An appointment was dropped on a column: the move dialog opens with the new time to confirm. */
  protected dropped(drop: BlockDrop): void {
    const zone = this.timeZone();
    const options = this.options();
    const { block, column } = drop;
    if (zone === null || options === null || block.event.kind !== 'appointment') {
      return;
    }
    if (isBeyondHorizon(column.date, this.today())) {
      this.toast.info(this.i18n.t(issueMessageKey('tooFar')));
      return;
    }
    const offset =
      block.service === null
        ? 0
        : Math.max(0, minutesOfDay(Date.parse(block.service.start), zone) - minutesOfDay(Date.parse(block.event.start), zone));
    const target: { date: DateString; time: string; staffId?: string } = {
      date: column.date,
      time: minutesToTime(Math.max(0, drop.minutes - offset)),
    };
    if (column.staffId !== undefined && column.staffId !== (block.service?.staff?.id ?? null)) {
      const only = block.event.services.length === 1 ? block.event.services[0]! : null;
      const allowed =
        column.staffId !== null &&
        only !== null &&
        (options.services.find((service) => service.productId === only.productId)?.staff ?? []).some(
          (person) => person.id === column.staffId,
        );
      if (!allowed) {
        this.toast.info(this.i18n.t('CALENDAR.MOVE.STAFF_NOT_ALLOWED'));
        return;
      }
      target.staffId = column.staffId as string;
    }
    this.dialog.set({ kind: 'move', eventId: block.event.id, target });
  }

  // Results of the dialogs.
  protected closeDialog(): void {
    this.dialog.set(null);
  }

  protected saved(messageKey: string): void {
    this.dialog.set(null);
    this.eventsRead.reload();
    this.toast.success(this.i18n.t(messageKey));
  }

  /** The item was changed by someone else: the card is read again and the events too. */
  protected stale(eventId: string): void {
    this.eventsRead.reload();
    this.dialog.set({ kind: 'details', eventId });
  }

  protected reload(): void {
    this.placesRead.reload();
    this.optionsRead.reload();
    this.eventsRead.reload();
  }

  protected print(): void {
    window.print();
  }
}
