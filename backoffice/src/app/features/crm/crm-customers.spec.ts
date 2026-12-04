import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EMPTY } from 'rxjs';
import { API, backend, failStream } from '../../../testing/api';
import {
  CRM_CUSTOMER,
  CRM_GROUP,
  CRM_AUTO_TAG,
  CRM_PLACE,
  CRM_SEGMENT,
  CRM_TAG,
  crmAutoTag,
  crmCatalog,
  crmCustomers,
  crmMeta,
  crmRow,
  crmSegment,
  crmTag,
  crmUrl,
  openCrm,
  squash,
  crmGuide,
  guideButton,
} from '../../../testing/crm';
import { findControl } from '../../../testing/forms';
import { answerGuides, statsStreamText } from '../../../testing/stats';
import { StatsExportApi } from '../stats/stats-export-api';
import { Guide } from '../stats/stats-guides';
import { CrmSegmentDefinition, CrmTag } from './crm-definitions.types';
import { CrmCustomersAnswer } from './crm.types';

const BASE = `/groups/${CRM_GROUP}/crm/customers`;
const STREAM = 'customers/stream';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';
const SECOND = '665f1c2e9b1d4a0012ab349a';
const THIRD = '665f1c2e9b1d4a0012ab349b';

async function open(
  url = BASE,
  options: {
    answer?: CrmCustomersAnswer | null;
    permissions?: string[];
    definitions?: { tags?: CrmTag[]; segments?: CrmSegmentDefinition[] };
    guides?: Guide[];
  } = {},
) {
  const download = vi.fn(() => EMPTY);
  const page = await openCrm(url, {
    permissions: options.permissions ?? ['crm:read', 'contacts:read'],
    definitions: options.definitions,
    guides: options.guides,
    providers: [{ provide: StatsExportApi, useValue: { download } }],
  });
  if (options.answer !== null) {
    await page.answer(STREAM, options.answer ?? crmCustomers());
  }
  const fixture = page.harness.fixture;
  /** Types in a labelled field and lets the page follow, without waiting for any timer. */
  const type = (label: string, value: string) => {
    const control = findControl(fixture, label);
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
    fixture.detectChanges();
    TestBed.tick();
  };
  /** Lets the pause of the typed filters go by with the fake clock, then back to the real one. */
  const pause = async () => {
    await vi.advanceTimersByTimeAsync(300);
    vi.useRealTimers();
    await page.settle();
  };
  const body = (sent = page.request(STREAM)) => sent.request.body as Record<string, unknown>;
  const rows = () =>
    [...page.root.querySelectorAll('fc-data-table tbody tr')].map((row) =>
      [...row.children].map((cell) => squash(cell)),
    );
  const headers = () =>
    [...page.root.querySelectorAll('fc-data-table thead th')].map((th) => squash(th));
  const button = (text: string) =>
    [...page.root.querySelectorAll('button')].find((b) => squash(b) === text)!;
  /** Answers the pending request, checking its body (and what it must not carry). */
  const next = async (answer: CrmCustomersAnswer, expected: object = {}, absent: string[] = []) => {
    const sent = page.request(STREAM);
    expect(sent.request.body).toMatchObject(expected);
    for (const name of absent) {
      expect(sent.request.body).not.toHaveProperty(name);
    }
    sent.flush(statsStreamText(answer as never));
    await page.settle();
  };
  return { ...page, download, type, pause, body, rows, headers, button, next, fixture };
}

/** The checkbox with this label. */
const checkbox = (fixture: ComponentFixture<unknown>, label: string) =>
  findControl(fixture, label) as HTMLInputElement;

/** Answers the definitions the CRM reads again when the group in the URL changes. */
function flushOtherDefinitions(lists: { tags?: CrmTag[]; segments?: CrmSegmentDefinition[] } = {}) {
  const answers: Record<string, unknown> = {
    'rule-catalog': crmCatalog(),
    tags: lists.tags ?? [],
    segments: lists.segments ?? [],
  };
  for (const [path, data] of Object.entries(answers)) {
    backend()
      .match(crmUrl(path, OTHER_GROUP))
      .forEach((request) => request.flush({ data }));
  }
}

/** A page of the directory with a further page behind it. */
const pageWith = (cursor: string | null, id: string = SECOND, name = 'Anna Bianchi') =>
  crmCustomers([crmRow({ id, name })], {
    page: { limit: 50, hasMore: cursor !== null, nextCursor: cursor },
  });

describe('CrmCustomers', () => {
  afterEach(() => {
    vi.useRealTimers();
    answerGuides();
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('puts the info button of its guide next to the note of the window, when the server has it', async () => {
    const { root } = await open(BASE, { guides: [crmGuide('crm.customerList')] });
    expect(guideButton(root.querySelector('.notes .heading')!)).toBe(
      'STATS.GUIDE.READ {"title":"crm.customerList"}',
    );
  });

  describe('request', () => {
    it('sends the period and the stores of the filters, never the hours, with the default sort and limit', async () => {
      const { request } = await open(
        `${BASE}?period=lastWeek&places=${CRM_PLACE}&fromTime=08:00&toTime=20:00`,
        { answer: null },
      );
      const sent = request(STREAM);
      expect(sent.request.method).toBe('POST');
      expect(sent.request.headers.get('Authorization')).toBeNull();
      expect(sent.request.body).toEqual({
        period: 'lastWeek',
        places: [CRM_PLACE],
        sort: 'name',
        limit: 50,
      });
      sent.flush('');
    });

    it('sends the days of a custom period, and nothing while the period is not valid', async () => {
      const { request } = await open(`${BASE}?from=2026-10-01&to=2026-10-31`, { answer: null });
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({
        from: '2026-10-01',
        to: '2026-10-31',
        sort: 'name',
        limit: 50,
      });
      sent.flush('');
    });

    it('sends nothing while the custom period is not valid', async () => {
      await open(`${BASE}?from=2026-10-31&to=2026-10-01`, { answer: null });
      backend().expectNone(crmUrl(STREAM));
    });

    it('does not submit the search form: Enter in a field reloads nothing', async () => {
      const { root } = await open();
      const submit = new Event('submit', { cancelable: true });
      root.querySelector('form[role=search]')!.dispatchEvent(submit);
      expect(submit.defaultPrevented).toBe(true);
    });

    it('reads the filters of the URL: status, segment, card and the six numbers', async () => {
      const { request } = await open(
        `${BASE}?status=dormant&segment=atRisk&hasCard=yes&minVisits=2&maxVisits=10&minRevenue=100.5&maxRevenue=500&minDaysSinceLastVisit=5&maxDaysSinceLastVisit=90`,
        { answer: null },
      );
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({
        period: 'thisMonth',
        filters: {
          status: 'dormant',
          segment: 'atRisk',
          hasCard: true,
          minVisits: 2,
          maxVisits: 10,
          minRevenue: 100.5,
          maxRevenue: 500,
          minDaysSinceLastVisit: 5,
          maxDaysSinceLastVisit: 90,
        },
        sort: 'name',
        limit: 50,
      });
      sent.flush('');
    });

    it('reads "no card" as false', async () => {
      const { request } = await open(`${BASE}?hasCard=no`, { answer: null });
      const sent = request(STREAM);
      expect((sent.request.body as { filters: object }).filters).toEqual({ hasCard: false });
      sent.flush('');
    });

    it('ignores the card filter for who may not read contacts, and a value that is not yes or no', async () => {
      const without = await open(`${BASE}?hasCard=yes`, {
        answer: null,
        permissions: ['crm:read'],
      });
      const sent = without.request(STREAM);
      expect(sent.request.body).not.toHaveProperty('filters');
      expect(without.root.querySelector('fc-select')).not.toBeNull();
      expect([...without.root.querySelectorAll('label')].map((l) => squash(l))).not.toContain(
        'CRM.CUSTOMERS.FILTER.CARD',
      );
      sent.flush('');
    });

    it('ignores a card filter that is not yes or no', async () => {
      const { request } = await open(`${BASE}?hasCard=maybe`, { answer: null });
      const sent = request(STREAM);
      expect(sent.request.body).not.toHaveProperty('filters');
      sent.flush('');
    });

    it('ignores the filters that are not valid: unknown status or segment and numbers the server would refuse', async () => {
      const { request } = await open(
        `${BASE}?status=gone&segment=kings&minVisits=abc&maxVisits=2.5&minRevenue=-3&maxRevenue=1.234&minDaysSinceLastVisit=&maxDaysSinceLastVisit=${'9'.repeat(13)}`,
        { answer: null },
      );
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({ period: 'thisMonth', sort: 'name', limit: 50 });
      sent.flush('');
    });

    it('trims the numbers of the URL', async () => {
      const { request } = await open(`${BASE}?minVisits=%203%20&minRevenue=0.5`, {
        answer: null,
      });
      const sent = request(STREAM);
      expect((sent.request.body as { filters: object }).filters).toEqual({
        minVisits: 3,
        minRevenue: 0.5,
      });
      sent.flush('');
    });

    it('reads the sort, its direction and the page size of the URL', async () => {
      const { request } = await open(`${BASE}?sort=revenue&direction=asc&limit=100`, {
        answer: null,
      });
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({
        period: 'thisMonth',
        sort: 'revenue',
        direction: 'asc',
        limit: 100,
      });
      sent.flush('');
    });

    it('ignores a sort, a direction or a page size that is not allowed', async () => {
      const { request } = await open(`${BASE}?sort=password&direction=sideways&limit=7`, {
        answer: null,
      });
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({ period: 'thisMonth', sort: 'name', limit: 50 });
      sent.flush('');
    });
  });

  describe('table', () => {
    it('shows a skeleton while there is no answer yet', async () => {
      const { root, request } = await open(BASE, { answer: null });
      expect(root.querySelector('fc-data-table fc-skeleton')).not.toBeNull();
      request(STREAM).flush('');
    });

    it('shows the customers with status, segment, visits, revenue, ticket, last visit and days since it', async () => {
      const { headers, rows } = await open(BASE, {
        answer: crmCustomers([
          crmRow(),
          crmRow({
            id: SECOND,
            name: null,
            status: 'dormant',
            segment: 'lost',
            visits: 1,
            revenue: 20,
            averageTicket: 20,
            lastVisit: '2026-01-05',
            daysSinceLastVisit: 329,
          }),
        ]),
      });
      expect(headers()).toEqual([
        'CRM.CUSTOMERS.COLUMN.NAME',
        'CRM.CUSTOMERS.COLUMN.STATUS',
        'CRM.CUSTOMERS.COLUMN.SEGMENT',
        'CRM.CUSTOMERS.COLUMN.VISITS',
        'CRM.CUSTOMERS.COLUMN.REVENUE',
        'CRM.CUSTOMERS.COLUMN.AVERAGE_TICKET',
        'CRM.CUSTOMERS.COLUMN.LAST_VISIT',
        'CRM.CUSTOMERS.COLUMN.DAYS_SINCE',
      ]);
      expect(rows()).toEqual([
        [
          'Mario Rossi',
          'CRM.STATUS.returning',
          'CRM.SEGMENT.loyal',
          '12',
          '840,50 €',
          '60,04 €',
          '20 nov 2026',
          '10',
        ],
        [
          'CRM.CUSTOMERS.UNNAMED',
          'CRM.STATUS.dormant',
          'CRM.SEGMENT.lost',
          '1',
          '20,00 €',
          '20,00 €',
          '5 gen 2026',
          '329',
        ],
      ]);
    });

    it('marks the status with a tone: new, returning and dormant', async () => {
      const { root } = await open(BASE, {
        answer: crmCustomers([
          crmRow({ id: CRM_CUSTOMER, status: 'new' }),
          crmRow({ id: SECOND, status: 'returning' }),
          crmRow({ id: THIRD, status: 'dormant' }),
        ]),
      });
      expect(
        [...root.querySelectorAll('fc-status-badge')].map((badge) =>
          badge.getAttribute('data-tone'),
        ),
      ).toEqual(['info', 'success', 'warning']);
    });

    it('opens the card of a customer, keeping the period and the stores', async () => {
      const { root } = await open(`${BASE}?period=today&places=${CRM_PLACE}&status=new`);
      const link = root.querySelector('fc-data-table tbody a')!;
      expect(link.getAttribute('href')).toBe(
        `${BASE}/${CRM_CUSTOMER}?period=today&places=${CRM_PLACE}`,
      );
    });

    it('shows the totals of what the filters kept, the window and how the segments were scored', async () => {
      const { root } = await open();
      const totals = [...root.querySelectorAll('dl.totals .total')].map((total) =>
        [...total.children].map((part) => squash(part)),
      );
      expect(totals).toEqual([
        ['CRM.CUSTOMERS.TOTAL.customers', '80'],
        ['CRM.CUSTOMERS.TOTAL.visits', '640'],
        ['CRM.CUSTOMERS.TOTAL.sales', '700'],
        ['CRM.CUSTOMERS.TOTAL.revenue', '40.000,25 €'],
      ]);
      expect(root.querySelector('dl.totals')!.getAttribute('aria-label')).toBe(
        'CRM.CUSTOMERS.TOTALS',
      );
      expect([...root.querySelectorAll('.notes p')].map((p) => squash(p))).toEqual([
        'CRM.CUSTOMERS.WINDOW_NOTE {"months":12,"from":"1 dic 2025","to":"30 nov 2026"}',
        'CRM.CUSTOMERS.RFM_NOTE {"count":80,"method":"CRM.RFM.METHOD.terciles"}',
      ]);
    });

    it('warns when a dimension of the score does not tell customers apart', async () => {
      const answer = crmCustomers();
      const { root } = await open(BASE, {
        answer: {
          ...answer,
          rfm: {
            ...answer.rfm,
            discriminating: { recency: true, frequency: false, monetary: false },
          },
        },
      });
      expect(squash(root.querySelector('.notes [role=note]'))).toBe(
        'CRM.OVERVIEW.RFM_BLUNT {"dimensions":"CRM.RFM.DIMENSION.frequency, CRM.RFM.DIMENSION.monetary"}',
      );
    });

    it('says so when no customer matches', async () => {
      const { root } = await open(BASE, {
        answer: crmCustomers([], { totals: { customers: 0, visits: 0, sales: 0, revenue: 0 } }),
      });
      expect(squash(root.querySelector('fc-data-table fc-empty-state'))).toContain(
        'CRM.CUSTOMERS.EMPTY',
      );
      expect(root.querySelector('fc-data-table fc-empty-state')!.textContent).toContain(
        'CRM.CUSTOMERS.EMPTY_MESSAGE',
      );
    });

    it('tells the window as the answer declares it', async () => {
      const { root } = await open(BASE, {
        answer: crmCustomers([crmRow()], {
          meta: crmMeta({ window: { from: '2026-05-01', to: '2026-11-30', months: 7 } }),
        }),
      });
      expect(squash(root.querySelector('.notes p'))).toContain('"months":7');
    });
  });

  describe('margin and contact', () => {
    it('shows neither column when no row carries them', async () => {
      const { headers } = await open();
      expect(headers()).not.toContain('CRM.CUSTOMERS.COLUMN.MARGIN');
      expect(headers()).not.toContain('CRM.CUSTOMERS.COLUMN.CONTACT');
    });

    it('shows the margin, "parziale" when only part of the revenue has a cost, a dash when none has', async () => {
      const { headers, rows } = await open(BASE, {
        answer: crmCustomers([
          crmRow({ margin: { amount: 100, coverage: 1 } }),
          crmRow({ id: SECOND, margin: { amount: 50.5, coverage: 0.6 } }),
          crmRow({ id: THIRD, margin: { amount: 0, coverage: 0 } }),
          crmRow({ id: '665f1c2e9b1d4a0012ab349c', margin: { amount: 0, coverage: null } }),
          crmRow({ id: '665f1c2e9b1d4a0012ab349d' }),
        ]),
      });
      expect(headers().at(-1)).toBe('CRM.CUSTOMERS.COLUMN.MARGIN');
      expect(rows().map((row) => row.at(-1))).toEqual([
        '100,00 €',
        '50,50 € (STATS.PARTIAL)',
        '–',
        '–',
        '–',
      ]);
    });

    it('shows which contact data a customer has, never the values, with points and cards', async () => {
      const contact = (hasEmail: boolean, hasPhone: boolean, points = 0, cards = 0) => ({
        hasEmail,
        hasPhone,
        points,
        cards,
      });
      const { headers, rows } = await open(BASE, {
        answer: crmCustomers([
          crmRow({ contact: contact(true, true, 1200, 2) }),
          crmRow({ id: SECOND, contact: contact(true, false, 5, 1) }),
          crmRow({ id: THIRD, contact: contact(false, true) }),
          crmRow({ id: '665f1c2e9b1d4a0012ab349c', contact: contact(false, false) }),
          crmRow({ id: '665f1c2e9b1d4a0012ab349d' }),
        ]),
      });
      expect(headers().slice(-3)).toEqual([
        'CRM.CUSTOMERS.COLUMN.CONTACT',
        'CRM.CUSTOMERS.COLUMN.POINTS',
        'CRM.CUSTOMERS.COLUMN.CARDS',
      ]);
      expect(rows().map((row) => row.slice(-3))).toEqual([
        ['CRM.CUSTOMERS.HAS_EMAIL, CRM.CUSTOMERS.HAS_PHONE', '1200', '2'],
        ['CRM.CUSTOMERS.HAS_EMAIL', '5', '1'],
        ['CRM.CUSTOMERS.HAS_PHONE', '0', '0'],
        ['CRM.CUSTOMERS.NO_CONTACT', '0', '0'],
        ['–', '–', '–'],
      ]);
    });
  });

  describe('filters in the URL', () => {
    it('shows the filters of the URL in the controls', async () => {
      const { fixture } = await open(
        `${BASE}?status=new&segment=lost&hasCard=no&minVisits=3&maxRevenue=9.5`,
      );
      const value = (label: string) => findControl(fixture, label).value;
      expect(value('CRM.CUSTOMERS.FILTER.STATUS')).toBe('new');
      expect(value('CRM.CUSTOMERS.FILTER.SEGMENT')).toBe('lost');
      expect(value('CRM.CUSTOMERS.FILTER.CARD')).toBe('no');
      expect(value('CRM.CUSTOMERS.FILTER.minVisits')).toBe('3');
      expect(value('CRM.CUSTOMERS.FILTER.maxVisits')).toBe('');
      expect(value('CRM.CUSTOMERS.FILTER.maxRevenue')).toBe('9.5');
    });

    it.each([
      ['CRM.CUSTOMERS.FILTER.STATUS', 'dormant', { status: 'dormant' }, { status: 'dormant' }],
      ['CRM.CUSTOMERS.FILTER.SEGMENT', 'atRisk', { segment: 'atRisk' }, { segment: 'atRisk' }],
      ['CRM.CUSTOMERS.FILTER.CARD', 'yes', { hasCard: 'yes' }, { hasCard: true }],
    ])(
      'writes the choice of %s to the URL and asks again',
      async (label, value, query, filters) => {
        const { type, settle, query: url, body, request } = await open();
        type(label, value);
        await settle();
        expect(url()).toEqual(query);
        expect(body(request(STREAM))).toMatchObject({ filters });
      },
    );

    it.each([
      ['CRM.CUSTOMERS.FILTER.STATUS', 'status=dormant'],
      ['CRM.CUSTOMERS.FILTER.SEGMENT', 'segment=lost'],
      ['CRM.CUSTOMERS.FILTER.CARD', 'hasCard=yes'],
    ])('removes the parameter when %s goes back to "all"', async (label, param) => {
      const { type, settle, query: url, request } = await open(`${BASE}?${param}`);
      type(label, '');
      await settle();
      expect(url()).toEqual({});
      expect(request(STREAM).request.body).not.toHaveProperty('filters');
    });

    it('waits for a pause before writing the numbers to the URL, and writes them together', async () => {
      const { type, pause, query: url, request } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.FILTER.minVisits', '4');
      type('CRM.CUSTOMERS.FILTER.maxRevenue', ' 99.5 ');
      await vi.advanceTimersByTimeAsync(299);
      expect(url()).toEqual({});
      await pause();
      expect(url()).toEqual({ minVisits: '4', maxRevenue: '99.5' });
      expect((request(STREAM).request.body as { filters: object }).filters).toEqual({
        minVisits: 4,
        maxRevenue: 99.5,
      });
    });

    it('removes a number from the URL when its field is emptied', async () => {
      const { type, pause, query: url, request } = await open(`${BASE}?minVisits=4`);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.FILTER.minVisits', '  ');
      await pause();
      expect(url()).toEqual({});
      expect(request(STREAM).request.body).not.toHaveProperty('filters');
    });

    it('keeps what the user types in the field even when it is not a number the server accepts', async () => {
      const { type, pause, fixture, query: url, request } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.FILTER.minVisits', 'abc');
      await pause();
      expect(url()).toEqual({ minVisits: 'abc' });
      expect(findControl(fixture, 'CRM.CUSTOMERS.FILTER.minVisits').value).toBe('abc');
      expect(request(STREAM).request.body).not.toHaveProperty('filters');
    });
  });

  describe('name search', () => {
    it('does not search for fewer than two characters, and says why', async () => {
      const { type, pause, root, query: url } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'a');
      expect(squash(root.querySelector('fc-text-field[type=search]'))).toContain(
        'CRM.CUSTOMERS.SEARCH_TOO_SHORT',
      );
      await pause();
      expect(url()).toEqual({});
      backend().expectNone(crmUrl(STREAM));
    });

    it('does not search for more than fifty characters, and says why', async () => {
      const { type, pause, root } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'x'.repeat(51));
      expect(squash(root.querySelector('fc-text-field[type=search]'))).toContain(
        'CRM.CUSTOMERS.SEARCH_TOO_LONG',
      );
      await pause();
      backend().expectNone(crmUrl(STREAM));
    });

    it('sends the name in the body only, trimmed, never in the URL', async () => {
      const { type, pause, request, query: url, router, root } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', '  Rossi ');
      expect(squash(root.querySelector('fc-text-field[type=search]'))).not.toContain('SEARCH_TOO');
      await pause();
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({
        period: 'thisMonth',
        search: 'Rossi',
        sort: 'name',
        limit: 50,
      });
      expect(url()).toEqual({});
      expect(router.url).not.toContain('Rossi');
      expect(
        JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
      ).not.toContain('Rossi');
      sent.flush('');
    });

    it('accepts two and fifty characters', async () => {
      const { type, pause, request, settle } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'ro');
      await pause();
      const first = request(STREAM);
      expect(first.request.body).toMatchObject({ search: 'ro' });
      first.flush('');
      await settle();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'x'.repeat(50));
      await pause();
      const second = request(STREAM);
      expect(second.request.body).toMatchObject({ search: 'x'.repeat(50) });
      second.flush('');
    });

    it('stops searching when the text is cleared or becomes too short', async () => {
      const { type, pause, request, settle } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'ro');
      await pause();
      request(STREAM).flush('');
      await settle();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'r');
      await pause();
      expect(request(STREAM).request.body).not.toHaveProperty('search');
    });
  });

  describe('sort and page size', () => {
    it('sorts by the header of a column, then reverses it, in the URL', async () => {
      const { button, settle, query: url, next } = await open();
      button('CRM.CUSTOMERS.COLUMN.VISITS').click();
      await settle();
      expect(url()).toEqual({ sort: 'visits', direction: 'asc' });
      await next(crmCustomers(), { sort: 'visits', direction: 'asc' });
      button('CRM.CUSTOMERS.COLUMN.VISITS').click();
      await settle();
      expect(url()).toEqual({ sort: 'visits', direction: 'desc' });
      await next(crmCustomers(), { sort: 'visits', direction: 'desc' });
    });

    it('starts with the name ascending, as the table shows', async () => {
      const { root } = await open();
      expect(
        [...root.querySelectorAll('fc-data-table th[aria-sort]')].map(
          (th) => `${squash(th)}:${th.getAttribute('aria-sort')}`,
        ),
      ).toContain('CRM.CUSTOMERS.COLUMN.NAME:ascending');
    });

    it.each([
      ['revenue', 'descending'],
      ['daysSinceLastVisit', 'ascending'],
    ])('shows %s sorted %s by default', async (sort, direction) => {
      const { root } = await open(`${BASE}?sort=${sort}`);
      expect(
        [...root.querySelectorAll('fc-data-table th[aria-sort]')].map((th) =>
          th.getAttribute('aria-sort'),
        ),
      ).toContain(direction);
    });

    it('changes the page size in the URL and starts again from the first page', async () => {
      const { fixture, type, settle, query: url, request } = await open();
      type('PAGINATION.PER_PAGE', '100');
      await settle();
      expect(url()).toEqual({ limit: '100' });
      expect(request(STREAM).request.body).toMatchObject({ limit: 100 });
      expect(findControl(fixture, 'PAGINATION.PER_PAGE').value).toBe('100');
    });
  });

  describe('paging', () => {
    it('follows the cursor of the server forward and back, keeping it out of the URL', async () => {
      const {
        button,
        settle,
        query: url,
        next,
        root,
      } = await open(BASE, {
        answer: pageWith('c1'),
      });
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      button('PAGINATION.NEXT').click();
      await settle();
      await next(pageWith('c2', THIRD, 'Carlo Verdi'), { cursor: 'c1' });
      expect(squash(root.querySelector('fc-data-table tbody th'))).toBe('Carlo Verdi');
      expect(url()).toEqual({});
      button('PAGINATION.NEXT').click();
      await settle();
      await next(pageWith(null), { cursor: 'c2' });
      expect(button('PAGINATION.NEXT').disabled).toBe(true);
      button('PAGINATION.PREVIOUS').click();
      await settle();
      await next(pageWith('c2'), { cursor: 'c1' });
      button('PAGINATION.PREVIOUS').click();
      await settle();
      await next(pageWith('c1'), {}, ['cursor']);
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      expect(url()).toEqual({});
    });

    it('goes back to the first page when a filter changes', async () => {
      const { button, settle, type, next } = await open(BASE, { answer: pageWith('c1') });
      button('PAGINATION.NEXT').click();
      await settle();
      await next(pageWith('c2'), { cursor: 'c1' });
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      type('CRM.CUSTOMERS.FILTER.STATUS', 'new');
      await settle();
      await next(pageWith(null), { filters: { status: 'new' } }, ['cursor']);
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
    });

    it('goes back to the first page when the group changes, and shows nothing of the old one', async () => {
      const { button, settle, harness, root, next } = await open(BASE, { answer: pageWith('c1') });
      button('PAGINATION.NEXT').click();
      await settle();
      await next(pageWith('c2'), { cursor: 'c1' });
      await harness.navigateByUrl(`/groups/${OTHER_GROUP}/crm/customers`);
      await settle();
      expect(root.textContent).not.toContain('Anna Bianchi');
      const sent = backend().expectOne(crmUrl(STREAM, OTHER_GROUP));
      expect(sent.request.body).not.toHaveProperty('cursor');
      sent.flush('');
      backend()
        .match(`${API}/v1/groups/${OTHER_GROUP}/lookup/currencies`)
        .forEach((currencies) => currencies.flush({ data: [{ code: 'EUR' }] }));
      flushOtherDefinitions();
    });
  });

  describe('export', () => {
    it('is offered only to who holds crm:export', async () => {
      const { root } = await open();
      expect(root.querySelector('fc-stats-export')).toBeNull();
    });

    it('exports the whole filtered list: the filters and the sort, no page, no cursor, no format in the query', async () => {
      const { root, settle, download, button, request } = await open(
        `${BASE}?period=today&places=${CRM_PLACE}&status=new&minVisits=3&sort=revenue&direction=asc&limit=25`,
        { permissions: ['crm:read', 'crm:export'], answer: null },
      );
      expect(root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(true);
      request(STREAM).flush(`${JSON.stringify({ type: 'result', data: pageWith('c1') })}\n`);
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export .entries button')!.click();
      await settle();
      expect(button).toBeDefined();
      expect(download).toHaveBeenCalledWith(
        CRM_GROUP,
        {
          query: {
            period: 'today',
            places: [CRM_PLACE],
            filters: { status: 'new', minVisits: 3 },
            sort: 'revenue',
            direction: 'asc',
          },
          format: 'csv',
        },
        'crm/customers/export',
      );
      const sent = (download.mock.calls[0] as unknown as [string, { query: object }])[1];
      expect(sent.query).not.toHaveProperty('limit');
      expect(sent.query).not.toHaveProperty('cursor');
      expect(sent.query).not.toHaveProperty('format');
    });

    it('exports the name search too, when there is one', async () => {
      const { root, settle, download, type, pause, request } = await open(BASE, {
        permissions: ['crm:read', 'crm:export'],
      });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('CRM.CUSTOMERS.SEARCH', 'Rossi');
      await pause();
      request(STREAM).flush(`${JSON.stringify({ type: 'result', data: crmCustomers() })}\n`);
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export .entries button')!.click();
      await settle();
      expect(download.mock.calls[0]).toMatchObject([
        CRM_GROUP,
        { query: { search: 'Rossi' }, format: 'csv' },
        'crm/customers/export',
      ]);
    });
  });

  describe('failures and privacy', () => {
    it('explains a failure and reads again on retry', async () => {
      const { root, settle, request } = await open(BASE, { answer: null });
      failStream(backend(), `/v1/groups/${CRM_GROUP}/crm/${STREAM}`, 'RATE_LIMITED');
      await settle();
      expect(squash(root.querySelector('fc-error-state'))).toContain('STATS.ERROR.BUSY');
      root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
      await settle();
      request(STREAM).flush(`${JSON.stringify({ type: 'result', data: crmCustomers() })}\n`);
      await settle();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(squash(root.querySelector('fc-data-table tbody th'))).toBe('Mario Rossi');
    });

    it('stops the request on "Annulla" and says so', async () => {
      const { root, settle, request } = await open(BASE, { answer: null });
      const sent = request(STREAM);
      root.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
      await settle();
      expect(sent.cancelled).toBe(true);
      expect(squash(root.querySelector('fc-error-state'))).toContain('STATS.PROGRESS.CANCELLED');
    });

    it('does not show the answer of a group once the group in the URL is another', async () => {
      const { root, settle, harness } = await open();
      expect(root.textContent).toContain('Mario Rossi');
      await harness.navigateByUrl(`/groups/${OTHER_GROUP}/crm/customers`);
      await settle();
      expect(root.textContent).not.toContain('Mario Rossi');
      expect(root.querySelector('.totals')).toBeNull();
      backend().expectOne(crmUrl(STREAM, OTHER_GROUP)).flush('');
      backend()
        .match(`${API}/v1/groups/${OTHER_GROUP}/lookup/currencies`)
        .forEach((currencies) => currencies.flush({ data: [{ code: 'EUR' }] }));
      flushOtherDefinitions();
    });

    it('keeps nothing of the customers in the browser storage', async () => {
      await open();
      const stored = JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]);
      expect(stored).not.toContain('Mario');
      expect(stored).not.toContain(CRM_CUSTOMER);
    });
  });

  describe('tag filter and saved segment', () => {
    const SECOND_TAG = '665f1c2e9b1d4a0012ab3503';
    const GONE_TAG = '665f1c2e9b1d4a0012ab35ff';
    const tags = () => [
      crmTag(),
      crmAutoTag(),
      crmTag({ id: SECOND_TAG, name: 'Ritirato', unavailable: true }),
    ];
    const filtersOf = (sent: { request: { body: unknown } }) =>
      (sent.request.body as { filters?: Record<string, unknown> }).filters;

    it('sends the tags of the URL with how they combine, once the lists are read', async () => {
      const { request, fixture } = await open(
        `${BASE}?tags=${CRM_TAG},${CRM_AUTO_TAG}&tagMatch=any`,
        { answer: null, definitions: { tags: tags() } },
      );
      const sent = request(STREAM);
      expect(filtersOf(sent)).toEqual({ tags: { match: 'any', ids: [CRM_TAG, CRM_AUTO_TAG] } });
      expect(findControl(fixture, 'CRM.CUSTOMERS.FILTER.TAG_MATCH').value).toBe('any');
      expect(checkbox(fixture, 'Amico').checked).toBe(true);
      expect(checkbox(fixture, 'Abituale').checked).toBe(true);
      sent.flush('');
    });

    it('combines the tags with "all" unless the URL says "any"', async () => {
      const { request, fixture } = await open(`${BASE}?tags=${CRM_TAG}&tagMatch=other`, {
        answer: null,
        definitions: { tags: tags() },
      });
      const sent = request(STREAM);
      expect(filtersOf(sent)).toEqual({ tags: { match: 'all', ids: [CRM_TAG] } });
      expect(findControl(fixture, 'CRM.CUSTOMERS.FILTER.TAG_MATCH').value).toBe('all');
      sent.flush('');
    });

    it('drops the ids that are malformed, unknown or unavailable, never sending them', async () => {
      const { request, fixture } = await open(
        `${BASE}?tags=${GONE_TAG},not-an-id,${SECOND_TAG},${CRM_TAG},${CRM_TAG}`,
        { answer: null, definitions: { tags: tags() } },
      );
      const sent = request(STREAM);
      expect(filtersOf(sent)).toEqual({ tags: { match: 'all', ids: [CRM_TAG] } });
      expect(checkbox(fixture, 'Amico').checked).toBe(true);
      expect(sent.request.body).not.toMatchObject({ filters: { tags: { ids: [GONE_TAG] } } });
      sent.flush('');
    });

    it('sends no tag filter when none of the ids is usable', async () => {
      const { request } = await open(`${BASE}?tags=${GONE_TAG}`, {
        answer: null,
        definitions: { tags: tags() },
      });
      const sent = request(STREAM);
      expect(sent.request.body).not.toHaveProperty('filters');
      sent.flush('');
    });

    it('does not offer the tags the user may not use', async () => {
      const { fixture } = await open(BASE, { definitions: { tags: tags() } });
      const labels = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll('.tag-boxes label'),
      ];
      expect(labels.map((label) => squash(label))).toEqual(['Amico', 'Abituale']);
    });

    it('offers no tag filter when the group has no tag', async () => {
      const { root } = await open();
      expect(root.querySelector('.tag-filter')).toBeNull();
    });

    it('sends at most twenty tags', async () => {
      const many = Array.from({ length: 25 }, (_, index) =>
        crmTag({
          id: `665f1c2e9b1d4a00120000${String(index).padStart(2, '0')}`,
          name: `Tag ${index}`,
        }),
      );
      const { request } = await open(`${BASE}?tags=${many.map((tag) => tag.id).join(',')}`, {
        answer: null,
        definitions: { tags: many },
      });
      const sent = request(STREAM);
      expect((filtersOf(sent) as { tags: { ids: string[] } }).tags.ids).toEqual(
        many.slice(0, 20).map((tag) => tag.id),
      );
      sent.flush('');
    });

    it('waits for the lists before asking, then asks with the ids they confirm', async () => {
      const { harness, settle } = await open(BASE, {
        definitions: { tags: tags(), segments: [crmSegment()] },
      });
      await harness.navigateByUrl(`/groups/${OTHER_GROUP}/crm/customers?tags=${CRM_TAG}`);
      await settle();
      backend().expectNone(crmUrl(STREAM, OTHER_GROUP));
      flushOtherDefinitions({ tags: tags() });
      backend()
        .match(`${API}/v1/groups/${OTHER_GROUP}/lookup/currencies`)
        .forEach((currencies) => currencies.flush({ data: [{ code: 'EUR' }] }));
      await settle();
      const sent = backend().expectOne(crmUrl(STREAM, OTHER_GROUP));
      expect(filtersOf(sent)).toEqual({ tags: { match: 'all', ids: [CRM_TAG] } });
      sent.flush('');
    });

    it('writes the tags ticked to the URL and asks again, one at a time', async () => {
      const {
        fixture,
        settle,
        query: url,
        next,
      } = await open(BASE, {
        definitions: { tags: tags() },
      });
      const tick = async (label: string, checked: boolean) => {
        const box = checkbox(fixture, label);
        box.checked = checked;
        box.dispatchEvent(new Event('change'));
        await settle();
      };
      await tick('Amico', true);
      expect(url()).toEqual({ tags: CRM_TAG });
      await next(crmCustomers(), { filters: { tags: { match: 'all', ids: [CRM_TAG] } } });
      await tick('Abituale', true);
      expect(url()).toEqual({ tags: `${CRM_TAG},${CRM_AUTO_TAG}` });
      await next(crmCustomers(), {
        filters: { tags: { match: 'all', ids: [CRM_TAG, CRM_AUTO_TAG] } },
      });
      await tick('Amico', false);
      await next(crmCustomers(), { filters: { tags: { match: 'all', ids: [CRM_AUTO_TAG] } } });
      await tick('Abituale', false);
      expect(url()).toEqual({});
      await next(crmCustomers(), {}, ['filters']);
    });

    it('writes how the tags combine to the URL, and removes it for "all"', async () => {
      const {
        type,
        settle,
        query: url,
        next,
      } = await open(`${BASE}?tags=${CRM_TAG}`, {
        definitions: { tags: tags() },
      });
      type('CRM.CUSTOMERS.FILTER.TAG_MATCH', 'any');
      await settle();
      expect(url()).toEqual({ tags: CRM_TAG, tagMatch: 'any' });
      await next(crmCustomers(), { filters: { tags: { match: 'any', ids: [CRM_TAG] } } });
      type('CRM.CUSTOMERS.FILTER.TAG_MATCH', 'all');
      await settle();
      expect(url()).toEqual({ tags: CRM_TAG });
      await next(crmCustomers(), { filters: { tags: { match: 'all', ids: [CRM_TAG] } } });
    });

    it('sends the saved segment of the URL, offering only the ones the user may use', async () => {
      const { request, fixture } = await open(`${BASE}?segmentId=${CRM_SEGMENT}`, {
        answer: null,
        definitions: {
          segments: [
            crmSegment(),
            crmSegment({ id: '665f1c2e9b1d4a0012ab3602', name: 'Ritirato', unavailable: true }),
          ],
        },
      });
      const sent = request(STREAM);
      expect(filtersOf(sent)).toEqual({ segmentId: CRM_SEGMENT });
      const select = findControl(fixture, 'CRM.CUSTOMERS.FILTER.SAVED_SEGMENT');
      expect(select.value).toBe(CRM_SEGMENT);
      expect([...(select as HTMLSelectElement).options].map((option) => option.text)).toEqual([
        'CRM.CUSTOMERS.ALL',
        'Campioni',
      ]);
      sent.flush('');
    });

    it.each([
      ['an id that is not a segment of the group', '665f1c2e9b1d4a0012ab36ff'],
      ['an id that is malformed', 'zzz'],
      ['an unavailable segment', '665f1c2e9b1d4a0012ab3602'],
    ])('drops %s from the request', async (_name, id) => {
      const { request } = await open(`${BASE}?segmentId=${id}`, {
        answer: null,
        definitions: {
          segments: [
            crmSegment(),
            crmSegment({ id: '665f1c2e9b1d4a0012ab3602', name: 'Ritirato', unavailable: true }),
          ],
        },
      });
      const sent = request(STREAM);
      expect(sent.request.body).not.toHaveProperty('filters');
      sent.flush('');
    });

    it('offers no saved segment select when the group has none', async () => {
      const { fixture } = await open();
      expect(() => findControl(fixture, 'CRM.CUSTOMERS.FILTER.SAVED_SEGMENT')).toThrow();
    });

    it('writes the saved segment to the URL and removes it for "all"', async () => {
      const {
        type,
        settle,
        query: url,
        next,
      } = await open(BASE, {
        definitions: { segments: [crmSegment()] },
      });
      type('CRM.CUSTOMERS.FILTER.SAVED_SEGMENT', CRM_SEGMENT);
      await settle();
      expect(url()).toEqual({ segmentId: CRM_SEGMENT });
      await next(crmCustomers(), { filters: { segmentId: CRM_SEGMENT } });
      type('CRM.CUSTOMERS.FILTER.SAVED_SEGMENT', '');
      await settle();
      expect(url()).toEqual({});
      await next(crmCustomers(), {}, ['filters']);
    });
  });

  describe('tags of the customers', () => {
    const defs = () => ({ tags: [crmTag(), crmAutoTag()] });

    it('shows a column with the chips of the tags the list knows, in their color', async () => {
      const { headers, root } = await open(BASE, {
        definitions: defs(),
        answer: crmCustomers([
          crmRow({
            tags: [
              { id: CRM_TAG, origin: 'manual' },
              { id: '665f1c2e9b1d4a0012ab35ff', origin: 'manual' },
              { id: CRM_AUTO_TAG, origin: 'dynamic' },
            ],
          }),
          crmRow({ id: SECOND, name: 'Anna Bianchi' }),
        ]),
      });
      expect(headers()).toContain('CRM.CUSTOMERS.COLUMN.TAGS');
      const [first, second] = [...root.querySelectorAll('fc-data-table tbody tr')].map((row) => [
        ...row.querySelectorAll('fc-crm-tag-chip'),
      ]);
      expect(first.map((chip) => [squash(chip), chip.getAttribute('data-color')])).toEqual([
        ['Amico', 'pink'],
        ['Abituale', 'blue'],
      ]);
      expect(second).toHaveLength(0);
    });

    it('has no tags column when the group has no tag', async () => {
      const { headers } = await open();
      expect(headers()).not.toContain('CRM.CUSTOMERS.COLUMN.TAGS');
    });
  });

  describe('bulk tagging', () => {
    const rows = [crmRow(), crmRow({ id: SECOND, name: 'Anna Bianchi' })];
    const tickRow = async (settle: () => Promise<void>, name: string, checked: boolean) => {
      const box = document.querySelector<HTMLInputElement>(
        `input[aria-label='CRM.CUSTOMERS.SELECT_ROW {"name":"${name}"}']`,
      )!;
      box.checked = checked;
      box.dispatchEvent(new Event('change'));
      await settle();
    };
    const openTagging = (answer = crmCustomers(rows), permissions = ['crm:read', 'crm:tag']) =>
      open(BASE, { permissions, answer, definitions: { tags: [crmTag(), crmAutoTag()] } });

    it('offers the selection only to who holds crm:tag', async () => {
      const { root, headers } = await openTagging(crmCustomers(rows), ['crm:read']);
      expect(headers()).not.toContain('CRM.CUSTOMERS.COLUMN.SELECT');
      expect(root.querySelector('.bulk')).toBeNull();
      expect(root.querySelector('fc-data-table input[type=checkbox]')).toBeNull();
    });

    it('offers no selection while there is no customer', async () => {
      const { root } = await openTagging(crmCustomers([]));
      expect(root.querySelector('.bulk')).toBeNull();
    });

    it('selects rows one by one, showing the tagging panel for the customers ticked', async () => {
      const { root, settle } = await openTagging();
      expect(root.querySelector('fc-crm-bulk-tags')).toBeNull();
      expect(root.querySelector('fc-data-table thead th')!.textContent).toContain(
        'CRM.CUSTOMERS.COLUMN.SELECT',
      );
      await tickRow(settle, 'Mario Rossi', true);
      expect(squash(root.querySelector('fc-crm-bulk-tags h3'))).toBe('CRM.BULK.TITLE {"count":1}');
      await tickRow(settle, 'Anna Bianchi', true);
      expect(squash(root.querySelector('fc-crm-bulk-tags h3'))).toBe('CRM.BULK.TITLE {"count":2}');
      await tickRow(settle, 'Mario Rossi', false);
      expect(squash(root.querySelector('fc-crm-bulk-tags h3'))).toBe('CRM.BULK.TITLE {"count":1}');
      await tickRow(settle, 'Anna Bianchi', false);
      expect(root.querySelector('fc-crm-bulk-tags')).toBeNull();
    });

    it('selects and clears every row of the page together', async () => {
      const { root, settle, fixture } = await openTagging();
      const all = () => checkbox(fixture, 'CRM.CUSTOMERS.SELECT_ALL');
      all().checked = true;
      all().dispatchEvent(new Event('change'));
      await settle();
      expect(squash(root.querySelector('fc-crm-bulk-tags h3'))).toBe('CRM.BULK.TITLE {"count":2}');
      expect(
        [...root.querySelectorAll<HTMLInputElement>('fc-data-table tbody input')].map(
          (box) => box.checked,
        ),
      ).toEqual([true, true]);
      expect(all().checked).toBe(true);
      await tickRow(settle, 'Anna Bianchi', false);
      expect(all().checked).toBe(false);
      all().checked = true;
      all().dispatchEvent(new Event('change'));
      await settle();
      all().checked = false;
      all().dispatchEvent(new Event('change'));
      await settle();
      expect(root.querySelector('fc-crm-bulk-tags')).toBeNull();
    });

    it('starts from no selection when the page changes', async () => {
      const { root, settle, button, next } = await openTagging(
        crmCustomers(rows, { page: { limit: 50, hasMore: true, nextCursor: 'c1' } }),
      );
      await tickRow(settle, 'Mario Rossi', true);
      button('PAGINATION.NEXT').click();
      await settle();
      await next(pageWith(null, THIRD, 'Carlo Verdi'), { cursor: 'c1' });
      expect(root.querySelector('fc-crm-bulk-tags')).toBeNull();
      expect(
        [...root.querySelectorAll<HTMLInputElement>('fc-data-table tbody input')].map(
          (box) => box.checked,
        ),
      ).toEqual([false]);
    });

    it('reads the customers again once the tagging is applied', async () => {
      const { root, settle, request, next } = await openTagging();
      await tickRow(settle, 'Mario Rossi', true);
      const label = [
        ...root.querySelectorAll('fc-crm-bulk-tags fieldset')[0].querySelectorAll('label'),
      ].find((one) => squash(one) === 'Amico')!;
      const add = root.querySelector<HTMLInputElement>(`#${label.htmlFor}`)!;
      add.checked = true;
      add.dispatchEvent(new Event('change'));
      await settle();
      root.querySelector<HTMLButtonElement>('fc-crm-bulk-tags button')!.click();
      await settle();
      const post = backend().expectOne(crmUrl('customers/tags'));
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({
        customerIds: [CRM_CUSTOMER],
        add: [CRM_TAG],
        remove: [],
      });
      post.flush({ data: { applied: 1, notFound: 0, skipped: 0 } });
      await settle();
      await next(crmCustomers([crmRow({ tags: [{ id: CRM_TAG, origin: 'manual' }] }), rows[1]]));
      expect(root.querySelector('fc-data-table tbody fc-crm-tag-chip')!.textContent).toContain(
        'Amico',
      );
      expect(request).toBeDefined();
    });
  });

  describe('stale definitions', () => {
    it('names the tags and segments the answer could not evaluate, and why', async () => {
      const { root } = await open(BASE, {
        definitions: { tags: [crmTag()], segments: [crmSegment()] },
        answer: crmCustomers([crmRow()], {
          stale: [
            { kind: 'tag', id: CRM_TAG, reason: 'place' },
            { kind: 'segment', id: CRM_SEGMENT, reason: 'window' },
            { kind: 'tag', id: null, reason: 'product' },
            { kind: 'segment', id: '665f1c2e9b1d4a0012ab36ff', reason: 'tag' },
          ],
        }),
      });
      const note = (kind: string, name: string, reason: string) =>
        `CRM.STALE.NOTE {"kind":"CRM.STALE.KIND.${kind}","name":"${name}","reason":"CRM.STALE.${reason}"}`;
      expect(
        [...root.querySelectorAll('p[role=note]')]
          .map((p) => squash(p))
          .filter((text) => text.startsWith('CRM.STALE')),
      ).toEqual([
        note('tag', 'Amico', 'place'),
        note('segment', 'Campioni', 'window'),
        note('tag', '–', 'product'),
        note('segment', '–', 'tag'),
      ]);
    });

    it('says when some earned tags were not stored yet', async () => {
      const { root } = await open(BASE, {
        answer: crmCustomers([crmRow()], { earnedTruncated: true }),
      });
      expect([...root.querySelectorAll('p[role=note]')].map((p) => squash(p))).toContain(
        'CRM.CUSTOMERS.EARNED_TRUNCATED',
      );
    });

    it('says nothing when nothing is stale or truncated', async () => {
      const { root } = await open();
      expect([...root.querySelectorAll('p[role=note]')].map((p) => squash(p))).not.toContain(
        'CRM.CUSTOMERS.EARNED_TRUNCATED',
      );
      expect(root.textContent).not.toContain('CRM.STALE');
    });
  });

  describe('export of the tag filters', () => {
    it('exports with the tags and the saved segment of the filters', async () => {
      const { root, settle, download } = await open(
        `${BASE}?tags=${CRM_TAG}&tagMatch=any&segmentId=${CRM_SEGMENT}`,
        {
          permissions: ['crm:read', 'crm:export'],
          definitions: { tags: [crmTag()], segments: [crmSegment()] },
        },
      );
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export .entries button')!.click();
      await settle();
      expect(download.mock.calls[0]).toMatchObject([
        CRM_GROUP,
        {
          query: {
            filters: { tags: { match: 'any', ids: [CRM_TAG] }, segmentId: CRM_SEGMENT },
          },
          format: 'csv',
        },
        'crm/customers/export',
      ]);
    });
  });
});
