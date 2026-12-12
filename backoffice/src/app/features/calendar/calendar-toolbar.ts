import { Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { IconButton } from '../../shared/ui/icon-button/icon-button';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { monthName } from './calendar-format';
import { CALENDAR_VIEWS, CalendarView } from './calendar.types';

/** Years offered before and after the one on screen. */
const YEAR_SPAN = 5;

/**
 * The tool bar of the calendar: the company and point-of-sale choice, the way around (previous,
 * today, next, month and year) and the views. It only shows what it is given and says what the
 * user chose; the page does the rest.
 */
@Component({
  selector: 'fc-calendar-toolbar',
  imports: [Button, IconButton, Select, TPipe],
  templateUrl: './calendar-toolbar.html',
  styleUrl: './calendar-toolbar.css',
})
export class CalendarToolbar {
  private readonly i18n = inject(I18nService);

  readonly view = input.required<CalendarView>();
  /** The title of the period on screen (already translated). */
  readonly title = input.required<string>();
  readonly year = input.required<number>();
  readonly month = input.required<number>();
  readonly places = input.required<readonly SelectOption[]>();
  readonly placeId = input('');
  readonly companies = input<readonly SelectOption[]>([]);
  readonly companyId = input('');
  /** Whether the company choice is offered. */
  readonly showCompany = input(false);
  /** Whether the way around works (it needs a point of sale with its time zone). */
  readonly ready = input(false);
  readonly previous = output<void>();
  readonly next = output<void>();
  readonly today = output<void>();
  readonly viewChange = output<CalendarView>();
  readonly monthChange = output<number>();
  readonly yearChange = output<number>();
  readonly placeChange = output<string>();
  readonly companyChange = output<string>();

  protected readonly views = CALENDAR_VIEWS;
  /** The unit the arrows move by (the staff view moves by day). */
  protected readonly unit = computed(() => {
    const view = this.view();
    return view === 'staff' ? 'DAY' : view.toUpperCase();
  });
  protected readonly months = computed<SelectOption[]>(() =>
    Array.from({ length: 12 }, (_, index) => ({
      value: String(index + 1),
      label: monthName(index + 1, this.i18n.locale()),
    })),
  );
  protected readonly years = computed<SelectOption[]>(() =>
    Array.from({ length: YEAR_SPAN * 2 + 1 }, (_, index) => {
      const year = this.year() - YEAR_SPAN + index;
      return { value: String(year), label: String(year) };
    }),
  );
}
