import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { switchMap, timer } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { TextField } from '../../shared/ui/text-field/text-field';
import { apiErrorOf } from '../profile/sessions';
import { CalendarApi } from './calendar-api';
import { calendarFailure, customerName, dateTimeIn, longDate } from './calendar-format';
import { AVAILABILITY_DEBOUNCE_MS } from './appointment-form';
import { CalendarSlotPicker } from './calendar-slot-picker';
import { DateString, dateOf, isBeyondHorizon, isDateString } from './calendar-time';
import {
  Availability,
  AvailabilityRequest,
  CalendarEvent,
  CalendarOptions,
  PatchAppointmentBody,
  ServiceSelection,
  VersionedEvent,
} from './calendar.types';

/** Where an appointment is moved to: the day and, when it came from a drag, the time and the operator. */
export interface MoveTarget {
  readonly date: DateString;
  /** The time dropped on, `HH:mm`; it is chosen only if it is one of the free times. */
  readonly time?: string;
  /** The operator of the column the appointment was dropped on (only for an appointment with one service). */
  readonly staffId?: string;
}

/**
 * The quick move of an appointment (a dialog): only the new day and time, chosen among the free
 * ones (the appointment itself never takes up the time it leaves). The same dialog confirms a
 * drag: the new day, time and, in the staff view, operator come already filled in and are applied
 * only if the time is free. The appointment is read first to get its version for `If-Match`.
 * `409 taken` says the time is gone; `412` that someone else modified the appointment.
 */
@Component({
  selector: 'fc-appointment-move',
  imports: [Button, CalendarSlotPicker, Dialog, FormError, TextField, TPipe],
  templateUrl: './appointment-move.html',
  styleUrl: './appointment-move.css',
})
export class AppointmentMove {
  private readonly api = inject(CalendarApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  /** Today in the zone of the point of sale: the horizon of 24 months starts from it. */
  readonly today = input.required<DateString>();
  readonly eventId = input.required<string>();
  readonly options = input.required<CalendarOptions>();
  /** Where the appointment goes; without it the day stays the one of the appointment. */
  readonly target = input<MoveTarget | null>(null);
  /** The appointment was moved. */
  readonly moved = output<VersionedEvent>();
  /** The dialog closed. */
  readonly closed = output<void>();

  protected readonly open = signal(true);
  protected readonly read = httpResource<ApiData<CalendarEvent>>(
    () => `${this.api.baseUrl(this.groupId())}/events/${encodeURIComponent(this.eventId())}`,
  );
  protected readonly event = computed(() => (this.read.hasValue() ? this.read.value().data : null));
  private readonly etag = computed(() =>
    this.event() === null ? null : (this.read.headers()?.get('ETag') ?? null),
  );
  protected readonly loadFailure = computed(() =>
    this.read.error() === undefined ? null : calendarFailure(this.i18n, this.read.error()),
  );
  protected readonly zone = computed(() => this.options().timeZone);

  /** The day chosen: the one of the target, or the one of the appointment. */
  protected readonly date = linkedSignal<DateString>(() => {
    const event = this.event();
    return this.target()?.date ?? (event === null ? '' : dateOf(Date.parse(event.start), this.zone()));
  });
  private readonly picked = linkedSignal(() => this.target()?.time ?? '');

  /** The services as the move sends them (the operator of the target for a single service). */
  private readonly services = computed<ServiceSelection[]>(() => {
    const event = this.event();
    const staffId = this.target()?.staffId;
    const choice = this.options().appointment.staffChoice;
    if (event === null) {
      return [];
    }
    return event.services.map((service) => {
      const id = event.services.length === 1 && staffId !== undefined ? staffId : service.staff?.id;
      return choice && id !== undefined
        ? { productId: service.productId, staffId: id }
        : { productId: service.productId };
    });
  });
  private readonly staffChanged = computed(() => this.target()?.staffId !== undefined);

  protected readonly query = computed<AvailabilityRequest | null>(() => {
    const event = this.event();
    const date = this.date();
    if (
      event === null ||
      !isDateString(date) ||
      event.services.length === 0 ||
      isBeyondHorizon(date, this.today())
    ) {
      return null;
    }
    return {
      placeId: event.placeId,
      date,
      services: this.services(),
      ...(event.customer === null ? {} : { customerId: event.customer.id }),
      stackable: event.stackable,
      excludeEventId: event.id,
    };
  });
  protected readonly slotsRead = rxResource<Availability, AvailabilityRequest | undefined>({
    params: () => this.query() ?? undefined,
    stream: ({ params }) =>
      timer(AVAILABILITY_DEBOUNCE_MS).pipe(switchMap(() => this.api.availability(this.groupId(), params))),
  });
  protected readonly availability = computed(() =>
    this.slotsRead.hasValue() ? this.slotsRead.value() : null,
  );
  protected readonly slotsFailure = computed(() =>
    this.slotsRead.error() === undefined ? null : calendarFailure(this.i18n, this.slotsRead.error()),
  );
  /** The time chosen, only while it is one of the free ones. */
  protected readonly time = computed(() => {
    const slots = this.availability()?.slots ?? [];
    return slots.includes(this.picked()) ? this.picked() : '';
  });
  /** A time that came from a drag but is not free. */
  protected readonly targetTaken = computed(() => {
    const wanted = this.target()?.time;
    const availability = this.availability();
    return wanted !== undefined && availability !== null && !availability.slots.includes(wanted);
  });

  protected readonly title = computed(() => this.event()?.title ?? '');
  protected readonly customer = computed(() => customerName(this.event()?.customer ?? null));
  protected readonly currentText = computed(() => {
    const event = this.event();
    return event === null ? '' : dateTimeIn(Date.parse(event.start), this.zone(), this.i18n.locale());
  });
  protected readonly newText = computed(() =>
    this.time() === '' || !isDateString(this.date())
      ? ''
      : `${longDate(this.date(), this.i18n.locale())}, ${this.time()}`,
  );
  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly staleVersion = signal(false);

  /** The server refused the day (`422` on `date`). */
  private readonly refusedDate = signal<string | null>(null);
  /** Why the day cannot be chosen: beyond 24 months, or refused by the server. */
  protected readonly dateError = computed(() =>
    isBeyondHorizon(this.date(), this.today())
      ? this.i18n.t(issueMessageKey('tooFar'))
      : this.refusedDate(),
  );

  protected setDate(date: string): void {
    this.refusedDate.set(null);
    this.date.set(date);
    this.picked.set('');
  }

  protected pick(time: string): void {
    this.picked.set(time);
  }

  protected async confirm(): Promise<void> {
    const event = this.event();
    if (event === null || this.time() === '' || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    this.staleVersion.set(false);
    this.refusedDate.set(null);
    const body: PatchAppointmentBody = {
      date: this.date(),
      time: this.time(),
      ...(this.staffChanged() ? { services: this.services() } : {}),
    };
    try {
      const result = await this.api.patchAppointment(this.groupId(), event.id, body, this.etag());
      this.moved.emit(result);
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected reload(): void {
    this.staleVersion.set(false);
    this.failure.set(null);
    this.read.reload();
    this.slotsRead.reload();
  }

  private fail(error: unknown): void {
    const api = apiErrorOf(error);
    if (api?.code === 'CONFLICT' && api.details.some((d) => d.field === 'time' && d.issue === 'taken')) {
      this.failure.set(this.i18n.t('CALENDAR.MOVE.TAKEN'));
      this.picked.set('');
      this.slotsRead.reload();
    } else if (api?.code === 'VALIDATION_ERROR' && api.details.some((d) => d.field === 'date')) {
      this.refusedDate.set(this.i18n.t(issueMessageKey('incorrect')));
    } else if (api?.status === 412 || api?.code === 'CONFLICT') {
      this.staleVersion.set(true);
      this.failure.set(this.i18n.t('CALENDAR.MOVE.STALE'));
    } else {
      this.failure.set(calendarFailure(this.i18n, error));
    }
  }
}
