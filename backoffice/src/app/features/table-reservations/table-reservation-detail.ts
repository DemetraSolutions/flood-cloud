import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { BadgeTone, StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { contactRoute } from '../contacts/contact.types';
import { apiErrorOf } from '../profile/sessions';
import { DASH, formatCount, formatDateTime } from '../table-states/table-state-format';
import {
  formatDuration,
  providerLabel,
  readErrorMessage,
  statusLabel,
} from './table-reservation-format';
import { canceledByKey, statusTone, TableReservationDetail } from './table-reservation.types';
import { TableReservationsApi } from './table-reservations-api';

/** A table of the reservation as the page shows it. */
interface TableView {
  readonly key: string;
  readonly name: string;
  readonly room: string | null;
}

/** Everything the page shows of a reservation, already formatted. */
interface ReservationView {
  readonly reservation: TableReservationDetail;
  readonly title: string;
  readonly status: string;
  readonly tone: BadgeTone;
  readonly date: string;
  readonly zoneNote: string;
  readonly duration: string;
  readonly seats: string;
  readonly provider: string;
  readonly tables: readonly TableView[];
  readonly received: string;
  readonly origin: string | null;
  readonly delivered: string | null;
  readonly canceledBy: string | null;
  readonly created: string;
  readonly updated: string;
}

/**
 * One table reservation (`/groups/:groupId/table-reservations/:reservationId`), read only: date
 * and time, duration, seats, state, source, place, tables with their room, the customer (with a
 * link to the contact when the reservation is bound to one and the user can read contacts),
 * notes, preferences, reference, whether the point of sale received it, and when it was created
 * and updated. A `404` is "not found": the reservation does not exist, belongs to another group or
 * is out of the perimeter of the user, and the server does not say which. Everything the booking
 * services sent is hostile text and is only ever interpolated. The time is shown in the time zone
 * of the place when the API gives it, otherwise in the one of the browser, and the page says which.
 */
@Component({
  selector: 'fc-table-reservation-detail',
  imports: [Button, ErrorState, LinkButton, PageHeader, RouterLink, StatusBadge, TPipe],
  templateUrl: './table-reservation-detail.html',
  styleUrl: './table-reservation-detail.css',
})
export class TableReservationDetailPage {
  private readonly api = inject(TableReservationsApi);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly reservationId = input.required<string>();

  protected readonly read = httpResource<ApiData<TableReservationDetail>>(
    () => `${this.api.baseUrl(this.groupId())}/${encodeURIComponent(this.reservationId())}`,
  );

  protected readonly detail = computed(() =>
    this.read.hasValue() ? this.read.value().data : null,
  );
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'table-reservations']);
  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  protected readonly notFound = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => readErrorMessage(this.i18n, this.loadError()));
  protected readonly dash = DASH;

  /** The page of the contact, only for who may read contacts and a reservation bound to one. */
  protected readonly contactLink = computed(() => {
    const customerId = this.detail()?.customerId ?? null;
    return customerId !== null && this.session.can('contacts:read')
      ? contactRoute(this.groupId(), customerId)
      : null;
  });

  /** Everything the page shows of the reservation, `null` until it is read. */
  protected readonly view = computed<ReservationView | null>(() => {
    const reservation = this.detail();
    if (reservation === null) {
      return null;
    }
    const zone = reservation.placeTimeZone ?? null;
    const date = formatDateTime(this.i18n, reservation.date, zone);
    return {
      reservation,
      title: reservation.customerName ?? this.i18n.t('TABLE_RESERVATIONS.DETAIL.TITLE'),
      status: statusLabel(this.i18n, reservation.status),
      tone: statusTone(reservation.status),
      date: date.text,
      zoneNote:
        date.zone === null
          ? this.i18n.t('TABLE_RESERVATIONS.DETAIL.ZONE_BROWSER')
          : this.i18n.t('TABLE_RESERVATIONS.DETAIL.ZONE_PLACE', { zone: date.zone }),
      duration: formatDuration(this.i18n, reservation.durationMinutes),
      seats: formatCount(this.i18n, reservation.seats),
      provider: providerLabel(this.i18n, reservation.provider),
      tables: reservation.tables.map((table, index) => ({
        key: `${index}-${table.id}`,
        name: table.name ?? this.i18n.t('TABLE_RESERVATIONS.DETAIL.TABLE_NO_NAME'),
        room: table.roomName,
      })),
      received: this.i18n.t(
        reservation.received ? 'TABLE_RESERVATIONS.DETAIL.YES' : 'TABLE_RESERVATIONS.DETAIL.NO',
      ),
      origin:
        reservation.origin === null
          ? null
          : this.i18n.t(`TABLE_RESERVATIONS.ORIGIN.${reservation.origin}`),
      delivered:
        reservation.delivered === null
          ? null
          : this.i18n.t(
              reservation.delivered
                ? 'TABLE_RESERVATIONS.DELIVERED.YES'
                : 'TABLE_RESERVATIONS.DELIVERED.NO',
            ),
      canceledBy:
        reservation.canceledBy === null ? null : this.i18n.t(canceledByKey(reservation.canceledBy)),
      created: formatDateTime(this.i18n, reservation.createdAt, null).text,
      updated: formatDateTime(this.i18n, reservation.updatedAt, null).text,
    };
  });

  /** Reads the reservation again (the page never does it by itself). */
  protected reload(): void {
    this.read.reload();
  }
}
