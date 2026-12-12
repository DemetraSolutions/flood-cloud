import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeProfile, signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { AppointmentForm } from './appointment-form';
import { AppointmentMove } from './appointment-move';
import { CalendarMonth } from './calendar-month';
import { CalendarPage } from './calendar-page';
import { BlockDrop, CalendarTimeGrid } from './calendar-time-grid';
import { CalendarYear } from './calendar-year';
import { EventDetails } from './event-details';
import { EventForm } from './event-form';
import {
  CalendarEvent,
  CalendarEvents,
  CalendarOptions,
  viewStorageKey,
} from './calendar.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PLACE = '665f1c2e9b1d4a0012ab34b3';
const PLACE_2 = '665f1c2e9b1d4a0012ab34b4';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const E1 = '665f1c2e9b1d4a0012ab3401';
const E2 = '665f1c2e9b1d4a0012ab3402';
const E3 = '665f1c2e9b1d4a0012ab3403';
const E4 = '665f1c2e9b1d4a0012ab3404';
const BASE = `${API}/v1/groups/${GROUP}`;
const PLACES = `${BASE}/places`;
const COMPANIES = `${BASE}/companies`;
const OPTIONS_URL = `${BASE}/calendar/options`;
const EVENTS_URL = `${BASE}/calendar/events`;
const READ = ['calendar:read', 'places:read', 'companies:read', 'profile:read'];
const WRITE = [...READ, 'calendar:write'];
/** Wednesday the 9th of December 2026, 11:00 in Rome. */
const NOW = Date.parse('2026-12-09T10:00:00.000Z');
const USER_ID = fakeProfile().id;

const refs = (items: { id: string; name: string; companyId?: string; trashed?: boolean }[]) => ({
  data: items,
  page: { limit: 100, next: null },
});
const ONE_PLACE = [{ id: PLACE, name: 'Bar Centrale', companyId: COMPANY }];
const TWO_PLACES = [
  { id: PLACE, name: 'Bar Centrale', companyId: COMPANY },
  { id: PLACE_2, name: 'Pub Nord', companyId: COMPANY_2 },
];
const TWO_COMPANIES = [
  { id: COMPANY, name: 'Azienda Uno' },
  { id: COMPANY_2, name: 'Azienda Due' },
];

function options(overrides: Partial<CalendarOptions['appointment']> = {}): CalendarOptions {
  return {
    placeId: PLACE,
    timeZone: 'Europe/Rome',
    appointment: {
      stepMinutes: 30,
      type: 'bookable',
      maxContemporary: null,
      maxDaily: null,
      staffChoice: true,
      staffChoiceRequired: false,
      ...overrides,
    },
    services: [
      {
        productId: 's1',
        name: 'Piega',
        durationMinutes: 30,
        max: null,
        backgroundColor: '#112233',
        textColor: '#ffffff',
        staff: [
          { id: 'st1', name: 'Anna' },
          { id: 'st2', name: 'Bruno' },
        ],
      },
      {
        productId: 's2',
        name: 'Colore',
        durationMinutes: 30,
        max: null,
        backgroundColor: '#112233',
        textColor: '#ffffff',
        staff: [{ id: 'st1', name: 'Anna' }],
      },
    ],
  };
}

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: E1,
    kind: 'appointment',
    placeId: PLACE,
    title: 'Piega Rossi',
    description: '',
    // 10:00-11:00 in Rome.
    start: '2026-12-09T09:00:00.000Z',
    end: '2026-12-09T10:00:00.000Z',
    backgroundColor: '#1f7a4d',
    textColor: '#ffffff',
    stackable: false,
    paid: false,
    customer: null,
    services: [
      {
        productId: 's1',
        name: 'Piega',
        start: '2026-12-09T09:00:00.000Z',
        end: '2026-12-09T09:30:00.000Z',
        durationMinutes: 30,
        staff: { id: 'st1', name: 'Anna' },
        backgroundColor: '#112233',
        textColor: '#ffffff',
      },
    ],
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

/** Two services: Anna from 12:00 and nobody from 12:30 (Rome). */
const MULTI = event({
  id: E2,
  title: 'Piega e colore',
  start: '2026-12-09T11:00:00.000Z',
  end: '2026-12-09T12:00:00.000Z',
  services: [
    {
      ...event().services[0]!,
      start: '2026-12-09T11:00:00.000Z',
      end: '2026-12-09T11:30:00.000Z',
    },
    {
      ...event().services[0]!,
      productId: 's2',
      name: 'Colore',
      start: '2026-12-09T11:30:00.000Z',
      end: '2026-12-09T12:00:00.000Z',
      staff: null,
    },
  ],
});
const GENERIC = event({
  id: E3,
  kind: 'event',
  title: 'Inventario',
  start: '2026-12-10T08:00:00.000Z',
  end: '2026-12-10T09:00:00.000Z',
  services: [],
});
/** A service of a product the point of sale does not list any more. */
const ORPHAN = event({
  id: E4,
  title: 'Servizio dismesso',
  start: '2026-12-09T13:00:00.000Z',
  end: '2026-12-09T14:00:00.000Z',
  services: [
    {
      ...event().services[0]!,
      productId: 'gone',
      start: '2026-12-09T13:00:00.000Z',
      end: '2026-12-09T14:00:00.000Z',
    },
  ],
});
const EVENTS = [event(), MULTI, GENERIC, ORPHAN];

const eventsBody = (events: CalendarEvent[], truncated = false): { data: CalendarEvents } => ({
  data: { truncated, events },
});

interface Setup {
  query?: string;
  permissions?: string[];
  stored?: string;
}

async function render(setup: Setup = {}) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/calendar', component: CalendarPage },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  if (setup.stored !== undefined) {
    localStorage.setItem(viewStorageKey(USER_ID), setup.stored);
  }
  signIn({ role: 'SA', groupId: GROUP, permissions: setup.permissions ?? READ });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/calendar${setup.query ?? ''}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const search = () => new URL(router.url, 'http://x').searchParams;
  const answerLookups = async (places = ONE_PLACE, companies = TWO_COMPANIES) => {
    await view();
    for (const read of backend().match((r) => r.url === PLACES)) {
      read.flush(refs(places));
    }
    for (const read of backend().match((r) => r.url === COMPANIES)) {
      read.flush(refs(companies));
    }
    await view();
  };
  const optionsRequest = () => backend().expectOne((r) => r.url === OPTIONS_URL);
  const eventsRequest = () => backend().expectOne((r) => r.url === EVENTS_URL);
  const answerOptions = async (answer: CalendarOptions = options()) => {
    optionsRequest().flush({ data: answer });
    await view();
  };
  const answerEvents = async (events: CalendarEvent[] = EVENTS, truncated = false) => {
    eventsRequest().flush(eventsBody(events, truncated));
    await view();
  };
  /** Reads everything the page needs for the only point of sale. */
  const boot = async (
    events: CalendarEvent[] = EVENTS,
    answer: CalendarOptions = options(),
    places = ONE_PLACE,
  ) => {
    await answerLookups(places);
    await answerOptions(answer);
    if (!/view=year/.test(setup.query ?? '')) {
      await answerEvents(events);
    }
  };
  /** Answers any read of events still waiting. */
  const drainEvents = async () => {
    for (const read of backend().match((r) => r.url === EVENTS_URL)) {
      if (!read.cancelled) {
        read.flush(eventsBody([]));
      }
    }
    await view();
  };
  const component = <T>(type: new (...args: never[]) => T): T =>
    harness.fixture.debugElement.query(By.directive(type)).componentInstance as T;
  const has = (type: new (...args: never[]) => unknown) =>
    harness.fixture.debugElement.query(By.directive(type)) !== null;
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
    )!;
  const choose = async (label: string, value: string) => {
    const found = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    const control = root.querySelector<HTMLSelectElement>(`#${found.htmlFor}`)!;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const blocks = () => [...root.querySelectorAll<HTMLButtonElement>('button.block')];
  const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  return {
    harness,
    root,
    router,
    view,
    search,
    answerLookups,
    optionsRequest,
    eventsRequest,
    answerOptions,
    answerEvents,
    boot,
    drainEvents,
    component,
    has,
    button,
    choose,
    blocks,
    toasts,
    print,
  };
}

type Rendered = Awaited<ReturnType<typeof render>>;

/** A drop on a column of the grid: the block of an event and the column of a date or operator. */
function dropOn(grid: CalendarTimeGrid, id: string, column: number, minutes: number, key = id): BlockDrop {
  const columns = grid.columns();
  const block = columns
    .flatMap((candidate) => candidate.blocks)
    .find((candidate) => candidate.key === key)!;
  return { block, column: columns[column]!, minutes };
}

describe('CalendarPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
  });

  afterEach(() => {
    try {
      backend().verify();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
      localStorage.clear();
      document.body.replaceChildren();
    }
  });

  describe('places and options', () => {
    it('shows a loading state, then opens the only point of sale on the week of today', async () => {
      const page = await render();
      await page.view();

      expect(page.root.textContent).toContain('COMMON.LOADING');
      // Without the time zone of a point of sale the way around is not ready.
      expect(page.button('CALENDAR.NAV.NEXT.WEEK').disabled).toBe(true);

      await page.answerLookups();
      const read = page.optionsRequest();
      expect(read.request.method).toBe('GET');
      expect(read.request.params.get('placeId')).toBe(PLACE);
      read.flush({ data: options() });
      await page.view();
      const events = page.eventsRequest();
      expect(events.request.params.get('placeId')).toBe(PLACE);
      // The week of the 9th of December in Rome (UTC+1), Monday to Sunday.
      expect(events.request.params.get('from')).toBe('2026-12-06T23:00:00.000Z');
      expect(events.request.params.get('to')).toBe('2026-12-13T23:00:00.000Z');
      events.flush(eventsBody([event()]));
      await page.view();

      const label = page.root.querySelector('[role="grid"]')!.getAttribute('aria-label')!;
      expect(label).toContain('CALENDAR.GRID.LABEL');
      expect(label).toContain('"place":"Bar Centrale"');
      expect(label).toContain(JSON.stringify(page.root.querySelector('h2.period')!.textContent));
      expect(page.blocks()).toHaveLength(1);
      expect(page.button('CALENDAR.NAV.NEXT.WEEK').disabled).toBe(false);
      expect(page.root.querySelector('.view')!.getAttribute('aria-busy')).toBe('false');
      expect(page.root.querySelector('p.print-only')!.textContent).toContain('Bar Centrale');
      expect(page.root.querySelector('p[role="status"].visually-hidden')!.textContent).toContain(
        'CALENDAR.ANNOUNCE.PERIOD',
      );
      expect(page.root.querySelector('p[role="status"].visually-hidden')!.textContent).toContain(
        'CALENDAR.VIEW.week',
      );
    });

    it('asks to choose a point of sale when there are several and none is in the URL', async () => {
      const page = await render();
      await page.answerLookups(TWO_PLACES);

      expect(page.root.textContent).toContain('CALENDAR.CHOOSE_PLACE');
      expect(page.root.textContent).toContain('CALENDAR.CHOOSE_PLACE_MESSAGE');

      await page.choose('CALENDAR.TOOLBAR.PLACE', PLACE_2);
      expect(page.search().get('placeId')).toBe(PLACE_2);
      expect(page.optionsRequest().request.params.get('placeId')).toBe(PLACE_2);
      await page.choose('CALENDAR.TOOLBAR.PLACE', '');
      expect(page.search().get('placeId')).toBeNull();
    });

    it('takes the point of sale from the URL and ignores one that is not an identifier', async () => {
      const page = await render({ query: `?placeId=${PLACE_2}&view=day` });
      await page.answerLookups(TWO_PLACES);
      expect(page.optionsRequest().request.params.get('placeId')).toBe(PLACE_2);

      TestBed.resetTestingModule();
      const bad = await render({ query: '?placeId=not-an-id' });
      await bad.answerLookups(TWO_PLACES);
      expect(bad.root.textContent).toContain('CALENDAR.CHOOSE_PLACE');
    });

    it('hides the trashed points of sale', async () => {
      const page = await render();
      await page.answerLookups([
        { id: PLACE, name: 'Bar Centrale', companyId: COMPANY, trashed: false } as never,
        { id: PLACE_2, name: 'Pub chiuso', companyId: COMPANY, trashed: true } as never,
      ]);

      // Only one is left, so it is opened.
      expect(page.optionsRequest().request.params.get('placeId')).toBe(PLACE);
    });

    it('tells the user there is no point of sale to show', async () => {
      const page = await render();
      await page.answerLookups([]);

      expect(page.root.textContent).toContain('CALENDAR.NO_PLACES');
      expect(page.root.textContent).toContain('CALENDAR.NO_PLACES_MESSAGE');
    });

    it('shows a failure to read the points of sale, with the request id, and retries', async () => {
      const page = await render();
      await page.view();
      backend()
        .expectOne((r) => r.url === PLACES)
        .flush(errorBody('INTERNAL_ERROR'), {
          status: 500,
          statusText: 'x',
          headers: { 'X-Request-Id': 'req-9' },
        });
      backend()
        .expectOne((r) => r.url === COMPANIES)
        .flush(refs([]));
      await page.view();

      expect(page.root.textContent).toContain('CALENDAR.LOAD_ERROR');
      expect(page.root.textContent).toContain('ERRORS.REQUEST_ID {"requestId":"req-9"}');
      page.button('COMMON.RETRY').click();
      await page.view();
      backend()
        .expectOne((r) => r.url === PLACES)
        .flush(refs(ONE_PLACE));
      for (const read of backend().match((r) => r.url === COMPANIES)) {
        read.flush(refs([]));
      }
      await page.view();
      expect(page.optionsRequest().request.params.get('placeId')).toBe(PLACE);
    });

    it('says that the appointments function is off when the server refuses the options', async () => {
      const page = await render();
      await page.answerLookups();
      page
        .optionsRequest()
        .flush(errorBody('FEATURE_DISABLED'), { status: 403, statusText: 'Forbidden' });
      await page.view();

      expect(page.root.textContent).toContain('CALENDAR.FEATURE_OFF');
      expect(page.root.textContent).toContain('CALENDAR.FEATURE_OFF_MESSAGE');
      expect(page.root.querySelector('fc-calendar-time-grid')).toBeNull();
    });

    it('shows another failure of the options and reads them again on retry', async () => {
      const page = await render();
      await page.answerLookups();
      page
        .optionsRequest()
        .flush(errorBody('INTERNAL_ERROR'), {
          status: 500,
          statusText: 'x',
          headers: { 'X-Request-Id': 'req-10' },
        });
      await page.view();

      expect(page.root.textContent).toContain('CALENDAR.LOAD_ERROR');
      expect(page.root.textContent).toContain('"requestId":"req-10"');
      page.button('COMMON.RETRY').click();
      await page.view();
      await page.answerOptions();
      await page.answerEvents([]);
      expect(page.root.querySelector('fc-calendar-time-grid')).not.toBeNull();
    });
  });

  describe('companies', () => {
    it('lets the user narrow the points of sale to a company', async () => {
      const page = await render({ query: `?placeId=${PLACE_2}&view=day` });
      await page.answerLookups(TWO_PLACES);
      await page.answerOptions(options());
      await page.drainEvents();

      const company = page.root.querySelector('fc-select')!;
      expect(company.textContent).toContain('CALENDAR.TOOLBAR.COMPANY');
      await page.choose('CALENDAR.TOOLBAR.COMPANY', COMPANY);

      // The point of sale of the URL is dropped and the only one of the company is opened.
      expect(page.search().get('placeId')).toBeNull();
      expect(page.optionsRequest().request.params.get('placeId')).toBe(PLACE);
      await page.choose('CALENDAR.TOOLBAR.COMPANY', '');
      expect(page.root.textContent).toContain('CALENDAR.CHOOSE_PLACE');
    });

    it('does not read the companies without companies:read', async () => {
      const page = await render({ permissions: ['calendar:read', 'places:read'] });
      await page.view();

      expect(backend().match((r) => r.url === COMPANIES)).toHaveLength(0);
      backend()
        .expectOne((r) => r.url === PLACES)
        .flush(refs(TWO_PLACES));
      await page.view();
      expect(page.root.textContent).not.toContain('CALENDAR.TOOLBAR.COMPANY');
    });

    it('offers no company choice when there is only one company', async () => {
      const page = await render();
      await page.answerLookups(ONE_PLACE, [TWO_COMPANIES[0]!]);
      await page.answerOptions();
      await page.drainEvents();

      expect(page.root.textContent).not.toContain('CALENDAR.TOOLBAR.COMPANY');
    });
  });

  describe('events of the period', () => {
    it('shows the appointments and the generic events of the week with their details', async () => {
      const page = await render();
      await page.boot();

      expect(page.blocks()).toHaveLength(4);
      const labels = page.blocks().map((block) => block.getAttribute('aria-label'));
      expect(labels).toContain('CALENDAR.KIND.APPOINTMENT, 10:00 – 11:00, Piega Rossi');
      expect(labels).toContain('CALENDAR.KIND.EVENT, 09:00 – 10:00, Inventario');
      const headings = [...page.root.querySelectorAll('[role="columnheader"]')];
      expect(headings).toHaveLength(7);
    });

    it('warns when the interval has more items than the server lists', async () => {
      const page = await render();
      await page.answerLookups();
      await page.answerOptions();
      await page.answerEvents([event()], true);

      expect(page.root.querySelector('p.warning')!.textContent).toContain('CALENDAR.TRUNCATED');
    });

    it('shows a failure to read the events with a retry that reads only the events', async () => {
      const page = await render();
      await page.answerLookups();
      await page.answerOptions();
      page
        .eventsRequest()
        .flush(errorBody('INTERNAL_ERROR'), {
          status: 500,
          statusText: 'x',
          headers: { 'X-Request-Id': 'req-11' },
        });
      await page.view();

      expect(page.root.textContent).toContain('CALENDAR.EVENTS_ERROR');
      expect(page.root.textContent).toContain('"requestId":"req-11"');
      expect(page.root.querySelector('fc-calendar-time-grid')).toBeNull();
      page.button('COMMON.RETRY').click();
      await page.view();
      await page.answerEvents([event()]);
      expect(page.blocks()).toHaveLength(1);
    });

    it('keeps the previous events of the same point of sale while the next period loads', async () => {
      const page = await render();
      await page.answerLookups();
      await page.answerOptions();
      await page.answerEvents([event()], true);
      expect(page.root.querySelector('p.warning')).not.toBeNull();

      page.button('CALENDAR.NAV.NEXT.WEEK').click();
      await page.view();

      // The answer of the week before is still the one on screen.
      expect(page.root.querySelector('p.warning')).not.toBeNull();
      expect(page.root.querySelector('.view')!.getAttribute('aria-busy')).toBe('true');
      await page.answerEvents([]);
      expect(page.root.querySelector('p.warning')).toBeNull();
      expect(page.root.querySelector('.view')!.getAttribute('aria-busy')).toBe('false');
    });

    it('forgets the events of another point of sale', async () => {
      const page = await render({ query: `?placeId=${PLACE}` });
      await page.answerLookups(TWO_PLACES);
      await page.answerOptions();
      await page.answerEvents([event()]);
      expect(page.blocks()).toHaveLength(1);

      await page.choose('CALENDAR.TOOLBAR.PLACE', PLACE_2);
      await page.answerOptions({ ...options(), placeId: PLACE_2 });

      expect(page.blocks()).toHaveLength(0);
      await page.answerEvents([]);
    });
  });

  describe('views', () => {
    it('opens on the week by default and on the last view the user chose', async () => {
      const page = await render({ stored: 'month' });
      await page.boot();

      expect(page.has(CalendarMonth)).toBe(true);
      expect(page.has(CalendarTimeGrid)).toBe(false);
    });

    it('ignores a stored view that does not exist and an invalid date', async () => {
      const page = await render({ stored: 'decade', query: '?date=2026-02-30' });
      await page.boot();

      expect(page.has(CalendarTimeGrid)).toBe(true);
      expect(page.component(CalendarTimeGrid).columns()).toHaveLength(7);
      // The invalid day falls back to today in the zone of the point of sale.
      expect(page.root.querySelector('.col-head.today')).not.toBeNull();
      expect(page.root.querySelector('h2.period')!.textContent).toContain('2026');
    });

    it('prefers the view of the URL and remembers the one the user chooses', async () => {
      const page = await render({ query: '?view=day&date=2026-12-09', stored: 'month' });
      await page.boot();
      expect(page.component(CalendarTimeGrid).columns()).toHaveLength(1);
      expect(page.root.querySelector('h2.period')!.textContent).toMatch(/9 dicembre 2026|december 9, 2026/i);
      const day = page.root.querySelector('.views button[aria-pressed="true"]')!;
      expect(day.textContent?.trim()).toBe('CALENDAR.VIEW.day');

      page.button('CALENDAR.VIEW.month').click();
      await page.view();

      expect(localStorage.getItem(viewStorageKey(USER_ID))).toBe('month');
      expect(page.search().get('view')).toBe('month');
      await page.answerEvents([]);
      expect(page.has(CalendarMonth)).toBe(true);
    });

    it('reads the events of the day, the month and the staff view for the right interval', async () => {
      const day = await render({ query: '?view=day&date=2026-12-09' });
      await day.answerLookups();
      await day.answerOptions();
      const dayRequest = day.eventsRequest();
      expect(dayRequest.request.params.get('from')).toBe('2026-12-08T23:00:00.000Z');
      expect(dayRequest.request.params.get('to')).toBe('2026-12-09T23:00:00.000Z');
      dayRequest.flush(eventsBody([]));

      TestBed.resetTestingModule();
      const month = await render({ query: '?view=month&date=2026-12-09' });
      await month.answerLookups();
      await month.answerOptions();
      const monthRequest = month.eventsRequest();
      // From Monday the 30th of November to Sunday the 3rd of January.
      expect(monthRequest.request.params.get('from')).toBe('2026-11-29T23:00:00.000Z');
      expect(monthRequest.request.params.get('to')).toBe('2027-01-03T23:00:00.000Z');
      monthRequest.flush(eventsBody([]));
    });

    it('has no time grid columns outside the day, week and staff views', async () => {
      const page = await render({ query: '?view=month&date=2026-12-09' });
      await page.boot();

      // The month view never asks for them: this checks the guard of the computation itself.
      const instance = page.harness.routeDebugElement!.componentInstance as { columns(): unknown[] };
      expect(instance.columns()).toEqual([]);
    });

    it('has no month days outside the month view', async () => {
      const page = await render({ query: '?view=week&date=2026-12-09' });
      await page.boot();

      const instance = page.harness.routeDebugElement!.componentInstance as { monthDays(): Map<string, unknown> };
      expect(instance.monthDays().size).toBe(0);
    });

    it('does not read any event in the year view', async () => {
      const page = await render({ query: '?view=year&date=2026-12-09' });
      await page.boot();

      expect(page.has(CalendarYear)).toBe(true);
      expect(backend().match((r) => r.url === EVENTS_URL)).toHaveLength(0);
      expect(page.root.querySelector('h2.period')!.textContent).toBe('2026');
      // The month choice is not offered for a whole year.
      expect(page.root.textContent).not.toContain('CALENDAR.TOOLBAR.MONTH');
    });

    it('draws a column for each operator of the staff view, and one for who nobody is assigned to', async () => {
      const page = await render({ query: '?view=staff&date=2026-12-09' });
      await page.boot();

      const grid = page.component(CalendarTimeGrid);
      expect(grid.columns().map((column) => column.heading)).toEqual([
        'Anna',
        'Bruno',
        'CALENDAR.STAFF.UNASSIGNED',
      ]);
      expect(grid.columns().map((column) => column.staffId)).toEqual(['st1', 'st2', null]);
      expect(grid.columns().map((column) => column.key)).toEqual(['st1', 'st2', 'unassigned']);
    });

    it('marks the holidays and today in the week columns', async () => {
      const page = await render({ query: '?view=day&date=2026-12-08' });
      await page.boot([]);

      const column = page.component(CalendarTimeGrid).columns()[0]!;
      expect(column.subheading).toBe('CALENDAR.HOLIDAY.IMMACULATE');
      expect(column.today).toBe(false);

      TestBed.resetTestingModule();
      const today = await render({ query: '?view=day&date=2026-12-09' });
      await today.boot([]);
      expect(today.component(CalendarTimeGrid).columns()[0]!.subheading).toBeNull();
      expect(today.component(CalendarTimeGrid).columns()[0]!.today).toBe(true);
    });

    it('moves the line of now every minute', async () => {
      const page = await render({ query: '?view=day&date=2026-12-09' });
      await page.boot([]);
      const line = () => Number.parseFloat(page.root.querySelector<HTMLElement>('.now-line')!.style.top);
      // 11:00 in Rome.
      expect(line()).toBeCloseTo((660 / 1440) * 100, 3);

      vi.advanceTimersByTime(60_000);
      await page.view();

      expect(line()).toBeCloseTo((661 / 1440) * 100, 3);
    });

    it('stops the clock when the page is destroyed', async () => {
      const clear = vi.spyOn(globalThis, 'clearInterval');
      const page = await render();
      await page.boot();

      page.harness.fixture.destroy();

      expect(clear).toHaveBeenCalled();
    });
  });

  describe('the way around', () => {
    const urlDate = (page: Rendered) => page.search().get('date');

    it.each([
      ['week', 'WEEK', '2026-12-02', '2026-12-16'],
      ['day', 'DAY', '2026-12-08', '2026-12-10'],
      ['staff', 'DAY', '2026-12-08', '2026-12-10'],
      ['month', 'MONTH', '2026-11-09', '2027-01-09'],
      ['year', 'YEAR', '2025-12-09', '2027-12-09'],
    ])('steps back and forward in the %s view', async (view, unit, previous, next) => {
      const page = await render({ query: `?view=${view}&date=2026-12-09` });
      await page.boot();

      page.button(`CALENDAR.NAV.NEXT.${unit}`).click();
      await page.view();
      expect(urlDate(page)).toBe(next);
      await page.drainEvents();
      page.button(`CALENDAR.NAV.PREVIOUS.${unit}`).click();
      await page.view();
      await page.drainEvents();
      page.button(`CALENDAR.NAV.PREVIOUS.${unit}`).click();
      await page.view();
      expect(urlDate(page)).toBe(previous);
      await page.drainEvents();
    });

    it('goes back to today and keeps the other parameters of the URL', async () => {
      const page = await render({ query: `?view=day&date=2026-03-01&placeId=${PLACE}` });
      await page.boot();

      page.button('CALENDAR.TOOLBAR.TODAY').click();
      await page.view();

      expect(page.search().get('date')).toBe('2026-12-09');
      expect(page.search().get('view')).toBe('day');
      expect(page.search().get('placeId')).toBe(PLACE);
      await page.drainEvents();
    });

    it('goes to another month or year keeping the day when it exists', async () => {
      const page = await render({ query: '?view=week&date=2026-12-31' });
      await page.boot();

      await page.choose('CALENDAR.TOOLBAR.MONTH', '2');
      expect(page.search().get('date')).toBe('2026-02-28');
      await page.drainEvents();
      await page.choose('CALENDAR.TOOLBAR.YEAR', '2028');
      // From the 28th of February 2026, two years on.
      expect(page.search().get('date')).toBe('2028-02-28');
      await page.drainEvents();
    });

    it('opens the day of the month grid and its "+N altri"', async () => {
      const page = await render({ query: '?view=month&date=2026-12-09' });
      await page.boot([event(), MULTI, ORPHAN, GENERIC]);

      const number = page.root.querySelector<HTMLButtonElement>('[data-date="2026-12-10"]')!;
      number.click();
      await page.view();

      expect(page.search().get('view')).toBe('day');
      expect(page.search().get('date')).toBe('2026-12-10');
      await page.drainEvents();
    });

    it('opens the card of an item chosen in the month grid', async () => {
      const page = await render({ query: '?view=month&date=2026-12-09' });
      await page.boot([event()]);

      page.root.querySelector<HTMLButtonElement>('button.item')!.click();
      await page.view();
      backend().expectOne(`${EVENTS_URL}/${E1}`).flush({ data: event() });
      await page.view();

      expect(page.component(EventDetails).eventId()).toBe(E1);
      page.button('COMMON.CLOSE').click();
      await page.view();
    });

    it('opens the day or the month chosen in the year view', async () => {
      const page = await render({ query: '?view=year&date=2026-12-09' });
      await page.boot();

      page.root.querySelector<HTMLButtonElement>('[data-date="2026-03-17"]')!.click();
      await page.view();
      expect(page.search().get('view')).toBe('day');
      expect(page.search().get('date')).toBe('2026-03-17');
      await page.drainEvents();
      expect(page.has(CalendarYear)).toBe(false);

      page.button('CALENDAR.VIEW.year').click();
      await page.view();
      page.root.querySelectorAll<HTMLButtonElement>('h3 button')[4]!.click();
      await page.view();
      expect(page.search().get('view')).toBe('month');
      expect(page.search().get('date')).toBe('2026-05-01');
      await page.drainEvents();
    });
  });

  describe('permissions', () => {
    it('is read only without calendar:write', async () => {
      const page = await render();
      await page.boot();

      expect(page.root.querySelector('p.note')!.textContent).toContain('CALENDAR.READ_ONLY');
      expect(page.root.textContent).not.toContain('CALENDAR.NEW_EVENT');
      expect(page.root.textContent).not.toContain('CALENDAR.NEW_APPOINTMENT');
      expect(page.component(CalendarTimeGrid).canMove()).toBe(false);
      expect(page.root.querySelector('[draggable="true"]')).toBeNull();

      // An empty part of the grid or of the month does not start anything.
      page.component(CalendarTimeGrid).create.emit({ date: '2026-12-09', minutes: 600 });
      await page.view();
      expect(page.has(EventForm)).toBe(false);
    });

    it('offers to create and move with calendar:write when the point of sale has a step', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot();

      expect(page.root.querySelector('p.note')).toBeNull();
      expect(page.button('CALENDAR.NEW_EVENT')).toBeDefined();
      expect(page.button('CALENDAR.NEW_APPOINTMENT')).toBeDefined();
      expect(page.component(CalendarTimeGrid).canMove()).toBe(true);
      expect(page.root.querySelector('[draggable="true"]')).not.toBeNull();
    });

    it('cannot move appointments when the point of sale has no step', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot(EVENTS, options({ stepMinutes: null }));

      expect(page.component(CalendarTimeGrid).canMove()).toBe(false);
      expect(page.root.querySelector('[draggable="true"]')).toBeNull();
    });

    it('hides the new buttons until the options are read', async () => {
      const page = await render({ permissions: WRITE });
      await page.answerLookups();

      expect(page.root.textContent).not.toContain('CALENDAR.NEW_EVENT');
      await page.answerOptions();
      expect(page.root.textContent).toContain('CALENDAR.NEW_EVENT');
      await page.drainEvents();
    });
  });

  describe('dialogs', () => {
    const detailsUrl = (id: string) => `${EVENTS_URL}/${id}`;
    const openDetails = async (page: Rendered, id: string, item = event()) => {
      page.blocks()[0]!.click();
      await page.view();
      backend().expectOne(detailsUrl(id)).flush({ data: item }, { headers: { ETag: '"v1"' } });
      await page.view();
    };

    it('opens the card of an item and closes it', async () => {
      const page = await render();
      await page.boot([event()]);

      await openDetails(page, E1);
      expect(page.component(EventDetails).eventId()).toBe(E1);
      expect(page.component(EventDetails).options().placeId).toBe(PLACE);
      expect(page.component(EventDetails).canWrite()).toBe(false);

      page.button('COMMON.CLOSE').click();
      await page.view();
      expect(page.has(EventDetails)).toBe(false);
    });

    it('opens the booking form for an appointment from the card, with the version read', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot([event()]);
      await openDetails(page, E1);

      page.button('CALENDAR.DETAILS.EDIT').click();
      await page.view();

      expect(page.has(EventDetails)).toBe(false);
      const form = page.component(AppointmentForm);
      expect(form.current()).toEqual({ item: event(), etag: '"v1"' });
      expect(form.placeId()).toBe(PLACE);
      expect(form.today()).toBe('2026-12-09');
      form.closed.emit();
      await page.view();
      expect(page.has(AppointmentForm)).toBe(false);
    });

    it('opens the form of a generic event from its card', async () => {
      const page = await render({ permissions: WRITE, query: '?date=2026-12-10' });
      await page.boot([GENERIC]);
      await openDetails(page, E3, GENERIC);

      page.button('CALENDAR.DETAILS.EDIT').click();
      await page.view();

      const form = page.component(EventForm);
      expect(form.current()!.item.id).toBe(E3);
      expect(form.timeZone()).toBe('Europe/Rome');
      expect(form.initialDate()).toBe('2026-12-10');
      expect(form.initialTime()).toBe('09:00');
      form.closed.emit();
      await page.view();
      expect(page.has(EventForm)).toBe(false);
    });

    it('opens the quick move of an appointment from its card', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot([event()]);
      await openDetails(page, E1);

      page.button('CALENDAR.DETAILS.MOVE').click();
      await page.view();
      backend().expectOne(detailsUrl(E1)).flush({ data: event() });
      await page.view();

      const move = page.component(AppointmentMove);
      expect(move.eventId()).toBe(E1);
      expect(move.target()).toBeNull();
      move.closed.emit();
      await page.view();
      expect(page.has(AppointmentMove)).toBe(false);
    });

    it('deletes an item after a confirmation, reads the events again and says so', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot([event()]);
      await openDetails(page, E1);

      page.button('CALENDAR.DETAILS.DELETE').click();
      await page.view();
      page.button('CALENDAR.DELETE.CONFIRM').click();
      await page.view();
      const request = backend().expectOne(detailsUrl(E1));
      expect(request.request.method).toBe('DELETE');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await page.view();

      expect(page.has(EventDetails)).toBe(false);
      expect(page.toasts()).toEqual(['CALENDAR.DELETE.DONE']);
      await page.answerEvents([]);
      expect(page.blocks()).toHaveLength(0);
    });

    it('opens a new generic event from the button, on the day on screen at nine', async () => {
      const page = await render({ permissions: WRITE, query: '?date=2026-12-10' });
      await page.boot([]);

      page.button('CALENDAR.NEW_EVENT').click();
      await page.view();

      const form = page.component(EventForm);
      expect(form.current()).toBeNull();
      expect(form.initialDate()).toBe('2026-12-10');
      expect(form.initialTime()).toBe('09:00');
      expect(form.placeId()).toBe(PLACE);
      form.saved.emit({ item: GENERIC, etag: null });
      await page.view();
      expect(page.has(EventForm)).toBe(false);
      expect(page.toasts()).toEqual(['CALENDAR.EVENT.CREATED']);
      await page.answerEvents([GENERIC]);
      expect(page.blocks()).toHaveLength(1);
    });

    it('opens a new generic event at the time of an empty cell of the grid', async () => {
      const page = await render({ permissions: WRITE, query: '?view=day&date=2026-12-09' });
      await page.boot([]);

      page.component(CalendarTimeGrid).create.emit({ date: '2026-12-09', minutes: 630 });
      await page.view();

      const form = page.component(EventForm);
      expect(form.initialDate()).toBe('2026-12-09');
      expect(form.initialTime()).toBe('10:30');
      form.closed.emit();
      await page.view();
    });

    it('opens a new generic event on an empty day of the month grid', async () => {
      const page = await render({ permissions: WRITE, query: '?view=month&date=2026-12-09' });
      await page.boot([]);

      page.component(CalendarMonth).create.emit('2026-12-15');
      await page.view();

      expect(page.component(EventForm).initialDate()).toBe('2026-12-15');
      expect(page.component(EventForm).initialTime()).toBe('09:00');
      page.component(EventForm).closed.emit();
      await page.view();

      // The same click without calendar:write does nothing.
      TestBed.resetTestingModule();
      const readOnly = await render({ query: '?view=month&date=2026-12-09' });
      await readOnly.boot([]);
      readOnly.component(CalendarMonth).create.emit('2026-12-15');
      await readOnly.view();
      expect(readOnly.has(EventForm)).toBe(false);
    });

    it('opens the booking form of a new appointment and says it was booked', async () => {
      const page = await render({ permissions: WRITE, query: '?date=2026-12-10' });
      await page.boot([]);

      page.button('CALENDAR.NEW_APPOINTMENT').click();
      await page.view();

      const form = page.component(AppointmentForm);
      expect(form.current()).toBeNull();
      expect(form.initialDate()).toBe('2026-12-10');
      expect(form.today()).toBe('2026-12-09');
      form.saved.emit({ item: event(), etag: null });
      await page.view();
      expect(page.has(AppointmentForm)).toBe(false);
      expect(page.toasts()).toEqual(['CALENDAR.APPOINTMENT.BOOKED']);
      await page.answerEvents([event()]);
    });

    it('says an appointment or an event was saved, and an appointment moved', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot([event(), GENERIC]);

      page.blocks()[0]!.click();
      await page.view();
      backend().expectOne(detailsUrl(E1)).flush({ data: event() });
      await page.view();
      page.button('CALENDAR.DETAILS.EDIT').click();
      await page.view();
      page.component(AppointmentForm).saved.emit({ item: event(), etag: null });
      await page.view();
      await page.answerEvents([event(), GENERIC]);

      page.blocks()[1]!.click();
      await page.view();
      backend().expectOne(detailsUrl(E3)).flush({ data: GENERIC });
      await page.view();
      page.button('CALENDAR.DETAILS.EDIT').click();
      await page.view();
      page.component(EventForm).saved.emit({ item: GENERIC, etag: null });
      await page.view();
      await page.answerEvents([event(), GENERIC]);

      page.blocks()[0]!.click();
      await page.view();
      backend().expectOne(detailsUrl(E1)).flush({ data: event() });
      await page.view();
      page.button('CALENDAR.DETAILS.MOVE').click();
      await page.view();
      backend().expectOne(detailsUrl(E1)).flush({ data: event() });
      await page.view();
      page.component(AppointmentMove).moved.emit({ item: event(), etag: null });
      await page.view();
      await page.answerEvents([event(), GENERIC]);

      expect(page.toasts()).toEqual([
        'CALENDAR.APPOINTMENT.SAVED',
        'CALENDAR.EVENT.SAVED',
        'CALENDAR.MOVE.DONE',
      ]);
    });

    it('reads the card again when the item was changed by someone else', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot([event(), GENERIC]);
      await openDetails(page, E1);
      page.button('CALENDAR.DETAILS.EDIT').click();
      await page.view();

      page.component(AppointmentForm).stale.emit();
      await page.view();

      expect(page.has(AppointmentForm)).toBe(false);
      expect(page.component(EventDetails).eventId()).toBe(E1);
      backend().expectOne(detailsUrl(E1)).flush({ data: event() });
      await page.answerEvents([event(), GENERIC]);

      page.button('COMMON.CLOSE').click();
      await page.view();
      page.blocks()[1]!.click();
      await page.view();
      backend().expectOne(detailsUrl(E3)).flush({ data: GENERIC });
      await page.view();
      page.button('CALENDAR.DETAILS.EDIT').click();
      await page.view();
      page.component(EventForm).stale.emit();
      await page.view();
      expect(page.component(EventDetails).eventId()).toBe(E3);
      backend().expectOne(detailsUrl(E3)).flush({ data: GENERIC });
      await page.answerEvents([event(), GENERIC]);
    });

    it('prints the calendar as it is on screen', async () => {
      const page = await render();
      await page.boot([]);

      page.button('CALENDAR.PRINT_VIEW').click();

      expect(page.print).toHaveBeenCalledTimes(1);
    });
  });

  describe('moving by drag and drop', () => {
    const moveUrl = (id: string) => `${EVENTS_URL}/${id}`;
    const answerMove = async (page: Rendered, id: string) => {
      backend().expectOne(moveUrl(id)).flush({ data: event() });
      await page.view();
    };

    it('opens the move dialog with the day and time the appointment was dropped on', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot();
      const grid = page.component(CalendarTimeGrid);

      // Friday the 11th at 15:30.
      grid.drop.emit(dropOn(grid, E1, 4, 930));
      await page.view();
      await answerMove(page, E1);

      const move = page.component(AppointmentMove);
      expect(move.eventId()).toBe(E1);
      expect(move.target()).toEqual({ date: '2026-12-11', time: '15:30' });
      move.closed.emit();
      await page.view();
    });

    it('does not open the move dialog for a day more than 24 months from today and says why', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot();
      const grid = page.component(CalendarTimeGrid);
      const drop = dropOn(grid, E1, 4, 930);

      grid.drop.emit({ ...drop, column: { ...drop.column, date: '2028-12-10' } });
      await page.view();
      expect(page.has(AppointmentMove)).toBe(false);
      expect(page.toasts()).toEqual(['FORM.ISSUE.TOO_FAR']);

      grid.drop.emit({ ...drop, column: { ...drop.column, date: '2028-12-09' } });
      await page.view();
      await answerMove(page, E1);
      expect(page.component(AppointmentMove).target()).toEqual({ date: '2028-12-09', time: '15:30' });
      page.component(AppointmentMove).closed.emit();
      await page.view();
    });

    it('does not move a generic event', async () => {
      const page = await render({ permissions: WRITE });
      await page.boot();
      const grid = page.component(CalendarTimeGrid);

      grid.drop.emit(dropOn(grid, E3, 4, 930));
      await page.view();

      expect(page.has(AppointmentMove)).toBe(false);
      expect(page.toasts()).toEqual([]);
    });

    describe('in the staff view', () => {
      const staff = async () => {
        const page = await render({ permissions: WRITE, query: '?view=staff&date=2026-12-09' });
        await page.boot();
        return { page, grid: page.component(CalendarTimeGrid) };
      };

      it('changes the operator of a single-service appointment to one that does the service', async () => {
        const { page, grid } = await staff();

        grid.drop.emit(dropOn(grid, E1, 1, 600, `${E1}:0`));
        await page.view();
        await answerMove(page, E1);

        expect(page.component(AppointmentMove).target()).toEqual({
          date: '2026-12-09',
          time: '10:00',
          staffId: 'st2',
        });
        expect(page.toasts()).toEqual([]);
        page.component(AppointmentMove).closed.emit();
        await page.view();
      });

      it('keeps the operator when the column is the one of the same operator', async () => {
        const { page, grid } = await staff();

        grid.drop.emit(dropOn(grid, E1, 0, 660, `${E1}:0`));
        await page.view();
        await answerMove(page, E1);

        expect(page.component(AppointmentMove).target()).toEqual({ date: '2026-12-09', time: '11:00' });
        page.component(AppointmentMove).closed.emit();
        await page.view();
      });

      it('moves a later service by the time it starts after its appointment', async () => {
        const { page, grid } = await staff();

        // The second service has no operator and sits in the last column, 30 minutes after the start.
        grid.drop.emit(dropOn(grid, E2, 2, 720, `${E2}:1`));
        await page.view();
        await answerMove(page, E2);

        expect(page.component(AppointmentMove).target()).toEqual({ date: '2026-12-09', time: '11:30' });
        page.component(AppointmentMove).closed.emit();
        await page.view();
      });

      it.each([
        ['an operator with several services', E2, `${E2}:0`, 1],
        ['the column of nobody', E1, `${E1}:0`, 2],
        ['an operator that does not do the service', E1, `${E1}:0`, 3],
        ['a service the point of sale no longer lists', E4, `${E4}:0`, 1],
      ])('refuses to hand over to %s', async (_name, id, key, column) => {
        const { page, grid } = await staff();
        const drop = dropOn(grid, id, 1, 600, key);
        const target =
          column === 3
            ? { ...drop, column: { ...drop.column, key: 'st9', staffId: 'st9' } }
            : { ...drop, column: grid.columns()[column]! };

        grid.drop.emit(target);
        await page.view();

        expect(page.has(AppointmentMove)).toBe(false);
        expect(page.toasts()).toEqual(['CALENDAR.MOVE.STAFF_NOT_ALLOWED']);
      });
    });
  });
});
