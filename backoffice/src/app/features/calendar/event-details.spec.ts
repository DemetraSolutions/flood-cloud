import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { EventDetails } from './event-details';
import { CalendarEvent, CalendarOptions, VersionedEvent } from './calendar.types';

const GROUP = 'g1';
const ID = 'e1';
const URL = `${API}/v1/groups/${GROUP}/calendar/events/${ID}`;

const OPTIONS: CalendarOptions = {
  placeId: 'p1',
  timeZone: 'Europe/Rome',
  appointment: {
    stepMinutes: 30,
    type: 'standard',
    maxContemporary: null,
    maxDaily: null,
    staffChoice: true,
    staffChoiceRequired: false,
  },
  services: [],
};

function appointment(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: ID,
    kind: 'appointment',
    placeId: 'p1',
    title: 'Taglio <b>Rossi</b>',
    description: 'Prima riga <i>x</i>\nseconda riga',
    // 09:00 - 10:00 in Rome (CET, UTC+1) on 2027-01-15
    start: '2027-01-15T08:00:00.000Z',
    end: '2027-01-15T09:00:00.000Z',
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
    stackable: true,
    paid: true,
    customer: {
      id: 'c1',
      name: 'Mario',
      surname: 'Rossi',
      telephone: '+39 333 1234567',
      email: 'mario@example.test',
    },
    services: [
      {
        productId: 's1',
        name: 'Taglio',
        start: '2027-01-15T08:00:00.000Z',
        end: '2027-01-15T08:30:00.000Z',
        durationMinutes: 30,
        staff: { id: 'u1', name: 'Anna' },
        backgroundColor: '#0D47A1',
        textColor: '#FFFFFF',
      },
      {
        productId: 's2',
        name: 'Piega',
        start: '2027-01-15T08:30:00.000Z',
        end: '2027-01-15T09:00:00.000Z',
        durationMinutes: 30,
        staff: null,
        backgroundColor: '#0D47A1',
        textColor: '#FFFFFF',
      },
    ],
    createdAt: '2027-01-01T10:00:00.000Z',
    updatedAt: '2027-01-02T10:00:00.000Z',
    ...overrides,
  };
}

function genericEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return appointment({
    kind: 'event',
    title: 'Riunione',
    description: '',
    stackable: false,
    paid: false,
    customer: null,
    services: [],
    ...overrides,
  });
}

async function render(canWrite = false) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions: ['calendar:read'] });
  const fixture = TestBed.createComponent(EventDetails);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('eventId', ID);
  fixture.componentRef.setInput('options', OPTIONS);
  fixture.componentRef.setInput('canWrite', canWrite);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const edited: VersionedEvent[] = [];
  const moved: string[] = [];
  let deleted = 0;
  let closed = 0;
  fixture.componentInstance.edit.subscribe((v) => edited.push(v));
  fixture.componentInstance.move.subscribe((id) => moved.push(id));
  fixture.componentInstance.deleted.subscribe(() => deleted++);
  fixture.componentInstance.closed.subscribe(() => closed++);
  const view = async () => {
    // `whenStable` would wait for the pending read, so the view is refreshed by hand.
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const read = () => backend().expectOne((r) => r.url === URL);
  const flush = async (event: CalendarEvent, headers: Record<string, string> = { ETag: '"v1"' }) => {
    read().flush({ data: event }, { headers });
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLElement>('button, a')].find((b) => b.textContent?.trim() === text) ?? null;
  const dd = (label: string) =>
    [...root.querySelectorAll('dt')].find((t) => t.textContent?.trim() === label)?.nextElementSibling as
      | HTMLElement
      | undefined;
  return {
    fixture,
    root,
    view,
    read,
    flush,
    button,
    dd,
    edited,
    moved,
    deleted: () => deleted,
    closed: () => closed,
  };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('EventDetails', () => {
  it('shows a loading message and a generic heading until the item arrives', async () => {
    const { root, read } = await render();
    expect(root.querySelector('h2')?.textContent?.trim()).toBe('CALENDAR.DETAILS.TITLE');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('COMMON.LOADING');
    expect(read().request.method).toBe('GET');
    expect(root.querySelector('a[href]')).toBeNull();
  });

  it('shows an appointment with its customer, flags, colors and services', async () => {
    const { root, flush, dd } = await render();
    await flush(appointment());
    expect(root.querySelector('h2')?.textContent?.trim()).toBe('Taglio <b>Rossi</b>');
    expect(root.querySelector('.kind')?.textContent).toContain('CALENDAR.KIND.APPOINTMENT');
    expect(root.querySelector('.kind')?.textContent).toContain('CALENDAR.DETAILS.STACKABLE');
    expect(root.querySelector('.kind')?.textContent).toContain('CALENDAR.DETAILS.PAID');
    expect(dd('CALENDAR.DETAILS.START')?.textContent?.trim()).toBe('15/01/2027, 09:00');
    expect(dd('CALENDAR.DETAILS.END')?.textContent?.trim()).toBe('15/01/2027, 10:00');
    const customer = dd('CALENDAR.DETAILS.CUSTOMER')!;
    expect(customer.textContent).toContain('Rossi Mario');
    expect(customer.textContent).toContain('+39 333 1234567');
    expect(customer.textContent).toContain('mario@example.test');
    const items = [...root.querySelectorAll('.services li')].map((li) =>
      [...li.children].map((child) => child.textContent?.trim()).join(' '),
    );
    expect(items).toEqual([
      'Taglio 09:00 – 09:30 CALENDAR.DETAILS.WITH_STAFF {"name":"Anna"}',
      'Piega 09:30 – 10:00',
    ]);
    const swatch = root.querySelector<HTMLElement>('.swatch')!;
    expect(swatch.textContent?.trim()).toBe('CALENDAR.DETAILS.SAMPLE');
    expect(swatch.style.backgroundColor).not.toBe('');
  });

  it('shows what the users typed as text, never as HTML', async () => {
    const { root, flush, dd } = await render();
    await flush(appointment());
    expect(dd('CALENDAR.DETAILS.DESCRIPTION')?.textContent).toBe('Prima riga <i>x</i>\nseconda riga');
    expect(root.querySelector('dialog b, dialog i')).toBeNull();
  });

  it('omits the phone and e-mail a customer does not have', async () => {
    const { flush, dd } = await render();
    await flush(
      appointment({
        customer: { id: 'c1', name: 'Mario', surname: 'Rossi', telephone: '', email: '' },
      }),
    );
    const customer = dd('CALENDAR.DETAILS.CUSTOMER')!;
    expect(customer.textContent?.trim()).toBe('Rossi Mario');
    expect(customer.querySelector('br')).toBeNull();
  });

  it('shows a generic event without customer, description, flags, services or print link', async () => {
    const { root, flush, dd, button } = await render(true);
    await flush(genericEvent());
    expect(root.querySelector('.kind')?.textContent).toContain('CALENDAR.KIND.EVENT');
    expect(root.querySelector('.flag')).toBeNull();
    expect(dd('CALENDAR.DETAILS.CUSTOMER')).toBeUndefined();
    expect(dd('CALENDAR.DETAILS.DESCRIPTION')).toBeUndefined();
    expect(root.querySelector('.services')).toBeNull();
    expect(button('CALENDAR.DETAILS.PRINT')).toBeNull();
    expect(button('CALENDAR.DETAILS.MOVE')).toBeNull();
    expect(button('CALENDAR.DETAILS.EDIT')).not.toBeNull();
    expect(button('CALENDAR.DETAILS.DELETE')).not.toBeNull();
  });

  it('writes the end with its day when the item ends on another day', async () => {
    const { flush, dd } = await render();
    await flush(genericEvent({ end: '2027-01-16T08:00:00.000Z' }));
    expect(dd('CALENDAR.DETAILS.END')?.textContent?.trim()).toBe('16/01/2027, 09:00');
  });

  it('links an appointment to its print page even without the write permission', async () => {
    const { flush, button } = await render(false);
    await flush(appointment());
    expect(button('CALENDAR.DETAILS.PRINT')?.getAttribute('href')).toBe('/groups/g1/calendar/print/e1');
    expect(button('CALENDAR.DETAILS.MOVE')).toBeNull();
    expect(button('CALENDAR.DETAILS.EDIT')).toBeNull();
    expect(button('CALENDAR.DETAILS.DELETE')).toBeNull();
    expect(button('COMMON.CLOSE')).not.toBeNull();
  });

  it('offers no action while the item is not read', async () => {
    const { button } = await render(true);
    expect(button('CALENDAR.DETAILS.EDIT')).toBeNull();
    expect(button('CALENDAR.DETAILS.DELETE')).toBeNull();
    expect(button('CALENDAR.DETAILS.PRINT')).toBeNull();
    backend().expectOne((r) => r.url === URL);
  });

  it('asks to move the appointment', async () => {
    const { flush, button, moved } = await render(true);
    await flush(appointment());
    button('CALENDAR.DETAILS.MOVE')!.click();
    expect(moved).toEqual(['e1']);
  });

  it('asks to edit the item with the version just read', async () => {
    const { flush, button, edited } = await render(true);
    await flush(appointment());
    button('CALENDAR.DETAILS.EDIT')!.click();
    expect(edited).toEqual([{ item: appointment(), etag: '"v1"' }]);
  });

  it('asks to edit with no version when the server sent none', async () => {
    const { flush, button, edited } = await render(true);
    await flush(appointment(), {});
    button('CALENDAR.DETAILS.EDIT')!.click();
    expect(edited[0]!.etag).toBeNull();
  });

  it('closes with the close button', async () => {
    const { flush, button, closed, root } = await render();
    await flush(appointment());
    button('COMMON.CLOSE')!.click();
    await settle();
    expect(closed()).toBe(1);
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('closes with the close icon of the dialog', async () => {
    const { flush, closed, root, view } = await render();
    await flush(appointment());
    root.querySelector<HTMLElement>('dialog header button')!.click();
    await view();
    expect(closed()).toBe(1);
  });

  describe('delete', () => {
    it('asks for a confirmation that names the item and deletes only when confirmed', async () => {
      const { flush, button, view, root, deleted } = await render(true);
      await flush(appointment());
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      const dialogs = root.querySelectorAll('dialog');
      expect(dialogs[1]!.hasAttribute('open')).toBe(true);
      expect(dialogs[1]!.textContent).toContain('CALENDAR.DELETE.MESSAGE {"title":"Taglio <b>Rossi</b>"}');
      backend().expectNone(`${URL}`.replace('/events/e1', '/events/x'));
      [...dialogs[1]!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'CALENDAR.DELETE.CONFIRM')!.click();
      await settle();
      const request = backend().expectOne(URL);
      expect(request.request.method).toBe('DELETE');
      expect(request.request.headers.get('If-Match')).toBe('"v1"');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(deleted()).toBe(1);
      expect(dialogs[1]!.hasAttribute('open')).toBe(false);
    });

    it('does not delete when the confirmation is cancelled', async () => {
      const { flush, button, view, root, deleted } = await render(true);
      await flush(appointment());
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      const dialogs = root.querySelectorAll('dialog');
      [...dialogs[1]!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'COMMON.CANCEL')!.click();
      await view();
      expect(dialogs[1]!.hasAttribute('open')).toBe(false);
      expect(deleted()).toBe(0);
    });

    it('closes the confirmation with its close icon', async () => {
      const { flush, button, view, root, deleted } = await render(true);
      await flush(appointment());
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      const confirmation = root.querySelectorAll('dialog')[1]!;
      confirmation.querySelector<HTMLElement>('header button')!.click();
      await view();
      expect(confirmation.hasAttribute('open')).toBe(false);
      expect(deleted()).toBe(0);
    });

    it('shows the failure of a deletion and closes the confirmation', async () => {
      const { flush, button, view, root, deleted } = await render(true);
      await flush(appointment());
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      const dialogs = root.querySelectorAll('dialog');
      [...dialogs[1]!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'CALENDAR.DELETE.CONFIRM')!.click();
      await settle();
      backend()
        .expectOne(URL)
        .flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'Not Found' });
      await view();
      expect(deleted()).toBe(0);
      expect(dialogs[1]!.hasAttribute('open')).toBe(false);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.NOT_FOUND');
    });
  });

  describe('delete with a stale version', () => {
    it('says the item was modified by someone else, reads it again and deletes nothing', async () => {
      const { flush, button, view, root, deleted } = await render(true);
      await flush(appointment());
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      const dialogs = root.querySelectorAll('dialog');
      [...dialogs[1]!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'CALENDAR.DELETE.CONFIRM')!.click();
      await settle();
      backend()
        .expectOne(URL)
        .flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'Precondition Failed' });
      await view();
      expect(deleted()).toBe(0);
      expect(dialogs[1]!.hasAttribute('open')).toBe(false);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('CALENDAR.DETAILS.STALE');
      await flush(appointment({ title: 'Nuovo' }), { ETag: '"v2"' });
      expect(root.querySelector('dialog h2')?.textContent).toContain('Nuovo');
    });

    it('treats a change during the deletion (409) the same way', async () => {
      const { flush, button, view, root, deleted } = await render(true);
      await flush(appointment());
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      const dialogs = root.querySelectorAll('dialog');
      [...dialogs[1]!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'CALENDAR.DELETE.CONFIRM')!.click();
      await settle();
      backend().expectOne(URL).flush(errorBody('CONFLICT'), { status: 409, statusText: 'Conflict' });
      await view();
      expect(deleted()).toBe(0);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('CALENDAR.DETAILS.STALE');
      await flush(appointment({ title: 'Nuovo' }), { ETag: '"v2"' });
    });

    it('sends no If-Match when the item has no version', async () => {
      const { flush, button, view, root } = await render(true);
      await flush(appointment(), {});
      button('CALENDAR.DETAILS.DELETE')!.click();
      await view();
      [...root.querySelectorAll('dialog')[1]!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'CALENDAR.DELETE.CONFIRM')!.click();
      await settle();
      const request = backend().expectOne(URL);
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
    });
  });

  describe('read errors', () => {
    it('shows the failure and reads again on retry', async () => {
      const { root, read, view, button, flush } = await render();
      read().flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'X-Request-Id': 'req-123' },
      });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(root.querySelector('.kind')).toBeNull();
      button('COMMON.RETRY')!.click();
      await view();
      await flush(genericEvent());
      expect(root.querySelector('fc-form-error')).toBeNull();
      expect(root.querySelector('.kind')?.textContent).toContain('CALENDAR.KIND.EVENT');
    });

    it('asks to narrow the period when the server took too long', async () => {
      const { root, read, view } = await render();
      read().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'Service Unavailable' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('CALENDAR.TOO_SLOW');
    });
  });
});
