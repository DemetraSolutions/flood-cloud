import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { API, backend, provideApiTesting, settle } from '../../../testing/api';
import { CalendarApi } from './calendar-api';
import { Availability, CalendarEvent } from './calendar.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BASE = `${API}/v1/groups/${GROUP}/calendar`;

afterEach(() => backend().verify());

function api(): CalendarApi {
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  return TestBed.inject(CalendarApi);
}

function item(id = 'e1'): CalendarEvent {
  return {
    id,
    kind: 'event',
    placeId: 'pl1',
    title: 'Meeting',
    description: '',
    start: '2027-03-15T08:30:00.000Z',
    end: '2027-03-15T09:30:00.000Z',
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
    stackable: false,
    paid: false,
    customer: null,
    services: [],
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('CalendarApi', () => {
  it('builds the path of the calendar of a group, encoding the id', () => {
    const calendar = api();
    expect(calendar.baseUrl(GROUP)).toBe(`/v1/groups/${GROUP}/calendar`);
    expect(calendar.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/calendar');
  });

  it('asks the free start times of a day and unwraps the data', async () => {
    const body = { placeId: 'pl1', date: '2027-03-15', services: [{ productId: 'p1' }] };
    const answer: Availability = { slots: ['09:00', '09:15'], stepMinutes: 15, totalMinutes: 30 };
    const result = firstValueFrom(api().availability(GROUP, body));
    await settle();
    const request = backend().expectOne(`${BASE}/availability`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(body);
    request.flush({ data: answer });
    expect(await result).toEqual(answer);
  });

  it('cancels the availability request when the caller unsubscribes', async () => {
    const subscription = api()
      .availability(GROUP, { placeId: 'pl1', date: '2027-03-15', services: [] })
      .subscribe();
    await settle();
    const request = backend().expectOne(`${BASE}/availability`);
    subscription.unsubscribe();
    expect(request.cancelled).toBe(true);
  });

  it('books an appointment with an Idempotency-Key and reads the ETag', async () => {
    const body = { placeId: 'pl1', date: '2027-03-15', time: '09:00', services: [{ productId: 'p1' }] };
    const result = api().createAppointment(GROUP, body, 'key-1');
    await settle();
    const request = backend().expectOne(`${BASE}/appointments`);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(request.request.headers.has('If-Match')).toBe(false);
    expect(request.request.body).toEqual(body);
    request.flush({ data: item() }, { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } });
    expect(await result).toEqual({ item: item(), etag: '"v1"' });
  });

  it('gives a null version when the response has no ETag', async () => {
    const result = api().createAppointment(
      GROUP,
      { placeId: 'pl1', date: '2027-03-15', time: '09:00', services: [] },
      'key-2',
    );
    await settle();
    backend().expectOne(`${BASE}/appointments`).flush({ data: item() }, { status: 201, statusText: 'Created' });
    expect((await result).etag).toBeNull();
  });

  it('modifies an appointment with If-Match and encodes the id', async () => {
    const result = api().patchAppointment(GROUP, 'e/1', { time: '10:00' }, '"v1"');
    await settle();
    const request = backend().expectOne(`${BASE}/appointments/e%2F1`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    expect(request.request.headers.has('Idempotency-Key')).toBe(false);
    expect(request.request.body).toEqual({ time: '10:00' });
    request.flush({ data: item('e/1') }, { headers: { ETag: '"v2"' } });
    expect(await result).toEqual({ item: item('e/1'), etag: '"v2"' });
  });

  it('modifies an appointment without If-Match when no version is known', async () => {
    const result = api().patchAppointment(GROUP, 'e1', { paid: true }, null);
    await settle();
    const request = backend().expectOne(`${BASE}/appointments/e1`);
    expect(request.request.headers.has('If-Match')).toBe(false);
    request.flush({ data: item() });
    await result;
  });

  it('creates a generic event with an Idempotency-Key', async () => {
    const body = { placeId: 'pl1', title: 'Meeting', start: '2027-03-15T08:30:00.000Z', end: '2027-03-15T09:30:00.000Z' };
    const result = api().createEvent(GROUP, body, 'key-3');
    await settle();
    const request = backend().expectOne(`${BASE}/events`);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe('key-3');
    expect(request.request.body).toEqual(body);
    request.flush({ data: item() }, { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } });
    expect(await result).toEqual({ item: item(), etag: '"v1"' });
  });

  it('modifies a generic event with If-Match', async () => {
    const result = api().patchEvent(GROUP, 'e1', { title: 'New' }, '"v1"');
    await settle();
    const request = backend().expectOne(`${BASE}/events/e1`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    expect(request.request.body).toEqual({ title: 'New' });
    request.flush({ data: item() }, { headers: { ETag: '"v2"' } });
    expect((await result).etag).toBe('"v2"');
  });

  it('modifies a generic event without If-Match when no version is known', async () => {
    const result = api().patchEvent(GROUP, 'e1', { title: 'New' }, null);
    await settle();
    const request = backend().expectOne(`${BASE}/events/e1`);
    expect(request.request.headers.has('If-Match')).toBe(false);
    request.flush({ data: item() });
    await result;
  });

  it('deletes an item with the version in If-Match', async () => {
    const result = api().remove(GROUP, 'e/1', '"v4"');
    await settle();
    const request = backend().expectOne(`${BASE}/events/e%2F1`);
    expect(request.request.method).toBe('DELETE');
    expect(request.request.headers.get('If-Match')).toBe('"v4"');
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(await result).toBeUndefined();
  });

  it('deletes without If-Match when no version was read', async () => {
    const result = api().remove(GROUP, 'e1', null);
    await settle();
    const request = backend().expectOne(`${BASE}/events/e1`);
    expect(request.request.headers.has('If-Match')).toBe(false);
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(await result).toBeUndefined();
  });

  it('fails with the API error of a precondition that no longer holds', async () => {
    const result = api().patchEvent(GROUP, 'e1', { title: 'New' }, '"old"');
    await settle();
    backend()
      .expectOne(`${BASE}/events/e1`)
      .flush(
        { error: { code: 'PRECONDITION_FAILED', message: 'changed' } },
        { status: 412, statusText: 'Precondition Failed' },
      );
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({ status: 412, code: 'PRECONDITION_FAILED' });
  });
});
