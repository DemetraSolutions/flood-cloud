import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { CalendarApi } from './calendar-api';
import { calendarFailure, customerName, dateTimeIn } from './calendar-format';
import { dateOf } from './calendar-time';
import { CalendarEvent, CalendarOptions } from './calendar.types';
import { apiErrorOf } from '../profile/sessions';

/**
 * The print sheet of an appointment (`/groups/:groupId/calendar/print/:eventId`): title, start,
 * customer with phone and e-mail, "PAGATO" when paid, description and the services with their
 * operator, in the time zone of the point of sale. The "Stampa" button opens the print dialog of
 * the browser; the controls and the menu of the backoffice stay out of the paper. The data is
 * shown as text only.
 */
@Component({
  selector: 'fc-calendar-print',
  imports: [Button, ErrorState, LinkButton, RouterLink, TPipe],
  templateUrl: './calendar-print.html',
  styleUrl: './calendar-print.css',
})
export class CalendarPrint {
  private readonly api = inject(CalendarApi);
  private readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly eventId = input.required<string>();

  protected readonly eventRead = httpResource<ApiData<CalendarEvent>>(
    () => `${this.api.baseUrl(this.groupId())}/events/${encodeURIComponent(this.eventId())}`,
  );
  protected readonly event = computed(() => (this.eventRead.hasValue() ? this.eventRead.value().data : null));
  private readonly optionsRead = httpResource<ApiData<CalendarOptions>>(() => {
    const event = this.event();
    return event === null
      ? undefined
      : { url: `${this.api.baseUrl(this.groupId())}/options`, params: { placeId: event.placeId } };
  });
  private readonly zone = computed(() =>
    this.optionsRead.hasValue() ? this.optionsRead.value().data.timeZone : null,
  );
  protected readonly failure = computed(() => apiErrorOf(this.eventRead.error() ?? this.optionsRead.error()));
  protected readonly message = computed(() =>
    calendarFailure(this.i18n, this.eventRead.error() ?? this.optionsRead.error()),
  );

  /** What the sheet prints; ready once the event and the time zone of its point of sale are read. */
  protected readonly sheet = computed(() => {
    const event = this.event();
    const zone = this.zone();
    if (event === null || zone === null) {
      return null;
    }
    const locale = this.i18n.locale();
    return {
      event,
      start: dateTimeIn(Date.parse(event.start), zone, locale),
      customer: customerName(event.customer),
      services: event.services.map((service) => ({
        name: service.name,
        staff: service.staff?.name ?? null,
      })),
      calendarQuery: {
        placeId: event.placeId,
        view: 'day',
        date: dateOf(Date.parse(event.start), zone),
      },
    };
  });
  protected readonly backRoute = computed(() => ['/groups', this.groupId(), 'calendar']);

  protected reload(): void {
    this.eventRead.reload();
    this.optionsRead.reload();
  }

  protected print(): void {
    window.print();
  }
}
