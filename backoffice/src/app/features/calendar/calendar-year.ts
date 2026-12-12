import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { moveOnDays } from './calendar-grid-nav';
import { holidayOf } from './calendar-holidays';
import { longDate, monthName, weekdayName } from './calendar-format';
import { DateString, firstOfMonth, monthWeeks } from './calendar-time';

/**
 * The year view: twelve small months for moving around only (no events are loaded). Choosing a day
 * opens the day view, choosing a month name opens the month view. The days are the cells of ARIA
 * grids: the arrows move between days (also from one month to the next), Home and End to the start
 * and the end of the week, Enter chooses the day.
 */
@Component({
  selector: 'fc-calendar-year',
  templateUrl: './calendar-year.html',
  styleUrl: './calendar-year.css',
})
export class CalendarYear {
  private readonly i18n = inject(I18nService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Accessible name of the view (already translated). */
  readonly label = input.required<string>();
  readonly year = input.required<number>();
  readonly today = input.required<DateString>();
  /** The day the calendar is on. */
  readonly date = input.required<DateString>();
  /** The user chose a day. */
  readonly pickDay = output<DateString>();
  /** The user chose a month (1 to 12). */
  readonly pickMonth = output<number>();

  private readonly focused = signal<DateString | null>(null);

  protected readonly weekdays = computed(() =>
    monthWeeks(firstOfMonth(this.year(), 1))[0]!.map((date) =>
      weekdayName(date, this.i18n.locale(), 'short').slice(0, 1),
    ),
  );

  /** The day of each month that is the tab stop: the focused one, today, or the first. */
  private tabbable(month: number): DateString {
    const first = firstOfMonth(this.year(), month);
    const focused = this.focused();
    for (const candidate of [focused, this.today(), this.date()]) {
      if (candidate !== null && candidate.startsWith(first.slice(0, 7))) {
        return candidate;
      }
    }
    return first;
  }

  protected readonly months = computed(() =>
    Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const first = firstOfMonth(this.year(), month);
      const tab = this.tabbable(month);
      return {
        month,
        name: monthName(month, this.i18n.locale()),
        weeks: monthWeeks(first).map((week) =>
          week.map((date) => {
            const inside = date.startsWith(first.slice(0, 7));
            const holiday = holidayOf(date);
            return {
              date,
              inside,
              day: Number(date.slice(8)),
              today: date === this.today(),
              selected: date === this.date(),
              tabbable: inside && date === tab,
              holiday: holiday === null ? null : this.i18n.t(`CALENDAR.HOLIDAY.${holiday}`),
              label: longDate(date, this.i18n.locale()),
            };
          }),
        ),
      };
    }),
  );

  protected onKeydown(event: KeyboardEvent, date: DateString): void {
    const year = String(this.year()).padStart(4, '0');
    const target = moveOnDays(event.key, date, (day) => day.startsWith(year));
    if (target !== null) {
      event.preventDefault();
      this.focused.set(target);
      this.host.nativeElement.querySelector<HTMLElement>(`[data-date="${target}"]`)?.focus();
    }
  }
}
