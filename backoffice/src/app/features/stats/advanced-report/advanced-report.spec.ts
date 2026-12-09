import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import { answerGuides, openStats, STATS_GROUP } from '../../../../testing/stats';
import { Guide } from '../stats-guides';
import { ContactApi } from '../../contacts/contact-api';
import { StatsExportApi } from '../stats-export-api';
import { AdvancedReport } from './advanced-report';
import { AdvancedAnswer, ReportBlock, ReportItem } from './advanced-report-views';

const BASE = `/groups/${STATS_GROUP}/stats/advanced-report`;
const REPORT_URL = `${API}/v1/groups/${STATS_GROUP}/stats/advanced-report/stream`;
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const P1 = '665f1c2e9b1d4a0012ab3421';
const P2 = '665f1c2e9b1d4a0012ab3422';
const U1 = '665f1c2e9b1d4a0012ab3601';
const C1 = '665f1c2e9b1d4a0012ab3701';
const C2 = '665f1c2e9b1d4a0012ab3702';

const sales = (revenue: number): ReportItem => ({
  id: 'sales',
  columns: ['revenue', 'salesCount'],
  rows: [{ key: null, label: null, values: { revenue, salesCount: 4 } }],
});
const channels: ReportItem = {
  id: 'channels',
  columns: ['salesCount'],
  rows: [{ key: 'table', label: null, values: { salesCount: 4 } }],
};
const block = (revenue: number, extra: ReportItem[] = []): ReportBlock => ({
  items: [sales(revenue), channels, ...extra],
});

function answerOf(extra: Partial<AdvancedAnswer> = {}): AdvancedAnswer {
  return {
    meta: { period: { from: '2026-11-01', to: '2026-11-30' } },
    blocks: {
      grand: block(300),
      companies: [
        { id: 'k1', label: 'Azienda Uno', block: block(200) },
        { id: null, label: null, block: block(100) },
      ],
      places: [
        { id: P1, name: 'Bar Roma', companyId: 'k1', block: block(200) },
        { id: P2, name: null, companyId: null, block: block(100) },
      ],
    },
    logs: { included: false, retentionDays: 30, beyondRetention: false },
    omitted: [],
    ...extra,
  };
}

const stream = (data: AdvancedAnswer) =>
  `${JSON.stringify({ type: 'progress', done: 0, total: 1 })}\n${JSON.stringify({ type: 'result', data })}\n`;

const user = (id: string, extra: object = {}) => ({
  id,
  username: 'rossi',
  firstName: 'Mario',
  lastName: 'Rossi',
  hiddenInStats: false,
  ...extra,
});

async function openPage(
  url = BASE,
  users: object[] | 'fail' = [user(U1)],
  guides: readonly Guide[] = [],
) {
  const search = vi.fn(async (_group: string, text: string) => [
    { value: C1, label: `Cliente ${text}` },
  ]);
  const page = await openStats(url, {
    providers: [{ provide: ContactApi, useValue: { searchContacts: search } }],
  });
  const pending = backend().expectOne((request) => request.url === USERS_URL);
  if (users === 'fail') {
    pending.flush(
      { error: { code: 'FORBIDDEN', message: 'no', requestId: 'r' } },
      { status: 403, statusText: 'Forbidden' },
    );
  } else {
    pending.flush({ data: users, page: { limit: 100, next: null } });
  }
  await page.settle();
  const instance = () =>
    page.harness.fixture.debugElement.query(By.directive(AdvancedReport))
      .componentInstance as Record<string, any>;
  return {
    ...page,
    search,
    instance,
    request: () => backend().expectOne(REPORT_URL),
    async answer(data: AdvancedAnswer = answerOf(), request = backend().expectOne(REPORT_URL)) {
      request.flush(stream(data));
      await page.settle();
      // the info buttons appear with the answer and read the guides once, on the next tick
      await page.settle();
      answerGuides(guides);
      await page.settle();
      await page.settle();
    },
    subject: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-advanced-subject')].find(
        (node) => node.querySelector('summary')?.textContent?.trim() === title,
      )!,
    async openSubject(title: string) {
      const details = [...page.root.querySelectorAll('details')].find(
        (node) => node.querySelector(':scope > summary')?.textContent?.trim() === title,
      )!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      await page.settle();
      return details;
    },
  };
}

/** Takes the request of the page, checks its body and answers it. */
async function check(
  page: Awaited<ReturnType<typeof openPage>>,
  body: object,
  data?: AdvancedAnswer,
) {
  const request = page.request();
  expect(request.request.body).toMatchObject(body);
  await page.answer(data, request);
  return request.request.body as Record<string, unknown>;
}

const titles = (root: ParentNode) =>
  [...root.querySelectorAll('fc-widget-card h3')].map((node) => node.textContent!.trim());

describe('AdvancedReport', () => {
  afterEach(() => {
    // the info buttons of the items read the guides once they are drawn
    answerGuides();
    backend().verify();
  });

  it('asks for the fixed report of the filters, with no switch on and no filter', async () => {
    const page = await openPage();
    const request = page.request();
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      period: 'thisMonth',
      days: false,
      categories: false,
      products: false,
      logs: false,
    });
    request.flush(stream(answerOf()));
  });

  it('shows the grand total open, and the companies and places closed until they are opened', async () => {
    const page = await openPage();
    await page.answer();
    const grand = page.subject('STATS.ADVANCED.GRAND');
    expect(grand.querySelector('details')!.open).toBe(true);
    expect(titles(grand)).toEqual(['STATS.ADVANCED.ITEM.sales', 'STATS.ADVANCED.ITEM.channels']);
    expect([...page.root.querySelectorAll('h2')].map((node) => node.textContent!.trim())).toEqual([
      'STATS.ADVANCED.COMPANIES',
      'STATS.ADVANCED.PLACES',
    ]);
    const company = page.subject('Azienda Uno');
    expect(company.querySelector('.body')).toBeNull();
    expect(page.subject('STATS.ADVANCED.UNKNOWN')).toBeDefined();
    await page.openSubject('Azienda Uno');
    expect(page.subject('Azienda Uno').querySelectorAll('fc-stats-table')).toHaveLength(2);
    // the note of the channels
    expect(page.subject('Azienda Uno').querySelector('.note')!.textContent).toContain(
      'STATS.ADVANCED.NOTE.channels',
    );
  });

  it('puts the info button of its guide next to every item and next to the headings of the blocks', async () => {
    const page = await openPage(
      `${BASE}?days=1`,
      [user(U1)],
      ['advancedReport.blocks', 'advancedReport.sales', 'advancedReport.channels'].map((id) => ({
        id,
        title: id,
        text: 'Che cosa è.',
        related: [],
      })),
    );
    await page.answer(
      answerOf({
        blocks: {
          ...answerOf().blocks,
          days: [{ place: P1, day: '2026-11-02', block: block(50) }],
        },
      }),
    );
    // the title of each guide is its id: the button names the guide it opens
    const guidesOf = (headings: NodeListOf<Element>) =>
      [...headings].map(
        (heading) =>
          /"title":"([^"]+)"/.exec(
            heading.querySelector('fc-stats-guide button')?.getAttribute('aria-label') ?? '',
          )?.[1] ?? null,
      );
    const grand = page.subject('STATS.ADVANCED.GRAND');
    expect(guidesOf(grand.querySelectorAll('fc-widget-card'))).toEqual([
      'advancedReport.sales',
      'advancedReport.channels',
    ]);
    const subjects = page.root.querySelector('.subjects')!;
    expect(guidesOf(subjects.querySelectorAll(':scope > .heading'))).toEqual([
      'advancedReport.blocks',
      'advancedReport.blocks',
    ]);
    const place = await page.openSubject('Bar Roma');
    expect(guidesOf(place.querySelectorAll('fc-widget-card, .body > .heading'))).toEqual([
      'advancedReport.sales',
      'advancedReport.channels',
      'advancedReport.blocks',
    ]);
  });

  it('draws no info button for an item this version does not know', async () => {
    const page = await openPage(
      BASE,
      [user(U1)],
      [{ id: 'advancedReport.sales', title: 'Venduto', text: 'Che cosa è.', related: [] }],
    );
    await page.answer(
      answerOf({
        blocks: {
          ...answerOf().blocks,
          grand: { items: [sales(1), { id: 'future', columns: [], rows: [] }] },
        },
      }),
    );
    const grand = page.subject('STATS.ADVANCED.GRAND');
    expect(grand.querySelectorAll('fc-widget-card')).toHaveLength(2);
    expect(grand.querySelectorAll('fc-stats-guide')).toHaveLength(1);
  });

  it('keeps a subject drawn after it is closed again', async () => {
    const page = await openPage();
    await page.answer();
    const details = await page.openSubject('Bar Roma');
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
    await page.settle();
    expect(page.subject('Bar Roma').querySelector('.body')).not.toBeNull();
  });

  it('adds the categories and products of a place after its block', async () => {
    const page = await openPage();
    const extra: ReportItem = { id: 'categories', columns: ['lineRevenue'], rows: [] };
    const products: ReportItem = { id: 'products', columns: ['lineRevenue'], rows: [] };
    await page.answer(
      answerOf({
        blocks: {
          ...answerOf().blocks,
          places: [
            {
              id: P1,
              name: 'Bar Roma',
              companyId: 'k1',
              block: block(1),
              categories: extra,
              products,
            },
          ],
        },
      }),
    );
    await page.openSubject('Bar Roma');
    expect(titles(page.subject('Bar Roma'))).toEqual([
      'STATS.ADVANCED.ITEM.sales',
      'STATS.ADVANCED.ITEM.channels',
      'STATS.ADVANCED.ITEM.categories',
      'STATS.ADVANCED.ITEM.products',
    ]);
  });

  it('shows the day by day detail under each place', async () => {
    const page = await openPage(`${BASE}?days=1`);
    const request = page.request();
    expect((request.request.body as { days: boolean }).days).toBe(true);
    request.flush(
      stream(
        answerOf({
          blocks: {
            ...answerOf().blocks,
            days: [
              { place: P1, day: '2026-11-01', block: block(1) },
              { place: P1, day: '2026-11-02', block: block(2) },
              { place: P2, day: '2026-11-01', block: block(3) },
            ],
          },
        }),
      ),
    );
    await page.settle();
    await page.openSubject('Bar Roma');
    const place = page.subject('Bar Roma');
    expect(place.querySelectorAll('fc-stats-advanced-subject')).toHaveLength(2);
    expect(place.querySelector('.body > .heading h3')!.textContent).toContain(
      'STATS.ADVANCED.DAYS',
    );
    expect(
      [...place.querySelectorAll(':scope fc-stats-advanced-subject summary')].map((node) =>
        node.textContent!.trim(),
      ),
    ).toEqual(['1 nov 2026', '2 nov 2026']);
    // a place without a day has no detail
    await page.openSubject('STATS.ADVANCED.UNKNOWN');
  });

  it('shows no detail for a place that has no day in the answer', async () => {
    const page = await openPage(`${BASE}?days=1`);
    const request = page.request();
    request.flush(stream(answerOf({ blocks: { ...answerOf().blocks, days: [] } })));
    await page.settle();
    await page.openSubject('Bar Roma');
    expect(page.subject('Bar Roma').querySelectorAll('fc-stats-advanced-subject')).toHaveLength(0);
  });

  it('sends the switches that are in the URL, and changes them from the checkboxes', async () => {
    const page = await openPage(`${BASE}?categories=1&products=1&logs=1`);
    await check(page, { categories: true, products: true, logs: true, days: false });
    const boxes = [
      ...page.root.querySelectorAll<HTMLInputElement>('.switches input[type=checkbox]'),
    ];
    expect(boxes.map((box) => box.checked)).toEqual([false, true, true, true]);
    boxes[0]!.click();
    await page.settle();
    expect(TestBed.inject(Router).url).toContain('days=1');
    await check(page, { days: true });
    boxes[1]!.click();
    await page.settle();
    expect(TestBed.inject(Router).url).not.toContain('categories');
    await check(page, { categories: false });
  });

  it('shows the day detail in the export only for a period longer than 62 days', async () => {
    const page = await openPage(`${BASE}?period=thisYear&days=1`);
    await check(page, { days: false });
    expect(page.root.querySelector('.notice')!.textContent).toContain(
      'STATS.ADVANCED.DAYS_IN_EXPORT',
    );
    expect(page.instance()['exportSource']()).toEqual({
      query: { period: 'thisYear', days: true, categories: false, products: false, logs: false },
    });
  });

  it('has no notice for a period that fits, and no export before the answer', async () => {
    const page = await openPage(`${BASE}?from=2026-10-01&to=2026-11-30&days=1`);
    expect(page.instance()['exportSource']()).toBeNull();
    await check(page, { days: true });
    expect(page.root.querySelector('.notice')).toBeNull();
    expect(page.instance()['exportSource']()).not.toBeNull();
  });

  it('sends nothing, and has nothing to export, while the filters are not valid', async () => {
    const page = await openPage(`${BASE}?period=custom&from=2026-11-01`);
    expect(backend().match(REPORT_URL)).toHaveLength(0);
    expect(page.instance()['exportSource']()).toBeNull();
    expect(page.instance()['daysInExport']()).toBe(false);
  });

  it('limits the report to the operators chosen', async () => {
    const page = await openPage(`${BASE}?operators=${U1}`);
    expect(await check(page, { filters: { operators: [U1] } })).toBeDefined();
    const boxes = page.root.querySelectorAll<HTMLInputElement>('fc-stats-operator-filter input');
    expect(boxes[0]!.checked).toBe(true);
    boxes[0]!.click();
    await page.settle();
    expect(await check(page, {})).not.toHaveProperty('filters');
    expect(TestBed.inject(Router).url).not.toContain('operators');
  });

  it('chooses an operator from the list, in the URL', async () => {
    const page = await openPage();
    await page.answer();
    page.root.querySelector<HTMLInputElement>('fc-stats-operator-filter input')!.click();
    await page.settle();
    expect(TestBed.inject(Router).url).toContain(`operators=${U1}`);
    await check(page, { filters: { operators: [U1] } });
  });

  it('draws no heading for the companies or places an answer does not have', async () => {
    const page = await openPage();
    await page.answer(answerOf({ blocks: { grand: block(1), companies: [], places: [] } }));
    expect(page.root.querySelectorAll('.subjects h2')).toHaveLength(0);
  });

  it('says when the operators cannot be read, and reads them again', async () => {
    const page = await openPage(BASE, 'fail');
    expect(page.instance()['usersState']()).toBe('error');
    page.root.querySelector<HTMLElement>('fc-stats-operator-filter [role=alert] + button')!.click();
    await page.settle();
    backend()
      .expectOne((request) => request.url === USERS_URL)
      .flush({ data: [user(U1)], page: { limit: 100, next: null } });
    await page.settle();
    expect(page.instance()['usersState']()).toBe('ready');
    await page.answer();
  });

  it('limits the report to the customers chosen, searched among the contacts, and keeps their names', async () => {
    const page = await openPage();
    await page.answer();
    const filter = page.harness.fixture.debugElement.query(By.css('fc-stats-customer-filter'));
    expect(await page.instance()['searchCustomers']('abc')).toEqual([
      { value: C1, label: 'Cliente abc' },
    ]);
    expect(page.search).toHaveBeenCalledWith(STATS_GROUP, 'abc');
    filter.triggerEventHandler('add', { value: C1, label: 'Mario Rossi' });
    await page.settle();
    await check(page, { filters: { customers: [C1] } });
    expect(page.root.querySelector('.chosen li span')!.textContent).toBe('Mario Rossi');
    // the same customer again changes nothing
    page.instance()['addCustomer']({ value: C1, label: 'Mario Rossi' });
    await page.settle();
    filter.triggerEventHandler('remove', C1);
    await page.settle();
    expect(await check(page, {})).not.toHaveProperty('filters');
  });

  it('keeps the logs out of a report limited to customers', async () => {
    const page = await openPage(`${BASE}?logs=1&customers=${C1},${C2}&operators=${U1}`);
    await check(page, { logs: false, filters: { operators: [U1], customers: [C1, C2] } });
    const logs = page.root.querySelectorAll<HTMLInputElement>('.switches input')[3]!;
    expect(logs.disabled).toBe(true);
    expect(logs.checked).toBe(false);
    expect(page.root.querySelector('.switches')!.textContent).toContain(
      'STATS.ADVANCED.LOGS_BLOCKED',
    );
    expect(page.root.querySelector('.chosen li span')!.textContent).toBe(
      'STATS.ADVANCED.CUSTOMER_UNKNOWN',
    );
  });

  it('stops offering customers at the most a request can name', async () => {
    const ids = Array.from(
      { length: 50 },
      (_, index) => `665f1c2e9b1d4a0012ab${String(index + 1000).padStart(4, '0')}`,
    );
    const page = await openPage(`${BASE}?customers=${ids.join(',')}`);
    await page.answer();
    expect(page.root.querySelector('fc-search-combobox')).toBeNull();
    expect(page.root.querySelector('.full')!.textContent).toContain('CUSTOMERS_FULL');
    page.instance()['addCustomer']({ value: C1, label: 'x' });
    await page.settle();
    expect(TestBed.inject(Router).url).not.toContain(C1);
  });

  it('says which of the logs and documents the answer leaves out', async () => {
    const page = await openPage();
    await page.answer(
      answerOf({
        logs: { included: true, retentionDays: 30, beyondRetention: true },
        omitted: ['creditNotes', 'deferredInvoices'],
      }),
    );
    const notices = [...page.root.querySelectorAll('.subjects .notice')].map(
      (node) => node.textContent!,
    );
    expect(notices[0]).toContain('{"days":30}');
    expect(notices[1]).toContain('STATS.ADVANCED.OMITTED_NOTICE');
  });

  it('shows a failure of the report, and asks again on retry', async () => {
    const page = await openPage();
    page
      .request()
      .flush(
        { error: { code: 'VALIDATION_ERROR', message: 'no', requestId: 'r1' } },
        { status: 422, statusText: 'Unprocessable' },
      );
    await page.settle();
    const card = page.root.querySelector('fc-widget-card')!;
    expect(card.querySelector('h2')!.textContent).toContain('STATS.ADVANCED.TITLE');
    expect(card.textContent).toContain('STATS.ERROR.VALIDATION');
    expect(page.root.querySelector('fc-stats-advanced-subject')).toBeNull();
    card.querySelector<HTMLElement>('button')!.click();
    await page.settle();
    await page.answer();
    expect(page.root.querySelector('fc-widget-card .state')).toBeNull();
    expect(page.root.querySelector('fc-stats-advanced-subject')).not.toBeNull();
  });

  it('shows the progress of a running report, and the cancel of it', async () => {
    const page = await openPage();
    const request = page.request();
    expect(page.root.querySelector('fc-widget-card fc-stats-extraction-status')).not.toBeNull();
    page.root.querySelector<HTMLElement>('fc-stats-extraction-status button')!.click();
    await page.settle();
    expect(request.cancelled).toBe(true);
    expect(page.root.querySelector('fc-stats-extraction-status')!.textContent).toContain(
      'STATS.PROGRESS.CANCELLED',
    );
    page.root.querySelector<HTMLElement>('fc-stats-extraction-status button')!.click();
    await page.settle();
    await page.answer();
    expect(page.root.querySelector('fc-stats-extraction-status')).toBeNull();
  });

  it('draws each item as a card with the subject and the days under its title', async () => {
    const page = await openPage();
    await page.answer();
    const cards = [...page.subject('STATS.ADVANCED.GRAND').querySelectorAll('fc-widget-card')];
    expect(cards.map((card) => card.getAttribute('data-span'))).toEqual(['full', 'full']);
    expect(cards[0]!.querySelector('.subtitle')!.textContent).toContain('STATS.ADVANCED.GRAND');
    expect(cards[0]!.querySelector('.subtitle')!.textContent).toContain('STATS.COMPARISON.RANGE');
  });

  it('puts the cards of the items of one row of values side by side, and a lone one on the whole row', async () => {
    const page = await openPage();
    const small = (id: string): ReportItem => ({
      id,
      columns: ['revenue'],
      rows: [{ key: null, label: null, values: { revenue: 1 } }],
    });
    await page.answer(
      answerOf({
        blocks: {
          ...answerOf().blocks,
          grand: { items: [small('sales'), small('tips'), channels, small('discounts')] },
        },
      }),
    );
    const spans = [...page.subject('STATS.ADVANCED.GRAND').querySelectorAll('fc-widget-card')].map(
      (card) => card.getAttribute('data-span'),
    );
    expect(spans).toEqual(['half', 'half', 'full', 'full']);
  });

  it('saves the CSV of one card: its table, with the days and the subject', async () => {
    const page = await openPage();
    const save = vi.spyOn(TestBed.inject(StatsExportApi), 'saveText').mockImplementation(() => {});
    await page.answer();
    const card = page.subject('STATS.ADVANCED.GRAND').querySelector('fc-widget-card')!;
    [...card.querySelectorAll('button')]
      .find((button) => button.textContent!.includes('SHARED.WIDGET_CARD.EXPORT_CSV'))!
      .click();
    expect(save).toHaveBeenCalledTimes(1);
    const [text, type, name] = save.mock.calls[0]!;
    expect(type).toBe('text/csv;charset=utf-8');
    expect(name).toBe('stats-advanced-item-sales-2026-11-01_2026-11-30.csv');
    expect(text).toContain('"STATS.ADVANCED.ITEM.sales"');
    expect(text).toContain('"STATS.CARD.CSV_PERIOD";"STATS.COMPARISON.RANGE');
    expect(text).toContain('"STATS.ADVANCED.SUBJECT";"STATS.ADVANCED.GRAND"');
    expect(text).toContain('"STATS.ADVANCED.MEASURE.revenue"');
  });

  it('says the warnings about the report inside the grand total, before its cards', async () => {
    const page = await openPage();
    await page.answer(
      answerOf({
        logs: { included: true, retentionDays: 30, beyondRetention: true },
        omitted: ['creditNotes'],
      }),
    );
    const grand = page.subject('STATS.ADVANCED.GRAND');
    const notices = grand.querySelectorAll('.body > .notice');
    expect(notices).toHaveLength(2);
    expect(
      notices[1]!.compareDocumentPosition(grand.querySelector('fc-stats-advanced-items')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(page.subject('Bar Roma').querySelector('.notice')).toBeNull();
  });

  it('exports through the route of the advanced report', async () => {
    const page = await openPage();
    await page.answer();
    expect(
      page.harness.fixture.debugElement.query(By.css('fc-stats-export')).componentInstance.route(),
    ).toBe('advanced-report/export');
  });
});
