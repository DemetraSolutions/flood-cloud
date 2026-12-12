import { HttpClient, HttpHeaders, HttpResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom, map, Observable } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import {
  Availability,
  AvailabilityRequest,
  CalendarEvent,
  CreateAppointmentBody,
  CreateEventBody,
  PatchAppointmentBody,
  PatchEventBody,
  VersionedEvent,
} from './calendar.types';

/**
 * Calls of the calendar of a group (`/v1/groups/{groupId}/calendar`, `doc/API.md`). The reads of
 * events and options are done with `httpResource` by the components; here are the availability
 * query (a read that needs a body, an `Observable` so that a newer query cancels the older) and
 * the writes. Creations present an `Idempotency-Key`, modifications the version in `If-Match`.
 */
@Service()
export class CalendarApi {
  private readonly http = inject(HttpClient);

  /**
   * Base path of the calendar of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/calendar`;
  }

  /**
   * The free start times of a day. Unsubscribing cancels the request.
   *
   * @param groupId The group.
   * @param body The day, the services and what the booking is for.
   */
  availability(groupId: string, body: AvailabilityRequest): Observable<Availability> {
    return this.http
      .post<ApiData<Availability>>(`${this.baseUrl(groupId)}/availability`, body)
      .pipe(map((response) => response.data));
  }

  /**
   * Books an appointment (`201`).
   *
   * @param groupId The group.
   * @param body The appointment.
   * @param key `Idempotency-Key` of this attempt.
   * @throws ApiError `403` (module off), `409` (`time` taken), `422`.
   */
  createAppointment(groupId: string, body: CreateAppointmentBody, key: string): Promise<VersionedEvent> {
    return this.send(
      this.http.post<ApiData<CalendarEvent>>(`${this.baseUrl(groupId)}/appointments`, body, {
        headers: new HttpHeaders({ 'Idempotency-Key': key }),
        observe: 'response',
      }),
    );
  }

  /**
   * Changes or moves an appointment.
   *
   * @param groupId The group.
   * @param eventId The appointment.
   * @param body What changes.
   * @param etag The version read, for `If-Match`.
   * @throws ApiError `409` (`time` taken), `412` (changed by someone else), `422`.
   */
  patchAppointment(
    groupId: string,
    eventId: string,
    body: PatchAppointmentBody,
    etag: string | null,
  ): Promise<VersionedEvent> {
    return this.send(
      this.http.patch<ApiData<CalendarEvent>>(
        `${this.baseUrl(groupId)}/appointments/${encodeURIComponent(eventId)}`,
        body,
        { headers: ifMatch(etag), observe: 'response' },
      ),
    );
  }

  /**
   * Creates a generic event (`201`).
   *
   * @param groupId The group.
   * @param body The event.
   * @param key `Idempotency-Key` of this attempt.
   */
  createEvent(groupId: string, body: CreateEventBody, key: string): Promise<VersionedEvent> {
    return this.send(
      this.http.post<ApiData<CalendarEvent>>(`${this.baseUrl(groupId)}/events`, body, {
        headers: new HttpHeaders({ 'Idempotency-Key': key }),
        observe: 'response',
      }),
    );
  }

  /**
   * Changes a generic event.
   *
   * @param groupId The group.
   * @param eventId The event.
   * @param body What changes.
   * @param etag The version read, for `If-Match`.
   */
  patchEvent(
    groupId: string,
    eventId: string,
    body: PatchEventBody,
    etag: string | null,
  ): Promise<VersionedEvent> {
    return this.send(
      this.http.patch<ApiData<CalendarEvent>>(
        `${this.baseUrl(groupId)}/events/${encodeURIComponent(eventId)}`,
        body,
        { headers: ifMatch(etag), observe: 'response' },
      ),
    );
  }

  /**
   * Deletes an event or an appointment (`204`).
   *
   * @param groupId The group.
   * @param eventId The item.
   * @param etag The version read, for `If-Match`.
   * @throws ApiError `412` (changed by someone else).
   */
  async remove(groupId: string, eventId: string, etag: string | null): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`${this.baseUrl(groupId)}/events/${encodeURIComponent(eventId)}`, {
        headers: ifMatch(etag),
      }),
    );
  }

  private async send(request: Observable<HttpResponse<ApiData<CalendarEvent>>>): Promise<VersionedEvent> {
    const response = await firstValueFrom(request);
    return { item: (response.body as ApiData<CalendarEvent>).data, etag: response.headers.get('ETag') };
  }
}

function ifMatch(etag: string | null): HttpHeaders {
  return etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag });
}
