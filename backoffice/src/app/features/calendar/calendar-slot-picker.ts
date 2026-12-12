import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Availability } from './calendar.types';

/**
 * The free start times of a day as buttons to choose from (a radio group): the time is selected
 * here and confirmed by the dialog that holds the picker. When the day has none it says why
 * (`reason` of the availability); when the step is not set it links to the appointments tab of
 * the settings of the point of sale. The picker only shows what it is given: the query is the
 * dialog's.
 */
@Component({
  selector: 'fc-calendar-slot-picker',
  imports: [Button, RouterLink, TPipe],
  templateUrl: './calendar-slot-picker.html',
  styleUrl: './calendar-slot-picker.css',
})
export class CalendarSlotPicker {
  /** Group of the point of sale (for the link to its settings). */
  readonly groupId = input.required<string>();
  /** The point of sale. */
  readonly placeId = input.required<string>();
  /** What the server answered, `null` while there is no answer. */
  readonly availability = input<Availability | null>(null);
  /** The query is on its way. */
  readonly loading = input(false);
  /** Message of a failed query, `null` when it did not fail. */
  readonly failure = input<string | null>(null);
  /** Whether a query could be made (a day and a service were chosen). */
  readonly ready = input(false);
  /** The time chosen, `''` for none. */
  readonly selected = input('');
  /** The user chose a time. */
  readonly choose = output<string>();
  /** The user asks to read the times again. */
  readonly retry = output<void>();

  protected readonly slots = computed(() => this.availability()?.slots ?? []);
  protected readonly reason = computed(() => this.availability()?.reason ?? 'full');
  protected readonly settingsRoute = computed(() => [
    '/groups',
    this.groupId(),
    'places',
    this.placeId(),
    'settings',
    'appointments',
  ]);
}
