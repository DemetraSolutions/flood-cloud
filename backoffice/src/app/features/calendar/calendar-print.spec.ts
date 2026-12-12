import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { CalendarPrint } from './calendar-print';
import { CalendarCustomer, CalendarEvent, CalendarOptions } from './calendar.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PLACE = '665f1c2e9b1d4a0012ab34b3';
const EVENT = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}/calendar`;
const EVENT_URL = `${BASE}/events/${EVENT}`;
const OPTIONS_URL = `${BASE}/options`;

const CUSTOMER: CalendarCustomer = {
  id: '665f1c2e9b1d4a0012ab3501',
  name: 'Mario',
  surname: 'Rossi',
  telephone: '+39 333 1234567',
  email: 'mario.rossi@example.com',
};

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: EVENT,
    kind: 'appointment',
    placeId: PLACE,
    title: 'Piega <b>e colore</b>',
    description: 'Cliente allergica\nal nichel',
    // 00:30 on the 10th in Rome, while it is still the 9th in UTC.
    start: '2026-12-09T23:30:00.000Z',
    end: '2026-12-10T00:30:00.000Z',
    backgroundColor: '#1f7a4d',
    textColor: '#ffffff',
    stackable: false,
    paid: true,
    customer: CUSTOMER,
    services: [
      {
        productId: 's1',
        name: 'Piega',
        start: '2026-12-09T23:30:00.000Z',
        end: '2026-12-10T00:00:00.000Z',
        durationMinutes: 30,
        staff: { id: 'st1', name: 'Anna' },
        backgroundColor: '#112233',
        textColor: '#ffffff',
      },
      {
        productId: 's2',
        name: 'Colore',
        start: '2026-12-10T00:00:00.000Z',
        end: '2026-12-10T00:30:00.000Z',
        durationMinutes: 30,
        staff: null,
        backgroundColor: '#112233',
        textColor: '#ffffff',
      },
    ],
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

const OPTIONS: CalendarOptions = {
  placeId: PLACE,
  timeZone: 'Europe/Rome',
  appointment: {
    stepMinutes: 30,
    type: 'bookable',
    maxContemporary: null,
    maxDaily: null,
    staffChoice: true,
    staffChoiceRequired: false,
  },
  services: [],
};

async function render() {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/calendar/print/:eventId', component: CalendarPrint },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions: ['calendar:read'] });
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/calendar/print/${EVENT}`);
  const root = harness.routeNativeElement as HTMLElement;
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const printButton = () =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'CALENDAR.PRINT.PRINT',
    )!;
  const back = () => root.querySelector<HTMLAnchorElement>('a')!;
  return { harness, root, view, print, printButton, back };
}

describe('CalendarPrint', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prints the sheet of an appointment in the time zone of its point of sale', async () => {
    const page = await render();
    await page.view();

    // Until it is read, there is nothing to print and the way back has no day to go to.
    expect(page.root.textContent).toContain('COMMON.LOADING');
    expect(page.printButton().disabled).toBe(true);
    expect(page.back().getAttribute('href')).toBe(`/groups/${GROUP}/calendar`);

    const request = backend().expectOne(EVENT_URL);
    expect(request.request.method).toBe('GET');
    request.flush({ data: event() });
    await page.view();
    // The options are asked for the point of sale of the event.
    const options = backend().expectOne((req) => req.url === OPTIONS_URL);
    expect(options.request.method).toBe('GET');
    expect(options.request.params.get('placeId')).toBe(PLACE);
    options.flush({ data: OPTIONS });
    await page.view();

    const sheet = page.root.querySelector('article.sheet')!;
    // The title is text, never markup.
    expect(sheet.querySelector('h1')!.textContent).toBe('Piega <b>e colore</b>');
    expect(sheet.querySelector('b')).toBeNull();
    expect(sheet.querySelector('h2')!.textContent).toMatch(/10\/12\/2026, 00:30/);
    const customer = sheet.querySelector('.customer')!;
    expect(customer.textContent).toContain('Rossi Mario');
    expect(customer.textContent).toContain('+39 333 1234567');
    expect(customer.textContent).toContain('mario.rossi@example.com');
    expect(sheet.querySelector('.paid')!.textContent).toBe('CALENDAR.PRINT.PAID');
    expect(sheet.querySelector('.description')!.textContent).toBe('Cliente allergica\nal nichel');
    const services = [...sheet.querySelectorAll('li')].map((item) => item.textContent?.replace(/\s+/g, ' ').trim());
    expect(services).toEqual(['Piega - Anna', 'Colore']);
    // The way back opens the day of the appointment in the zone of the point of sale.
    const href = new URL(page.back().getAttribute('href')!, 'http://x');
    expect(href.pathname).toBe(`/groups/${GROUP}/calendar`);
    expect(Object.fromEntries(href.searchParams)).toEqual({
      placeId: PLACE,
      view: 'day',
      date: '2026-12-10',
    });

    page.printButton().click();
    expect(page.print).toHaveBeenCalledTimes(1);
    backend().verify();
  });

  it('leaves out what an appointment does not have', async () => {
    const page = await render();
    await page.view();
    backend().expectOne(EVENT_URL).flush({
      data: event({
        paid: false,
        description: '',
        services: [],
        customer: { ...CUSTOMER, email: '' },
      }),
    });
    await page.view();
    backend().expectOne((req) => req.url === OPTIONS_URL).flush({ data: OPTIONS });
    await page.view();

    const sheet = page.root.querySelector('article.sheet')!;
    expect(sheet.querySelector('.paid')).toBeNull();
    expect(sheet.querySelector('.description')).toBeNull();
    expect(sheet.querySelector('ul')).toBeNull();
    expect(sheet.querySelector('.customer')!.textContent).toContain('+39 333 1234567');
    expect(sheet.querySelector('.customer')!.textContent).not.toContain('@');
  });

  it('shows a customer with an e-mail only, and no customer at all', async () => {
    const page = await render();
    await page.view();
    backend()
      .expectOne(EVENT_URL)
      .flush({ data: event({ customer: { ...CUSTOMER, telephone: '' } }) });
    await page.view();
    backend().expectOne((req) => req.url === OPTIONS_URL).flush({ data: OPTIONS });
    await page.view();
    const customer = page.root.querySelector('.customer')!;
    expect(customer.textContent).toContain('mario.rossi@example.com');
    expect(customer.textContent).not.toContain('+39');

    TestBed.resetTestingModule();
    const generic = await render();
    await generic.view();
    backend().expectOne(EVENT_URL).flush({ data: event({ kind: 'event', customer: null }) });
    await generic.view();
    backend().expectOne((req) => req.url === OPTIONS_URL).flush({ data: OPTIONS });
    await generic.view();
    expect(generic.root.querySelector('.customer')).toBeNull();
    expect(generic.root.querySelector('article.sheet')).not.toBeNull();
  });

  it('says why it cannot load the appointment and retries both reads', async () => {
    const page = await render();
    await page.view();
    backend()
      .expectOne(EVENT_URL)
      .flush(errorBody('NOT_FOUND'), {
        status: 404,
        statusText: 'Not Found',
        headers: { 'X-Request-Id': 'req-77' },
      });
    await page.view();

    expect(page.root.querySelector('article.sheet')).toBeNull();
    expect(page.root.textContent).toContain('CALENDAR.PRINT.LOAD_ERROR');
    expect(page.root.textContent).toContain('ERRORS.REQUEST_ID {"requestId":"req-77"}');
    expect(page.printButton().disabled).toBe(true);

    const retry = [...page.root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'COMMON.RETRY',
    )!;
    retry.click();
    await page.view();
    backend().expectOne(EVENT_URL).flush({ data: event() });
    await page.view();
    backend().expectOne((req) => req.url === OPTIONS_URL).flush({ data: OPTIONS });
    await page.view();

    expect(page.root.querySelector('article.sheet')).not.toBeNull();
    expect(page.root.textContent).not.toContain('CALENDAR.PRINT.LOAD_ERROR');
  });

  it('reports a failure of the options as well, with the slow message of a busy server', async () => {
    const page = await render();
    await page.view();
    backend().expectOne(EVENT_URL).flush({ data: event() });
    await page.view();
    backend()
      .expectOne((req) => req.url === OPTIONS_URL)
      .flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'Service Unavailable' });
    await page.view();

    expect(page.root.querySelector('article.sheet')).toBeNull();
    expect(page.root.textContent).toContain('CALENDAR.PRINT.LOAD_ERROR');
    expect(page.root.textContent).toContain('CALENDAR.TOO_SLOW');
  });
});
