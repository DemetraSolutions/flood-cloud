import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { readableColors } from './calendar-colors';
import { moveOnDays } from './calendar-grid-nav';
import { holidayOf } from './calendar-holidays';
import { timeOf, DateString } from './calendar-time';
import { longDate, weekdayName } from './calendar-format';
import { CalendarEvent } from './calendar.types';

/** Items listed in a day of the month before "+N altri". */
export const MONTH_VISIBLE_EVENTS = 3;

/**
 * The month grid: the weeks of a month with the items of each day (the first three, then "+N
 * altri"). The number of a day opens the day view; an item opens its card; a click on the empty
 * part of a day starts a new generic event on it. The days are the cells of an ARIA grid: the
 * arrows move between days, Home and End to the start and the end of the week, Enter opens the day.
 */
@Component({
  selector: 'fc-calendar-month',
  imports: [TPipe],
  templateUrl: './calendar-month.html',
  styleUrl: './calendar-month.css',
})
export class CalendarMonth {
  private readonly i18n = inject(I18nService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Accessible name of the grid (already translated). */
  readonly label = input.required<string>();
  /** The weeks to show, Monday first. */
  readonly weeks = input.required<readonly (readonly DateString[])[]>();
  /** The month shown (`YYYY-MM`): days of other months are dimmed. */
  readonly month = input.required<string>();
  /** The items of each day. */
  readonly days = input.required<ReadonlyMap<DateString, readonly CalendarEvent[]>>();
  readonly today = input.required<DateString>();
  /** Zone of the point of sale. */
  readonly timeZone = input.required<string>();
  /** The user opened an item. */
  readonly openEvent = output<string>();
  /** The user chose to see a day. */
  readonly openDay = output<DateString>();
  /** The user clicked the empty part of a day. */
  readonly create = output<DateString>();

  private readonly focused = signal<DateString | null>(null);

  protected readonly weekdays = computed(() =>
    (this.weeks()[0] ?? []).map((date) => ({
      short: weekdayName(date, this.i18n.locale(), 'short'),
      long: weekdayName(date, this.i18n.locale(), 'long'),
    })),
  );

  private readonly tabbable = computed(() => {
    const all = this.weeks().flat();
    const focused = this.focused();
    if (focused !== null && all.includes(focused)) {
      return focused;
    }
    return all.includes(this.today()) ? this.today() : `${this.month()}-01`;
  });

  protected readonly rows = computed(() =>
    this.weeks().map((week) =>
      week.map((date) => {
        const events = this.days().get(date) ?? [];
        const holiday = holidayOf(date);
        return {
          date,
          day: Number(date.slice(8)),
          outside: !date.startsWith(this.month()),
          today: date === this.today(),
          tabbable: date === this.tabbable(),
          holiday: holiday === null ? null : this.i18n.t(`CALENDAR.HOLIDAY.${holiday}`),
          label: longDate(date, this.i18n.locale()),
          events: events.slice(0, MONTH_VISIBLE_EVENTS).map((event) => ({
            id: event.id,
            title: event.title,
            time: timeOf(Date.parse(event.start), this.timeZone()),
            kind: event.kind,
            colors: readableColors(event.backgroundColor, event.textColor),
          })),
          more: Math.max(0, events.length - MONTH_VISIBLE_EVENTS),
        };
      }),
    ),
  );

  protected onDayKeydown(event: KeyboardEvent, date: DateString): void {
    const all = this.weeks().flat();
    const target = moveOnDays(event.key, date, (day) => all.includes(day));
    if (target !== null) {
      event.preventDefault();
      this.focused.set(target);
      this.host.nativeElement.querySelector<HTMLElement>(`[data-date="${target}"]`)?.focus();
    }
  }

  protected onCellClick(event: MouseEvent, date: DateString): void {
    if (event.target === event.currentTarget) {
      this.create.emit(date);
    }
  }
}
