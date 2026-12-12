import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { errorOf, findControl } from '../../../testing/forms';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ContactApi } from '../contacts/contact-api';
import { AppointmentForm } from './appointment-form';
import { CalendarApi } from './calendar-api';
import { AppointmentFields } from './calendar-model';
import {
  Availability,
  CalendarEvent,
  CalendarOptions,
  CalendarOptionService,
  VersionedEvent,
} from './calendar.types';

const GROUP = 'g1';
const TODAY = '2027-01-10';
const SLOTS_URL = `${API}/v1/groups/${GROUP}/calendar/availability`;
const CREATE_URL = `${API}/v1/groups/${GROUP}/calendar/appointments`;
const PATCH_URL = `${CREATE_URL}/e1`;

const CUSTOMER = 'CALENDAR.APPOINTMENT.CUSTOMER';
const CLEAR_CUSTOMER = 'CALENDAR.APPOINTMENT.CUSTOMER_CLEAR';
const TITLE = 'CALENDAR.APPOINTMENT.TITLE';
const DESCRIPTION = 'CALENDAR.APPOINTMENT.DESCRIPTION';
const BACKGROUND = 'CALENDAR.APPOINTMENT.BACKGROUND';
const TEXT_COLOR = 'CALENDAR.APPOINTMENT.TEXT_COLOR';
const STACKABLE = 'CALENDAR.APPOINTMENT.STACKABLE';
const PAID = 'CALENDAR.APPOINTMENT.PAID';
const DATE = 'CALENDAR.APPOINTMENT.DATE';
const BOOK = 'CALENDAR.APPOINTMENT.BOOK';

const CUT: CalendarOptionService = {
  productId: 's1',
  name: 'Taglio',
  durationMinutes: 30,
  max: null,
  backgroundColor: '#0D47A1',
  textColor: '#FFFFFF',
  staff: [
    { id: 'u1', name: 'Anna' },
    { id: 'u2', name: 'Luca' },
  ],
};
const COLOR: CalendarOptionService = {
  productId: 's2',
  name: 'Colore',
  durationMinutes: 45,
  max: 2,
  backgroundColor: '#0D47A1',
  textColor: '#FFFFFF',
  staff: [{ id: 'u3', name: 'Paola' }],
};
const BLOW: CalendarOptionService = {
  productId: 's3',
  name: 'Piega',
  durationMinutes: 15,
  max: null,
  backgroundColor: '#0D47A1',
  textColor: '#FFFFFF',
  staff: [],
};

const serviceLabel = (service: CalendarOptionService) =>
  service.max === null
    ? `CALENDAR.APPOINTMENT.SERVICE_LABEL {"name":"${service.name}","minutes":${service.durationMinutes},"max":0}`
    : `CALENDAR.APPOINTMENT.SERVICE_LABEL_MAX {"name":"${service.name}","minutes":${service.durationMinutes},"max":${service.max}}`;
const staffLabel = (service: CalendarOptionService) =>
  `CALENDAR.APPOINTMENT.STAFF {"service":"${service.name}"}`;

function options(
  staffChoice = false,
  staffChoiceRequired = false,
  services: readonly CalendarOptionService[] = [CUT, COLOR, BLOW],
): CalendarOptions {
  return {
    placeId: 'p1',
    timeZone: 'Europe/Rome',
    appointment: {
      stepMinutes: 30,
      type: 'standard',
      maxContemporary: null,
      maxDaily: null,
      staffChoice,
      staffChoiceRequired,
    },
    services,
  };
}

function anAppointment(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  const service = (option: CalendarOptionService, staffId: string | null) => ({
    productId: option.productId,
    name: option.name,
    start: '2027-01-15T08:00:00.000Z',
    end: '2027-01-15T08:30:00.000Z',
    durationMinutes: option.durationMinutes,
    staff: staffId === null ? null : { id: staffId, name: 'x' },
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
  });
  return {
    id: 'e1',
    kind: 'appointment',
    placeId: 'p1',
    title: 'Taglio Rossi',
    description: 'Note',
    // 09:00 - 09:45 in Rome (CET, UTC+1) on 2027-01-15
    start: '2027-01-15T08:00:00.000Z',
    end: '2027-01-15T08:45:00.000Z',
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
    stackable: false,
    paid: false,
    customer: { id: 'c1', name: 'Mario', surname: 'Rossi', telephone: '', email: '' },
    services: [service(CUT, 'u1'), service(BLOW, null)],
    createdAt: '2027-01-01T10:00:00.000Z',
    updatedAt: '2027-01-02T10:00:00.000Z',
    ...overrides,
  };
}

function free(...slots: string[]): Availability {
  return { slots, stepMinutes: 30, totalMinutes: 30, ...(slots.length === 0 ? { reason: 'full' as const } : {}) };
}

interface Setup {
  options?: CalendarOptions;
  current?: VersionedEvent | null;
  initialDate?: string | null;
  permissions?: string[];
  found?: { value: string; label: string }[];
}

async function render(setup: Setup = {}) {
  emulateNativeDialog();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const searchContacts = vi.fn(async (_group: string, _text: string) => setup.found ?? [{ value: 'c1', label: 'Rossi Mario' }]);
  TestBed.configureTestingModule({
    providers: [...provideApiTesting(), { provide: ContactApi, useValue: { searchContacts } }],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions: setup.permissions ?? ['calendar:write', 'contacts:read'] });
  const fixture = TestBed.createComponent(AppointmentForm);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('placeId', 'p1');
  fixture.componentRef.setInput('options', setup.options ?? options());
  fixture.componentRef.setInput('today', TODAY);
  fixture.componentRef.setInput('initialDate', setup.initialDate ?? null);
  fixture.componentRef.setInput('current', setup.current ?? null);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const saved: VersionedEvent[] = [];
  let closed = 0;
  let stale = 0;
  fixture.componentInstance.saved.subscribe((v) => saved.push(v));
  fixture.componentInstance.closed.subscribe(() => closed++);
  fixture.componentInstance.stale.subscribe(() => stale++);
  const view = async () => {
    // `whenStable` would wait for the pending queries, so the view is refreshed by hand.
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const control = (label: string) => findControl(fixture, label);
  const type = async (label: string, value: string) => {
    const input = control(label);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    await view();
  };
  const check = async (label: string, checked: boolean) => {
    const box = control(label) as HTMLInputElement;
    box.checked = checked;
    box.dispatchEvent(new Event('change'));
    await view();
  };
  const toggle = (service: CalendarOptionService, checked = true) => check(serviceLabel(service), checked);
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text) ?? null;
  const radio = (time: string) =>
    [...root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent?.trim() === time)!;
  const pick = async (time: string) => {
    radio(time).click();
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
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const failure = () => root.querySelector('fc-form-error')?.textContent?.trim() ?? null;
  const problems = () => [...root.querySelectorAll('.problem')].map((p) => p.textContent?.trim());
  /** Sets fields the browser inputs would never let through (a free text in a date input). */
  const setFields = async (change: Partial<AppointmentFields>) => {
    (fixture.componentInstance as unknown as { fields: { update(f: (v: AppointmentFields) => AppointmentFields): void } }).fields.update(
      (fields) => ({ ...fields, ...change }),
    );
    await view();
  };
  const chooseCustomer = async (label = 'Rossi Mario') => {
    control(CUSTOMER).click();
    await view();
    [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.trim() === label)!.click();
    await view();
  };
  return {
    fixture,
    root,
    saved,
    closed: () => closed,
    stale: () => stale,
    searchContacts,
    view,
    control,
    type,
    check,
    toggle,
    button,
    radio,
    pick,
    slots,
    submit,
    failure,
    problems,
    setFields,
    chooseCustomer,
    error: (label: string) => errorOf(fixture, label),
  };
}

afterEach(() => {
  backend().verify();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('AppointmentForm', () => {
  describe('a new appointment', () => {
    it('opens empty on the first day that can be booked, with the default colors and nothing to book', async () => {
      const { root, control, button } = await render();
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('CALENDAR.APPOINTMENT.NEW_TITLE');
      expect(control(TITLE).value).toBe('');
      expect(control(DESCRIPTION).value).toBe('');
      expect(control(DATE).value).toBe(TODAY);
      expect(control(BACKGROUND).value).toBe('#0d47a1');
      expect(control(TEXT_COLOR).value).toBe('#ffffff');
      expect((control(STACKABLE) as HTMLInputElement).checked).toBe(false);
      expect((control(PAID) as HTMLInputElement).checked).toBe(false);
      expect(root.textContent).toContain('CALENDAR.SLOTS.IDLE');
      expect(button(BOOK)!.disabled).toBe(true);
    });

    it('opens on the day it is given', async () => {
      const { control } = await render({ initialDate: '2027-02-03' });
      expect(control(DATE).value).toBe('2027-02-03');
    });

    it('lists the services with their length and the limit per appointment', async () => {
      const { control, root } = await render();
      expect(control(serviceLabel(CUT))).toBeTruthy();
      expect(control(serviceLabel(COLOR))).toBeTruthy();
      expect(root.textContent).not.toContain('CALENDAR.APPOINTMENT.NO_SERVICES');
    });

    it('says when the point of sale has no service to book', async () => {
      const { root } = await render({ options: options(false, false, []) });
      expect(root.textContent).toContain('CALENDAR.APPOINTMENT.NO_SERVICES');
    });
  });

  describe('the customer', () => {
    it('searches the contacts of the group, from three letters, and chooses one', async () => {
      const { chooseCustomer, searchContacts, control, root } = await render();
      expect(root.textContent).not.toContain('CALENDAR.APPOINTMENT.CUSTOMER_NO_ACCESS');
      await chooseCustomer();
      expect(searchContacts).toHaveBeenCalledWith(GROUP, '');
      expect(control(CUSTOMER).value).toBe('Rossi Mario');
    });

    it('proposes a title with the name of the customer when the title is empty', async () => {
      const { chooseCustomer, control } = await render();
      await chooseCustomer();
      expect(control(TITLE).value).toBe('CALENDAR.APPOINTMENT.AUTO_TITLE {"name":"Rossi Mario"}');
    });

    it('does not replace a title the user typed', async () => {
      const { chooseCustomer, control, type } = await render();
      await type(TITLE, 'Mio titolo');
      await chooseCustomer();
      expect(control(TITLE).value).toBe('Mio titolo');
    });

    it('takes the proposed title away when the customer is removed, but not a title that changed', async () => {
      const { chooseCustomer, control, type, root, view } = await render();
      await chooseCustomer();
      root.querySelector<HTMLElement>(`[aria-label="${CLEAR_CUSTOMER}"]`)!.click();
      await view();
      expect(control(TITLE).value).toBe('');
      expect(control(CUSTOMER).value).toBe('');

      await chooseCustomer();
      await type(TITLE, 'Altro titolo');
      root.querySelector<HTMLElement>(`[aria-label="${CLEAR_CUSTOMER}"]`)!.click();
      await view();
      expect(control(TITLE).value).toBe('Altro titolo');
    });

    it('leaves an empty title alone when a customer that was never chosen is removed', async () => {
      const { control, root, view } = await render({ current: { item: anAppointment({ title: '' }), etag: '"v1"' } });
      root.querySelector<HTMLElement>(`[aria-label="${CLEAR_CUSTOMER}"]`)!.click();
      await view();
      expect(control(TITLE).value).toBe('');
    });

    it('sends the customer with the query of the free times', async () => {
      const { chooseCustomer, toggle, slots } = await render();
      await chooseCustomer();
      await toggle(CUT);
      const request = await slots();
      expect(request.body.customerId).toBe('c1');
    });

    it('says that the customer cannot be chosen without the permission to read contacts', async () => {
      const { root, searchContacts } = await render({ permissions: ['calendar:write'] });
      expect(root.textContent).toContain('CALENDAR.APPOINTMENT.CUSTOMER_NO_ACCESS');
      expect(root.querySelector('[role="combobox"]')).toBeNull();
      expect(searchContacts).not.toHaveBeenCalled();
    });
  });

  describe('the colors', () => {
    it('proposes the color of a stackable appointment and gives the default back', async () => {
      const { check, control } = await render();
      await check(STACKABLE, true);
      expect(control(BACKGROUND).value).toBe('#ff6f00');
      await check(STACKABLE, false);
      expect(control(BACKGROUND).value).toBe('#0d47a1');
    });

    it('keeps a color the user chose when "stackable" changes', async () => {
      const { check, control, type } = await render();
      await type(BACKGROUND, '#112233');
      await check(STACKABLE, true);
      expect(control(BACKGROUND).value).toBe('#112233');
    });
  });

  describe('the services', () => {
    it('keeps the services in the order they were chosen, numbered, with the total length', async () => {
      const { toggle, root, slots } = await render();
      await toggle(COLOR);
      await toggle(CUT);
      const orders = [...root.querySelectorAll('.order')].map((o) => o.textContent?.trim());
      expect(orders).toEqual([
        'CALENDAR.APPOINTMENT.ORDER {"position":2}',
        'CALENDAR.APPOINTMENT.ORDER {"position":1}',
      ]);
      expect(root.textContent).toContain('CALENDAR.APPOINTMENT.TOTAL {"minutes":75}');
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's2' }, { productId: 's1' }]);
    });

    it('takes a service away and renumbers the others', async () => {
      const { toggle, root, control } = await render();
      await toggle(COLOR);
      await toggle(CUT);
      await toggle(COLOR, false);
      expect([...root.querySelectorAll('.order')].map((o) => o.textContent?.trim())).toEqual([
        'CALENDAR.APPOINTMENT.ORDER {"position":1}',
      ]);
      expect((control(serviceLabel(COLOR)) as HTMLInputElement).checked).toBe(false);
      expect(root.textContent).toContain('CALENDAR.APPOINTMENT.TOTAL {"minutes":30}');
      await toggle(CUT, false);
      expect(root.textContent).not.toContain('CALENDAR.APPOINTMENT.TOTAL');
      expect(root.textContent).toContain('CALENDAR.SLOTS.IDLE');
    });

    it('does not ask for operators when the point of sale does not let the user choose', async () => {
      const { toggle, root } = await render();
      await toggle(CUT);
      expect(root.querySelector('select')).toBeNull();
    });

    it('asks for an operator for each service, optional, and sends the one chosen', async () => {
      const { toggle, control, type, slots, root } = await render({ options: options(true) });
      await toggle(CUT);
      await toggle(BLOW);
      const cut = control(staffLabel(CUT)) as HTMLSelectElement;
      expect([...cut.options].map((o) => o.textContent?.trim())).toEqual([
        'CALENDAR.APPOINTMENT.ANY_STAFF',
        'Anna',
        'Luca',
      ]);
      expect(cut.required).toBe(false);
      expect(cut.value).toBe('');
      expect([...(control(staffLabel(BLOW)) as HTMLSelectElement).options].length).toBe(1);
      await type(staffLabel(CUT), 'u2');
      expect(root.querySelector<HTMLSelectElement>('select')!.value).toBe('u2');
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's1', staffId: 'u2' }, { productId: 's3' }]);
    });

    it('requires an operator when the point of sale says so and starts with the first one', async () => {
      const { toggle, control, type, slots } = await render({ options: options(true, true) });
      await toggle(CUT);
      await toggle(BLOW);
      const cut = control(staffLabel(CUT)) as HTMLSelectElement;
      expect(cut.required).toBe(true);
      expect([...cut.options].map((o) => o.textContent?.trim())).toEqual(['Anna', 'Luca']);
      expect(cut.value).toBe('u1');
      expect((control(staffLabel(BLOW)) as HTMLSelectElement).options.length).toBe(0);
      await type(staffLabel(CUT), 'u2');
      const request = await slots();
      expect(request.body.services).toEqual([{ productId: 's1', staffId: 'u2' }, { productId: 's3' }]);
    });
  });

  describe('the free times', () => {
    it('asks after a pause, once, for the services in the form and the day', async () => {
      const { toggle, slots, root } = await render();
      await toggle(CUT);
      expect(root.textContent).toContain('CALENDAR.SLOTS.LOADING');
      backend().expectNone(SLOTS_URL);
      const request = await slots();
      expect(request.method).toBe('POST');
      expect(request.body).toEqual({
        placeId: 'p1',
        date: TODAY,
        services: [{ productId: 's1' }],
        stackable: false,
      });
      expect([...root.querySelectorAll('[role="radio"]')].map((r) => r.textContent?.trim())).toEqual([
        '09:00',
        '09:30',
        '10:00',
      ]);
    });

    it('waits for the user to stop changing the form and cancels the query that is on its way', async () => {
      const { toggle, view, type } = await render();
      await toggle(CUT);
      vi.advanceTimersByTime(299);
      backend().expectNone(SLOTS_URL);
      await toggle(BLOW);
      vi.advanceTimersByTime(299);
      backend().expectNone(SLOTS_URL);
      vi.advanceTimersByTime(1);
      const first = backend().expectOne(SLOTS_URL);
      expect(first.request.body.services).toEqual([{ productId: 's1' }, { productId: 's3' }]);
      await type(DATE, '2027-01-12');
      await view();
      expect(first.cancelled).toBe(true);
      vi.advanceTimersByTime(300);
      const second = backend().expectOne(SLOTS_URL);
      expect(second.request.body.date).toBe('2027-01-12');
      second.flush({ data: free('09:00') });
      await view();
    });

    it('asks again when "stackable" changes', async () => {
      const { toggle, slots, check } = await render();
      await toggle(CUT);
      await slots();
      await check(STACKABLE, true);
      const request = await slots();
      expect(request.body.stackable).toBe(true);
    });

    it('does not ask again, nor lose the time chosen, when a field that has no effect on the times changes', async () => {
      const { toggle, slots, pick, type, check, view, button } = await render();
      await toggle(CUT);
      await slots();
      await pick('09:30');
      await type(TITLE, 'Titolo');
      await type(DESCRIPTION, 'Note');
      await check(PAID, true);
      await view();
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
      expect(button(BOOK)!.disabled).toBe(false);
    });

    it('does not ask for a day before today', async () => {
      const { toggle, view, type, root } = await render();
      await type(DATE, '2027-01-09');
      await toggle(CUT);
      await view();
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
      expect(root.textContent).toContain('CALENDAR.SLOTS.IDLE');
    });

    it('does not ask for a day that is not valid', async () => {
      const { toggle, view, setFields } = await render();
      await setFields({ date: '2027-02-30' });
      await toggle(CUT);
      await view();
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
    });

    it('shows why a day has no time', async () => {
      const { toggle, slots, root } = await render();
      await toggle(CUT);
      await slots(free());
      expect(root.textContent).toContain('CALENDAR.REASON.full');
    });

    it('shows the failure of the query and asks again on retry', async () => {
      const { toggle, view, button, root, slots } = await render();
      await toggle(CUT);
      await view();
      vi.advanceTimersByTime(300);
      backend().expectOne(SLOTS_URL).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      expect(root.querySelector('.picker [role="alert"]')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      button('COMMON.RETRY')!.click();
      await slots(free('09:00'));
      expect(root.querySelector('.picker [role="alert"]')).toBeNull();
    });

    it('asks to narrow the period when the server took too long', async () => {
      const { toggle, view, root } = await render();
      await toggle(CUT);
      await view();
      vi.advanceTimersByTime(300);
      backend().expectOne(SLOTS_URL).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      expect(root.querySelector('.picker [role="alert"]')?.textContent).toContain('CALENDAR.TOO_SLOW');
    });
  });

  describe('the day', () => {
    it('refuses a day before today once the field was left', async () => {
      const { control, type, view, error } = await render();
      await type(DATE, '2027-01-09');
      expect(error(DATE)).toBe('');
      control(DATE).dispatchEvent(new Event('blur'));
      await view();
      expect(error(DATE)).toBe('FORM.ISSUE.INCORRECT');
    });

    it('says the day is missing or not valid', async () => {
      const { control, type, view, error, setFields } = await render();
      await type(DATE, '');
      control(DATE).dispatchEvent(new Event('blur'));
      await view();
      expect(error(DATE)).toBe('FORM.ISSUE.REQUIRED');
      await setFields({ date: '2027-02-30' });
      expect(error(DATE)).toBe('FORM.ISSUE.FORMAT');
    });

    it('accepts today and later days', async () => {
      const { control, type, view, error } = await render();
      await type(DATE, '2027-01-11');
      control(DATE).dispatchEvent(new Event('blur'));
      await view();
      expect(error(DATE)).toBe('');
    });
  });

  describe('booking', () => {
    async function ready(setup: Setup = {}) {
      const page = await render(setup);
      await page.toggle(CUT);
      await page.slots();
      return page;
    }

    it('books only after a time is chosen and the button is pressed: choosing it books nothing', async () => {
      const page = await ready();
      expect(page.button(BOOK)!.disabled).toBe(true);
      await page.pick('09:30');
      expect(page.radio('09:30').getAttribute('aria-checked')).toBe('true');
      expect(page.button(BOOK)!.disabled).toBe(false);
      backend().expectNone(CREATE_URL);
    });

    it('asks to choose a time when the form is sent without one', async () => {
      const page = await ready();
      await page.submit();
      expect(page.problems()).toEqual(['CALENDAR.APPOINTMENT.CHOOSE_TIME']);
      backend().expectNone(CREATE_URL);
    });

    it('books the appointment with an Idempotency-Key and reports it saved', async () => {
      const page = await ready();
      await page.chooseCustomer();
      await page.slots(); // the customer is part of the query: the times are read again
      await page.type(DESCRIPTION, 'Note');
      await page.check(PAID, true);
      await page.pick('09:30');
      await page.submit();
      const request = backend().expectOne(CREATE_URL);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
      expect(request.request.body).toEqual({
        placeId: 'p1',
        date: TODAY,
        time: '09:30',
        services: [{ productId: 's1' }],
        customerId: 'c1',
        title: 'CALENDAR.APPOINTMENT.AUTO_TITLE {"name":"Rossi Mario"}',
        description: 'Note',
        colors: { background: '#0D47A1', text: '#FFFFFF' },
        stackable: false,
        paid: true,
      });
      request.flush({ data: anAppointment() }, { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } });
      await page.view();
      expect(page.saved).toEqual([{ item: anAppointment(), etag: '"v1"' }]);
      expect(page.failure()).toBeNull();
    });

    it('omits the customer, the title and the description when they are empty', async () => {
      const page = await ready();
      await page.pick('09:00');
      await page.submit();
      const request = backend().expectOne(CREATE_URL);
      expect(Object.keys(request.request.body).sort()).toEqual(
        ['colors', 'date', 'paid', 'placeId', 'services', 'stackable', 'time'].sort(),
      );
      request.flush({ data: anAppointment() }, { status: 201, statusText: 'Created' });
      await page.view();
    });

    it('sends the operator of each service when the point of sale lets the user choose', async () => {
      const page = await render({ options: options(true) });
      await page.toggle(CUT);
      await page.type(staffLabel(CUT), 'u1');
      await page.slots();
      await page.pick('09:00');
      await page.submit();
      const request = backend().expectOne(CREATE_URL);
      expect(request.request.body.services).toEqual([{ productId: 's1', staffId: 'u1' }]);
      request.flush({ data: anAppointment() }, { status: 201, statusText: 'Created' });
      await page.view();
    });

    it('locks the buttons while the request is on its way', async () => {
      const page = await ready();
      await page.pick('09:00');
      await page.submit();
      expect(page.button(BOOK)!.disabled).toBe(true);
      expect(page.button(BOOK)!.getAttribute('aria-busy')).toBe('true');
      expect(page.button('COMMON.CANCEL')!.disabled).toBe(true);
      backend().expectOne(CREATE_URL).flush({ data: anAppointment() }, { status: 201, statusText: 'Created' });
      await page.view();
    });

    it('uses the same Idempotency-Key for a retry of the same request and a new one after a success', async () => {
      const page = await ready();
      await page.pick('09:00');
      await page.submit();
      const first = backend().expectOne(CREATE_URL);
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await page.view();
      await page.submit();
      const second = backend().expectOne(CREATE_URL);
      expect(second.request.headers.get('Idempotency-Key')).toBe(key);
      second.flush({ data: anAppointment() }, { status: 201, statusText: 'Created' });
      await page.view();
      await page.submit();
      const third = backend().expectOne(CREATE_URL);
      expect(third.request.headers.get('Idempotency-Key')).not.toBe(key);
      third.flush({ data: anAppointment() }, { status: 201, statusText: 'Created' });
      await page.view();
    });

    it('does not send an invalid form and moves the focus to the first error', async () => {
      const page = await ready();
      await page.pick('09:00');
      await page.setFields({ background: 'red' });
      await page.submit();
      TestBed.inject(ApplicationRef).tick();
      await page.view();
      expect(page.error(BACKGROUND)).toBe('FORM.ISSUE.FORMAT');
      expect(document.activeElement).toBe(page.control(BACKGROUND));
      backend().expectNone(CREATE_URL);
    });

    it('shows a message for the colors that are not valid', async () => {
      const page = await ready();
      await page.pick('09:00');
      await page.setFields({ text: 'blue' });
      await page.submit();
      expect(page.error(TEXT_COLOR)).toBe('FORM.ISSUE.FORMAT');
    });
  });

  describe('what the server refuses', () => {
    async function booked(setup: Setup = {}) {
      const page = await render(setup);
      await page.toggle(CUT);
      await page.slots();
      await page.pick('09:30');
      await page.submit();
      return page;
    }
    const refuse = async (page: Awaited<ReturnType<typeof booked>>, status: number, body: object) => {
      backend().expectOne(CREATE_URL).flush(body, { status, statusText: 'x' });
      await page.view();
    };

    it('says the time is gone on 409 taken, forgets it and reads the free times again', async () => {
      const page = await booked();
      await refuse(page, 409, errorBody('CONFLICT', [{ field: 'time', issue: 'taken' }]));
      expect(page.failure()).toBe('CALENDAR.APPOINTMENT.TAKEN');
      expect(page.button('CALENDAR.APPOINTMENT.RELOAD')).toBeNull();
      expect(page.button(BOOK)!.disabled).toBe(true);
      await page.slots(free('10:00'));
      expect(page.root.querySelectorAll('[role="radio"]').length).toBe(1);
      expect(page.radio('10:00').getAttribute('aria-checked')).toBe('false');
    });

    it('says the appointment changed on 412 and offers to read it again', async () => {
      const page = await booked();
      await refuse(page, 412, errorBody('PRECONDITION_FAILED'));
      expect(page.failure()).toBe('CALENDAR.APPOINTMENT.STALE');
      page.button('CALENDAR.APPOINTMENT.RELOAD')!.click();
      expect(page.stale()).toBe(1);
    });

    it('treats a conflict without the time as a change by someone else', async () => {
      const page = await booked();
      await refuse(page, 409, errorBody('CONFLICT', [{ field: 'services', issue: 'inUse' }]));
      expect(page.failure()).toBe('CALENDAR.APPOINTMENT.STALE');
      expect(page.button('CALENDAR.APPOINTMENT.RELOAD')).not.toBeNull();
    });

    it('clears the failure when the user tries again', async () => {
      const page = await booked();
      await refuse(page, 412, errorBody('PRECONDITION_FAILED'));
      await page.submit();
      expect(page.failure()).toBeNull();
      expect(page.button('CALENDAR.APPOINTMENT.RELOAD')).toBeNull();
      await refuse(page, 500, errorBody('INTERNAL_ERROR'));
      expect(page.failure()).toBe('ERRORS.API.INTERNAL_ERROR');
    });

    it('puts a 422 under the fields it names', async () => {
      const page = await booked();
      await refuse(
        page,
        422,
        errorBody('VALIDATION_ERROR', [
          { field: 'title', issue: 'maxLength' },
          { field: 'description', issue: 'maxLength' },
          { field: 'date', issue: 'incorrect' },
          { field: 'colors.background', issue: 'format' },
          { field: 'colors.text', issue: 'format' },
          { field: 'stackable', issue: 'type' },
          { field: 'paid', issue: 'type' },
        ]),
      );
      expect(page.error(TITLE)).toBe('FORM.ISSUE.MAX_LENGTH');
      expect(page.error(DESCRIPTION)).toBe('FORM.ISSUE.MAX_LENGTH');
      expect(page.error(DATE)).toBe('FORM.ISSUE.INCORRECT');
      expect(page.error(BACKGROUND)).toBe('FORM.ISSUE.FORMAT');
      expect(page.error(TEXT_COLOR)).toBe('FORM.ISSUE.FORMAT');
      expect(page.failure()).toBeNull();
    });

    it('puts a 422 on the services, the time and the customer where they are chosen', async () => {
      const page = await booked();
      await refuse(
        page,
        422,
        errorBody('VALIDATION_ERROR', [
          { field: 'services.0.productId', issue: 'notAllowed' },
          { field: 'services', issue: 'tooMany' },
          { field: 'time', issue: 'taken' },
          { field: 'customerId', issue: 'required' },
        ]),
      );
      expect(page.problems()).toEqual(['FORM.ISSUE.NOT_ALLOWED', 'FORM.ISSUE.TAKEN']);
      expect(page.error(CUSTOMER)).toBe('FORM.ISSUE.REQUIRED');
      expect(page.failure()).toBeNull();
    });

    it('also shows a general message when a 422 names a field the form does not have', async () => {
      const page = await booked();
      await refuse(
        page,
        422,
        errorBody('VALIDATION_ERROR', [
          { field: 'time', issue: 'taken' },
          { field: 'placeId', issue: 'unknown' },
        ]),
      );
      expect(page.problems()).toEqual(['FORM.ISSUE.TAKEN']);
      expect(page.failure()).toBe('ERRORS.API.VALIDATION_ERROR');
    });

    it('shows the general message of a 422 that has no details', async () => {
      const page = await booked();
      await refuse(page, 422, errorBody('VALIDATION_ERROR'));
      expect(page.failure()).toBe('ERRORS.API.VALIDATION_ERROR');
    });

    it('shows the message of the module being off', async () => {
      const page = await booked();
      await refuse(page, 403, errorBody('FEATURE_DISABLED'));
      expect(page.failure()).toBe('ERRORS.API.FEATURE_DISABLED');
    });

    it('shows a generic message for a failure that is not from the server', async () => {
      const page = await render();
      await page.toggle(CUT);
      await page.slots();
      await page.pick('09:30');
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(TestBed.inject(CalendarApi), 'createAppointment').mockRejectedValue(new Error('boom'));
      await page.submit();
      expect(page.failure()).toBe('ERRORS.GENERIC.MESSAGE');
      expect(logged).toHaveBeenCalledOnce();
    });
  });

  describe('modifying an appointment', () => {
    const current = (): VersionedEvent => ({ item: anAppointment(), etag: '"v5"' });

    it('opens with the appointment: customer, title, services, day, colors and flags', async () => {
      const { root, control } = await render({ current: current(), options: options(true) });
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('CALENDAR.APPOINTMENT.EDIT_TITLE');
      expect(control(CUSTOMER).value).toBe('Rossi Mario');
      expect(control(TITLE).value).toBe('Taglio Rossi');
      expect(control(DESCRIPTION).value).toBe('Note');
      expect(control(DATE).value).toBe('2027-01-15');
      expect((control(serviceLabel(CUT)) as HTMLInputElement).checked).toBe(true);
      expect((control(serviceLabel(BLOW)) as HTMLInputElement).checked).toBe(true);
      expect((control(serviceLabel(COLOR)) as HTMLInputElement).checked).toBe(false);
      expect((control(staffLabel(CUT)) as HTMLSelectElement).value).toBe('u1');
      expect(root.textContent).toContain('CALENDAR.APPOINTMENT.TOTAL {"minutes":45}');
    });

    it('opens without a customer for an appointment that has none', async () => {
      const { control } = await render({ current: { item: anAppointment({ customer: null }), etag: null } });
      expect(control(CUSTOMER).value).toBe('');
    });

    it('asks the free times without the appointment itself and keeps its time while nothing moves', async () => {
      const { slots, button, root } = await render({ current: current() });
      const request = await slots(free('09:00', '10:00'));
      expect(request.body).toEqual({
        placeId: 'p1',
        date: '2027-01-15',
        services: [{ productId: 's1' }, { productId: 's3' }],
        customerId: 'c1',
        stackable: false,
        excludeEventId: 'e1',
      });
      expect(root.querySelector('[role="radio"][aria-checked="true"]')?.textContent?.trim()).toBe('09:00');
      expect(button('COMMON.SAVE')!.disabled).toBe(true);
    });

    it('keeps its time even when the free times do not list it, and saves only what changed with If-Match', async () => {
      const { slots, type, submit, button, view, saved } = await render({ current: current() });
      await slots(free('10:00'));
      await type(TITLE, ' Nuovo titolo ');
      expect(button('COMMON.SAVE')!.disabled).toBe(false);
      await submit();
      const request = backend().expectOne(PATCH_URL);
      expect(request.request.method).toBe('PATCH');
      expect(request.request.headers.get('If-Match')).toBe('"v5"');
      expect(request.request.headers.has('Idempotency-Key')).toBe(false);
      expect(request.request.body).toEqual({ title: 'Nuovo titolo' });
      request.flush({ data: anAppointment({ title: 'Nuovo titolo' }) }, { headers: { ETag: '"v6"' } });
      await view();
      expect(saved).toEqual([{ item: anAppointment({ title: 'Nuovo titolo' }), etag: '"v6"' }]);
    });

    it('asks for a new time when the day changes and sends the day and the time', async () => {
      const { slots, type, button, pick, submit, view } = await render({ current: current() });
      await slots(free('09:00', '10:00'));
      await type(DATE, '2027-01-16');
      const request = await slots(free('11:00', '11:30'));
      expect(request.body.date).toBe('2027-01-16');
      expect(button('COMMON.SAVE')!.disabled).toBe(true);
      await pick('11:30');
      expect(button('COMMON.SAVE')!.disabled).toBe(false);
      await submit();
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.body).toEqual({ date: '2027-01-16', time: '11:30' });
      patch.flush({ data: anAppointment() });
      await view();
    });

    it('asks for a new time when the services change and sends them with the time', async () => {
      const { slots, toggle, pick, submit, view } = await render({ current: current() });
      await slots(free('09:00', '10:00'));
      await toggle(COLOR);
      await slots(free('10:00'));
      await pick('10:00');
      await submit();
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.body).toEqual({
        time: '10:00',
        services: [{ productId: 's1' }, { productId: 's3' }, { productId: 's2' }],
      });
      patch.flush({ data: anAppointment() });
      await view();
    });

    it('sends the operators and the flags and colors that changed, and the customer removed', async () => {
      const { slots, type, check, pick, root, view, submit } = await render({
        current: current(),
        options: options(true),
      });
      await slots(free('09:00'));
      await type(staffLabel(CUT), 'u2');
      await check(STACKABLE, true);
      await check(PAID, true);
      await type(TEXT_COLOR, '#000000');
      await type(DESCRIPTION, '');
      root.querySelector<HTMLElement>(`[aria-label="${CLEAR_CUSTOMER}"]`)!.click();
      await view();
      await slots(free('09:00', '09:30'));
      await pick('09:30');
      await submit();
      const patch = backend().expectOne(PATCH_URL);
      expect(patch.request.body).toEqual({
        time: '09:30',
        services: [{ productId: 's1', staffId: 'u2' }, { productId: 's3' }],
        customerId: null,
        description: '',
        colors: { background: '#FF6F00', text: '#000000' },
        stackable: true,
        paid: true,
      });
      patch.flush({ data: anAppointment() });
      await view();
    });

    it('still asks the free times of a day that is already past, as long as it is the one of the appointment', async () => {
      const { slots, control, error, view } = await render({
        current: { item: anAppointment({ start: '2027-01-05T08:00:00.000Z', end: '2027-01-05T08:45:00.000Z' }), etag: '"v1"' },
      });
      const request = await slots(free('09:00'));
      expect(request.body.date).toBe('2027-01-05');
      control(DATE).dispatchEvent(new Event('blur'));
      await view();
      expect(error(DATE)).toBe('');
    });

    it('says the appointment changed when the server answers 412', async () => {
      const { slots, type, submit, failure, view, button, stale } = await render({ current: current() });
      await slots(free('09:00'));
      await type(TITLE, 'Altro');
      await submit();
      backend()
        .expectOne(PATCH_URL)
        .flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      expect(failure()).toBe('CALENDAR.APPOINTMENT.STALE');
      button('CALENDAR.APPOINTMENT.RELOAD')!.click();
      expect(stale()).toBe(1);
    });

    it('sends no If-Match when the appointment has no version', async () => {
      const { slots, type, submit, view } = await render({ current: { item: anAppointment(), etag: null } });
      await slots(free('09:00'));
      await type(TITLE, 'Altro');
      await submit();
      const request = backend().expectOne(PATCH_URL);
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush({ data: anAppointment() });
      await view();
    });
  });

  describe('the new rules of the backend', () => {
    const FORBIDDEN = 'FORM.ISSUE.FORBIDDEN_CHARACTERS';
    const TOO_FAR = 'FORM.ISSUE.TOO_FAR';
    const farAppointment = (): VersionedEvent => ({
      item: anAppointment({ start: '2030-01-15T08:00:00.000Z', end: '2030-01-15T08:45:00.000Z' }),
      etag: '"v1"',
    });

    it('refuses < and > in the title and in the description of a new appointment', async () => {
      const page = await render();
      await page.toggle(CUT);
      await page.slots();
      await page.pick('09:30');
      await page.type(TITLE, 'Taglio <b>');
      await page.type(DESCRIPTION, 'a > b');
      await page.submit();
      expect(page.error(TITLE)).toBe(FORBIDDEN);
      expect(page.error(DESCRIPTION)).toBe(FORBIDDEN);
      backend().expectNone(CREATE_URL);
    });

    it('keeps a legacy title and description with the characters and does not send them', async () => {
      const legacy = anAppointment({ title: 'A<B', description: 'x>y' });
      const { slots, check, submit, error, control, view } = await render({ current: { item: legacy, etag: '"v1"' } });
      expect(control(TITLE).value).toBe('A<B');
      await slots(free('09:00'));
      await check(PAID, true);
      await submit();
      expect(error(TITLE)).toBe('');
      expect(error(DESCRIPTION)).toBe('');
      const request = backend().expectOne(PATCH_URL);
      expect(request.request.body).toEqual({ paid: true });
      request.flush({ data: legacy });
      await view();
    });

    it('refuses a new forbidden character when a legacy title is changed', async () => {
      const { slots, type, submit, error } = await render({
        current: { item: anAppointment({ title: 'A<B' }), etag: '"v1"' },
      });
      await slots(free('09:00'));
      await type(TITLE, 'C<D');
      await submit();
      expect(error(TITLE)).toBe(FORBIDDEN);
      backend().expectNone(PATCH_URL);
    });

    it('shows the 422 pattern of the backend (its refusal of markup and control characters) on the field', async () => {
      const page = await render({ current: { item: anAppointment(), etag: '"v1"' } });
      await page.slots(free('09:00'));
      await page.type(TITLE, 'Altro');
      await page.submit();
      backend()
        .expectOne(PATCH_URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'title', issue: 'pattern' }]), {
          status: 422,
          statusText: 'x',
        });
      await page.view();
      expect(page.error(TITLE)).toBe('FORM.ISSUE.PATTERN');
    });

    it('refuses a day more than 24 months from today but accepts the last one', async () => {
      const { control, type, view, error } = await render();
      await type(DATE, '2029-01-11');
      control(DATE).dispatchEvent(new Event('blur'));
      await view();
      expect(error(DATE)).toBe(TOO_FAR);
      await type(DATE, '2029-01-10');
      expect(error(DATE)).toBe('');
    });

    it('does not ask for the free times of a day beyond the horizon', async () => {
      const { toggle, view, type } = await render();
      await type(DATE, '2029-01-11');
      await toggle(CUT);
      await view();
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
    });

    it('lets a legacy day beyond the horizon stay while it is not changed, without asking the free times', async () => {
      const { control, view, error, type, submit } = await render({ current: farAppointment() });
      control(DATE).dispatchEvent(new Event('blur'));
      await view();
      vi.advanceTimersByTime(300);
      backend().expectNone(SLOTS_URL);
      expect(error(DATE)).toBe('');
      await type(TITLE, 'Altro');
      await submit();
      const request = backend().expectOne(PATCH_URL);
      expect(request.request.body).toEqual({ title: 'Altro' });
      request.flush({ data: farAppointment().item });
      await view();
    });

    it('maps the 422 of a day beyond the horizon on the day field', async () => {
      const page = await render({ current: farAppointment() });
      await page.type(TITLE, 'Altro');
      await page.submit();
      backend()
        .expectOne(PATCH_URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'date', issue: 'incorrect' }]), {
          status: 422,
          statusText: 'x',
        });
      await page.view();
      expect(page.error(DATE)).toBe(TOO_FAR);
      expect(page.failure()).toBeNull();
    });
  });

  describe('closing', () => {
    it('closes with the cancel button', async () => {
      const { button, view, closed, root } = await render();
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
    });
  });

  describe('touching the title', () => {
    it('marks the title as touched when the user leaves it', async () => {
      const { control, view } = await render();
      control(TITLE).dispatchEvent(new Event('blur'));
      await view();
      expect(control(TITLE).value).toBe('');
    });
  });
});
