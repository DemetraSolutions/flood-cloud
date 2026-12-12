import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { apiErrorOf } from '../profile/sessions';
import { CalendarApi } from './calendar-api';
import { readableColors } from './calendar-colors';
import { calendarFailure, customerName, dateTimeIn, timeRange } from './calendar-format';
import { CalendarEvent, CalendarOptions, VersionedEvent } from './calendar.types';

/**
 * The card of an appointment or of a generic event (a dialog): title, start and end in the zone
 * of the point of sale, customer with phone and e-mail, description with its line breaks,
 * "stackable" and "paid", the services with their time and operator, and the colors. With
 * `calendar:write` it offers modify, move (appointments) and delete after a confirmation; an
 * appointment can always be printed. It reads the item to get a fresh version for the changes.
 * Everything the users typed is shown as text, never as HTML.
 */
@Component({
  selector: 'fc-event-details',
  imports: [Button, ConfirmDialog, Dialog, FormError, LinkButton, RouterLink, TPipe],
  templateUrl: './event-details.html',
  styleUrl: './event-details.css',
})
export class EventDetails {
  private readonly api = inject(CalendarApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly eventId = input.required<string>();
  readonly options = input.required<CalendarOptions>();
  /** Whether the user can modify the calendar (`calendar:write`). */
  readonly canWrite = input(false);
  /** The user wants to modify the item (with the version just read). */
  readonly edit = output<VersionedEvent>();
  /** The user wants to move the appointment. */
  readonly move = output<string>();
  /** The item was deleted. */
  readonly deleted = output<void>();
  /** The dialog closed. */
  readonly closed = output<void>();

  protected readonly open = signal(true);
  protected readonly read = httpResource<ApiData<CalendarEvent>>(
    () => `${this.api.baseUrl(this.groupId())}/events/${encodeURIComponent(this.eventId())}`,
  );
  protected readonly event = computed(() => (this.read.hasValue() ? this.read.value().data : null));
  protected readonly loadFailure = computed(() =>
    this.read.error() === undefined ? null : calendarFailure(this.i18n, this.read.error()),
  );
  private readonly zone = computed(() => this.options().timeZone);
  protected readonly isAppointment = computed(() => this.event()?.kind === 'appointment');

  protected readonly view = computed(() => {
    const event = this.event();
    if (event === null) {
      return null;
    }
    const locale = this.i18n.locale();
    const zone = this.zone();
    return {
      start: dateTimeIn(Date.parse(event.start), zone, locale),
      end: dateTimeIn(Date.parse(event.end), zone, locale),
      customer: customerName(event.customer),
      colors: readableColors(event.backgroundColor, event.textColor),
      services: event.services.map((service) => ({
        name: service.name,
        time: timeRange(Date.parse(service.start), Date.parse(service.end), zone, locale),
        staff: service.staff?.name ?? null,
      })),
    };
  });
  protected readonly printRoute = computed(() => [
    '/groups',
    this.groupId(),
    'calendar',
    'print',
    this.eventId(),
  ]);

  protected readonly deleteOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected startEdit(): void {
    this.edit.emit({ item: this.event()!, etag: this.read.headers()?.get('ETag') ?? null });
  }

  protected async remove(): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.api.remove(this.groupId(), this.eventId(), this.read.headers()?.get('ETag') ?? null);
      this.deleteOpen.set(false);
      this.deleted.emit();
    } catch (error) {
      this.deleteOpen.set(false);
      // 412: the version read is old; 409: the item changed while it was being deleted.
      const status = apiErrorOf(error)?.status;
      if (status === 412 || status === 409) {
        this.failure.set(this.i18n.t('CALENDAR.DETAILS.STALE'));
        this.read.reload();
      } else {
        this.failure.set(calendarFailure(this.i18n, error));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
