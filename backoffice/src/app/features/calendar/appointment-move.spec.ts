import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { errorOf, findControl } from '../../../testing/forms';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppointmentMove, MoveTarget } from './appointment-move';
import { CalendarApi } from './calendar-api';
import { Availability, CalendarEvent, CalendarOptions, VersionedEvent } from './calendar.types';

const GROUP = 'g1';
const ID = 'e1';
const EVENT_URL = `${API}/v1/groups/${GROUP}/calendar/events/${ID}`;
const PATCH_URL = `${API}/v1/groups/${GROUP}/calendar/appointments/${ID}`;
const SLOTS_URL = `${API}/v1/groups/${GROUP}/calendar/availability`;
const DATE = 'CALENDAR.MOVE.DATE';

function options(staffChoice = false): CalendarOptions {
  return {
    placeId: 'p1',
    timeZone: 'Europe/Rome',
    appointment: {
      stepMinutes: 30,
      type: 'standard',
      maxContemporary: null,
      maxDaily: null,
      staffChoice,
      staffChoiceRequired: false,
    },
    services: [],
  };
}

function service(productId: string, staffId: string | null) {
  return {
    productId,
    name: productId,
    start: '2027-01-15T08:00:00.000Z',
    end: '2027-01-15T08:30:00.000Z',
    durationMinutes: 30,
    staff: staffId === null ? null : { id: staffId, name: `Staff ${staffId}` },
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
  };
}

function anAppointment(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: ID,
    kind: 'appointment',
    placeId: 'p1',
    title: 'Taglio <b>Rossi</b>',
    description: '',
    // 09:00 - 09:30 in Rome (CET, UTC+1) on 2027-01-15
    start: '2027-01-15T08:00:00.000Z',
    end: '2027-01-15T08:30:00.000Z',
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
    stackable: false,
    paid: false,
    customer: { id: 'c1', name: 'Mario', surname: 'Rossi', telephone: '', email: '' },
    services: [service('s1', 'u1')],
    createdAt: '2027-01-01T10:00:00.000Z',
    updatedAt: '2027-01-02T10:00:00.000Z',
    ...overrides,
  };
}

function free(...slots: string[]): Availability {
  return { slots, stepMinutes: 30, totalMinutes: 30, ...(slots.length === 0 ? { reason: 'full' as const } : {}) };
}

interface Setup {
  staffChoice?: boolean;
  target?: MoveTarget | null;
}

async function render(setup: Setup = {}) {
  emulateNativeDialog();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions: ['calendar:write'] });
  const fixture = TestBed.createComponent(AppointmentMove);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('eventId', ID);
  fixture.componentRef.setInput('today', '2026-12-11');
  fixture.componentRef.setInput('options', options(setup.staffChoice ?? false));
  fixture.componentRef.setInput('target', setup.target ?? null);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const moved: VersionedEvent[] = [];
  let closed = 0;
  fixture.componentInstance.moved.subscribe((v) => moved.push(v));
  fixture.componentInstance.closed.subscribe(() => closed++);
  const view = async () => {
    // `whenStable` would wait for the pending requests, so the view is refreshed by hand.
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text) ?? null;
  const flushEvent = async (event: CalendarEvent = anAppointment(), headers: Record<string, string> = { ETag: '"v1"' }) => {
    backend().expectOne((r) => r.url === EVENT_URL).flush({ data: event }, { headers });
    await view();
  };
  /** Lets the pause of the query pass and answers it. */
  const slots = async (answer: Availability = free('09:00', '09:30', '10:00')) => {
    await view();
    vi.advanceTimersByTime(300);
    const request = backend().expectOne(SLOTS_URL);
    request.flush({ data: answer });
    await view();
    return request.request;
  };
  const radio = (time: string) =>
    [...root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent?.trim() === time)!;
  /** Types into the date field (`whenStable` would wait for the pending queries). */
  const typeDate = async (value: string) => {
    const input = findControl(fixture, DATE);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const failure = () => root.querySelector('fc-form-error')?.textContent?.trim() ?? null;
  const internals = fixture.componentInstance as unknown as { confirm(): Promise<void> };
  const dateError = () => errorOf(fixture, DATE);
  return { fixture, root, typeDate, dateError, moved, closed: () => closed, view, button, flushEvent, slots, radio, failure, internals };
}

afterEach(() => {
  backend().verify();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('AppointmentMove', () => {
  describe('reading the appointment', () => {
    it('reads it first, with a loading message and the confirm button disabled', async () => {
      const { root, button } = await render();
      const request = backend().expectOne((r) => r.url === EVENT_URL);
      expect(request.request.method).toBe('GET');
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('CALENDAR.MOVE.TITLE');
      expect(root.querySelector('[role="status"]')?.textContent).toContain('COMMON.LOADING');
      expect(button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(true);
    });

    it('shows the title and the customer as text and the current day and time', async () => {
      const { root, flushEvent } = await render();
      await flushEvent();
      const summary = root.querySelector('.summary')!;
      expect(summary.querySelector('strong')?.textContent).toBe('Taglio <b>Rossi</b>');
      expect(summary.querySelector('b')).toBeNull();
      expect(summary.textContent).toContain('Rossi Mario');
      expect(summary.textContent).toContain('CALENDAR.MOVE.CURRENT {"when":"15/01/2027, 09:00"}');
    });

    it('shows no customer line for an appointment without customer', async () => {
      const { root, flushEvent } = await render();
      await flushEvent(anAppointment({ customer: null }));
      expect(root.querySelectorAll('.summary span').length).toBe(1);
    });

    it('shows the failure of the read and reads again on retry', async () => {
      const { root, view, button, flushEvent } = await render();
      backend()
        .expectOne((r) => r.url === EVENT_URL)
        .flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'Not Found' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.NOT_FOUND');
      button('COMMON.RETRY')!.click();
      await view();
      await flushEvent();
      expect(root.querySelector('fc-form-error')).toBeNull();
      expect(root.querySelector('.summary')).not.toBeNull();
    });

    it('says there is nothing to move when the appointment has no service', async () => {
      const { root, flushEvent, button } = await render();
      await flushEvent(anAppointment({ services: [] }));
      expect(root.textContent).toContain('CALENDAR.MOVE.NO_SERVICES');
      expect(root.querySelector('input')).toBeNull();
      expect(button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(true);
    });
  });

  describe('choosing the new day and time', () => {
    it('asks the free times of the day of the appointment, excluding the appointment itself', async () => {
      const { flushEvent, slots, root } = await render();
      await flushEvent();
      expect(root.textContent).toContain('CALENDAR.SLOTS.LOADING');
      const request = await slots();
      expect(request.method).toBe('POST');
      expect(request.body).toEqual({
        placeId: 'p1',
        date: '2027-01-15',
        services: [{ productId: 's1' }],
        customerId: 'c1',
        stackable: false,
        excludeEventId: 'e1',
      });
      expect([...root.querySelectorAll('[role="radio"]')].map((r) => r.textContent?.trim())).toEqual([
        '09:00',
        '09:30',
        '10:00',
      ]);
    });

    it('does not send the customer when there is none and sends "stackable" as it is', async () => {
      const { flushEvent, slots } = await render();
      await flushEvent(anAppointment({ customer: null, stackable: true }));
      const request = await slots();
      expect(request.body).toEqual({
        placeId: 'p1',
        date: '2027-01-15',
        services: [{ productId: 's1' }],
        stackable: true,
        excludeEventId: 'e1',
      });
    });

    it('shows the new day and time once one is chosen and enables the confirm button', async () => {
      const { flushEvent, slots, radio, view, root, button } = await render();
      await flushEvent();
      await slots();
      expect(root.textContent).not.toContain('CALENDAR.MOVE.NEW');
      radio('09:30').click();
      await view();
      expect(radio('09:30').getAttribute('aria-checked')).toBe('true');
      expect(root.textContent).toContain('CALENDAR.MOVE.NEW {"when":"venerdì 15 gennaio 2027, 09:30"}');
      expect(button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(false);
    });

    it('asks again, once, after a pause when the day changes, and forgets the time chosen', async () => {
      const { typeDate, flushEvent, slots, radio, view } = await render();
      await flushEvent();
      await slots();
      radio('09:30').click();
      await view();
      await typeDate('2027-02-01');
      await typeDate('2027-02-02');
      await view();
      vi.advanceTimersByTime(299);
      backend().expectNone(SLOTS_URL);
      vi.advanceTimersByTime(1);
      const request = backend().expectOne(SLOTS_URL);
      expect(request.request.body.date).toBe('2027-02-02');
      request.flush({ data: free('11:00') });
      await view();
      expect(radio('11:00').getAttribute('aria-checked')).toBe('false');
    });

    it('cancels the query that is still on its way when the day changes', async () => {
      const { typeDate, flushEvent, view } = await render();
      await flushEvent();
      await view();
      vi.advanceTimersByTime(300);
      const first = backend().expectOne(SLOTS_URL);
      await typeDate('2027-02-01');
      await view();
      expect(first.cancelled).toBe(true);
      vi.advanceTimersByTime(300);
      backend().expectOne(SLOTS_URL).flush({ data: free('09:00') });
      await view();
    });

    it('does not ask while the day is not a valid one', async () => {
      const { typeDate, flushEvent, slots, root, view } = await render();
      await flushEvent();
      await slots();
      await typeDate('');
      await view();
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
      expect(root.textContent).toContain('CALENDAR.SLOTS.IDLE');
    });

    it('does not ask for a day more than 24 months from today and says why', async () => {
      const { typeDate, flushEvent, slots, root, view, dateError } = await render();
      await flushEvent();
      await slots();
      expect(dateError()).toBe('');
      await typeDate('2028-12-12');
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
      expect(dateError()).toBe('FORM.ISSUE.TOO_FAR');
      expect(root.textContent).toContain('CALENDAR.SLOTS.IDLE');
      await typeDate('2028-12-11');
      await slots();
      await view();
      expect(dateError()).toBe('');
    });

    it('shows the failure of the query and asks again on retry', async () => {
      const { flushEvent, view, root, button, slots } = await render();
      await flushEvent();
      await view();
      vi.advanceTimersByTime(300);
      backend().expectOne(SLOTS_URL).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      expect(root.querySelector('.picker [role="alert"]')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      button('COMMON.RETRY')!.click();
      await slots(free('09:00'));
      expect(root.querySelector('[role="radio"]')).not.toBeNull();
    });
  });

  describe('a target that comes from a drag', () => {
    it('opens on the day of the target and chooses its time when it is free', async () => {
      const { fixture, flushEvent, slots, root, button } = await render({
        target: { date: '2027-02-01', time: '09:30' },
      });
      await flushEvent();
      expect(findControl(fixture, DATE).value).toBe('2027-02-01');
      const request = await slots();
      expect(request.body.date).toBe('2027-02-01');
      expect(root.textContent).not.toContain('CALENDAR.MOVE.TARGET_TAKEN');
      expect(root.textContent).toContain('CALENDAR.MOVE.NEW {"when":"lunedì 1 febbraio 2027, 09:30"}');
      expect(button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(false);
    });

    it('says the dropped time is not free and chooses nothing', async () => {
      const { flushEvent, slots, root, button } = await render({ target: { date: '2027-02-01', time: '11:00' } });
      await flushEvent();
      await slots();
      expect(root.textContent).toContain('CALENDAR.MOVE.TARGET_TAKEN {"time":"11:00"}');
      expect(button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(true);
    });

    it('does not complain about a time before the free times arrive, nor when only the day was dropped', async () => {
      const { flushEvent, slots, root } = await render({ target: { date: '2027-02-01' } });
      await flushEvent();
      expect(root.textContent).not.toContain('CALENDAR.MOVE.TARGET_TAKEN');
      await slots();
      expect(root.textContent).not.toContain('CALENDAR.MOVE.TARGET_TAKEN');
    });
  });

  describe('the operator', () => {
    it('keeps the operators of the services when the point of sale lets the user choose', async () => {
      const { flushEvent, slots } = await render({ staffChoice: true });
      await flushEvent(anAppointment({ services: [service('s1', 'u1'), service('s2', null)] }));
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's1', staffId: 'u1' }, { productId: 's2' }]);
    });

    it('does not send operators when the point of sale does not let the user choose', async () => {
      const { flushEvent, slots } = await render({ staffChoice: false });
      await flushEvent();
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's1' }]);
    });

    it('moves to the operator of the column it was dropped on (one service)', async () => {
      const { flushEvent, slots, view, moved, root } = await render({
        staffChoice: true,
        target: { date: '2027-02-01', time: '09:00', staffId: 'u2' },
      });
      await flushEvent();
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's1', staffId: 'u2' }]);
      [...root.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent?.trim() === 'CALENDAR.MOVE.CONFIRM')!
        .click();
      await settle();
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.body).toEqual({
        date: '2027-02-01',
        time: '09:00',
        services: [{ productId: 's1', staffId: 'u2' }],
      });
      patch.flush({ data: anAppointment() });
      await view();
      expect(moved.length).toBe(1);
    });

    it('does not apply the operator of the column to an appointment with several services', async () => {
      const { flushEvent, slots } = await render({
        staffChoice: true,
        target: { date: '2027-02-01', staffId: 'u2' },
      });
      await flushEvent(anAppointment({ services: [service('s1', 'u1'), service('s2', null)] }));
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's1', staffId: 'u1' }, { productId: 's2' }]);
    });

    it('sends the services without operator when the dropped operator cannot be used', async () => {
      const { flushEvent, slots, radio, view, button, root } = await render({
        staffChoice: false,
        target: { date: '2027-02-01', staffId: 'u2' },
      });
      await flushEvent();
      await slots();
      radio('09:00').click();
      await view();
      button('CALENDAR.MOVE.CONFIRM')!.click();
      await settle();
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.body.services).toEqual([{ productId: 's1' }]);
      patch.flush({ data: anAppointment() });
      await view();
      expect(root.querySelector('fc-form-error')).toBeNull();
    });

    it('has no services to send before the appointment is read', async () => {
      const { fixture } = await render();
      const internals = fixture.componentInstance as unknown as { services(): unknown[] };
      expect(internals.services()).toEqual([]);
      backend().expectOne((r) => r.url === EVENT_URL);
    });
  });

  describe('before the appointment is read', () => {
    it('has no version, title, customer or current time to show', async () => {
      const { fixture } = await render();
      // The template only reads these once the appointment is there: check the derived values directly.
      const internals = fixture.componentInstance as unknown as Record<string, () => unknown>;
      expect(internals['etag']!()).toBeNull();
      expect(internals['title']!()).toBe('');
      expect(internals['customer']!()).toBe('');
      expect(internals['currentText']!()).toBe('');
      backend().expectOne((r) => r.url === EVENT_URL);
    });
  });

  describe('confirming', () => {
    async function ready(setup: Setup = {}, etag: Record<string, string> = { ETag: '"v3"' }) {
      const page = await render(setup);
      await page.flushEvent(anAppointment(), etag);
      await page.slots();
      page.radio('09:30').click();
      await page.view();
      return page;
    }
    const confirm = async (page: Awaited<ReturnType<typeof ready>>) => {
      page.button('CALENDAR.MOVE.CONFIRM')!.click();
      await settle();
    };

    it('moves the appointment with the version that was read and reports it', async () => {
      const page = await ready();
      await confirm(page);
      expect(page.button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(true);
      expect(page.button('CALENDAR.MOVE.CONFIRM')!.getAttribute('aria-busy')).toBe('true');
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.method).toBe('PATCH');
      expect(patch.request.headers.get('If-Match')).toBe('"v3"');
      expect(patch.request.body).toEqual({ date: '2027-01-15', time: '09:30' });
      patch.flush({ data: anAppointment() }, { headers: { ETag: '"v4"' } });
      await page.view();
      expect(page.moved).toEqual([{ item: anAppointment(), etag: '"v4"' }]);
      expect(page.button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(false);
    });

    it('sends no If-Match when the server gave no version', async () => {
      const page = await ready({}, {});
      await confirm(page);
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.headers.has('If-Match')).toBe(false);
      patch.flush({ data: anAppointment() });
      await page.view();
    });

    it('does nothing when asked to confirm before the appointment is read', async () => {
      const early = await render();
      await early.internals.confirm();
      backend().expectOne((r) => r.url === EVENT_URL);
    });

    it('does nothing when asked to confirm without a time, or while already moving', async () => {
      const page = await render();
      await page.flushEvent();
      await page.slots();
      await page.internals.confirm(); // no time chosen
      backend().expectNone(PATCH_URL);
      page.radio('09:00').click();
      await page.view();
      const first = page.internals.confirm();
      const second = page.internals.confirm(); // busy
      await settle();
      backend().expectOne(PATCH_URL).flush({ data: anAppointment() });
      await first;
      await second;
      expect(page.moved.length).toBe(1);
    });

    it('says the time is gone on 409 taken, forgets it and reads the free times again', async () => {
      const page = await ready();
      await confirm(page);
      backend()
        .expectOne(PATCH_URL)
        .flush(errorBody('CONFLICT', [{ field: 'time', issue: 'taken' }]), { status: 409, statusText: 'Conflict' });
      await page.view();
      expect(page.failure()).toBe('CALENDAR.MOVE.TAKEN');
      expect(page.button('CALENDAR.MOVE.RELOAD')).toBeNull();
      expect(page.button('CALENDAR.MOVE.CONFIRM')!.disabled).toBe(true);
      await page.slots(free('10:00'));
      expect(page.root.querySelectorAll('[role="radio"]').length).toBe(1);
    });

    it('says the appointment changed on 412 and reads everything again on request', async () => {
      const page = await ready();
      await confirm(page);
      backend()
        .expectOne(PATCH_URL)
        .flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'Precondition Failed' });
      await page.view();
      expect(page.failure()).toBe('CALENDAR.MOVE.STALE');
      page.button('CALENDAR.MOVE.RELOAD')!.click();
      await page.view();
      expect(page.failure()).toBeNull();
      expect(page.button('CALENDAR.MOVE.RELOAD')).toBeNull();
      await page.flushEvent(anAppointment(), { ETag: '"v9"' });
      vi.advanceTimersByTime(300);
      backend().expectOne(SLOTS_URL).flush({ data: free('09:00') });
      await page.view();
    });

    it('treats any other conflict as a change by someone else', async () => {
      const page = await ready();
      await confirm(page);
      backend().expectOne(PATCH_URL).flush(errorBody('CONFLICT'), { status: 409, statusText: 'Conflict' });
      await page.view();
      expect(page.failure()).toBe('CALENDAR.MOVE.STALE');
      expect(page.button('CALENDAR.MOVE.RELOAD')).not.toBeNull();
    });

    it('puts a 422 on the day under the day field until the day changes', async () => {
      const page = await ready();
      await confirm(page);
      backend()
        .expectOne(PATCH_URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'date', issue: 'incorrect' }]), {
          status: 422,
          statusText: 'x',
        });
      await page.view();
      expect(page.dateError()).toBe('FORM.ISSUE.INCORRECT');
      expect(page.failure()).toBeNull();
      await page.typeDate('2027-01-16');
      expect(page.dateError()).toBe('');
      await page.slots();
    });

    it('shows any other failure of the server', async () => {
      const page = await ready();
      await confirm(page);
      backend().expectOne(PATCH_URL).flush(errorBody('FEATURE_DISABLED'), { status: 403, statusText: 'Forbidden' });
      await page.view();
      expect(page.failure()).toBe('ERRORS.API.FEATURE_DISABLED');
      expect(page.button('CALENDAR.MOVE.RELOAD')).toBeNull();
    });

    it('shows a generic message for a failure that is not from the server', async () => {
      const page = await ready();
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(TestBed.inject(CalendarApi), 'patchAppointment').mockRejectedValue(new Error('boom'));
      await confirm(page);
      await page.view();
      expect(page.failure()).toBe('ERRORS.GENERIC.MESSAGE');
      expect(logged).toHaveBeenCalledOnce();
    });

    it('clears the previous failure when the user tries again', async () => {
      const page = await ready();
      await confirm(page);
      backend().expectOne(PATCH_URL).flush(errorBody('CONFLICT'), { status: 409, statusText: 'Conflict' });
      await page.view();
      expect(page.failure()).not.toBeNull();
      await confirm(page);
      expect(page.failure()).toBeNull();
      backend().expectOne(PATCH_URL).flush({ data: anAppointment() });
      await page.view();
    });
  });

  describe('closing', () => {
    it('closes with the cancel button', async () => {
      const { button, view, closed, root, flushEvent } = await render();
      await flushEvent();
      button('COMMON.CANCEL')!.click();
      await view();
      expect(closed()).toBe(1);
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    });

    it('closes with the close icon of the dialog', async () => {
      const { root, view, closed } = await render();
      root.querySelector<HTMLElement>('dialog header button')!.click();
      await view();
      expect(closed()).toBe(1);
      backend().expectOne((r) => r.url === EVENT_URL);
    });
  });
});
