import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { OPERATORS_VIEWS, operatorsTabOf, SENT_TABS } from './operators-views';

const BASE = `/groups/${STATS_GROUP}/stats/operators`;
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const U1 = '665f1c2e9b1d4a0012ab3601';
const U2 = '665f1c2e9b1d4a0012ab3602';
const U3 = '665f1c2e9b1d4a0012ab3603';
const P1 = '665f1c2e9b1d4a0012ab3421';

const user = (id: string, extra: object = {}) => ({
  id,
  username: `user-${id.slice(-2)}`,
  firstName: null,
  lastName: null,
  hiddenInStats: false,
  ...extra,
});

async function openPage(url: string, users: object[] | 'fail' = []) {
  const page = await open(url);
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
  return page;
}

const bodyOf = (request: { request: { body: unknown } }) =>
  request.request.body as { filters?: unknown; queries: { id: string }[] };

const USERS = [
  user(U1, { lastName: 'Rossi', firstName: 'Mario' }),
  user(U2, { lastName: 'Bianchi' }),
  user(U3, { hiddenInStats: true }),
];

describe('Operators', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, opens on the takings and asks for the whole group', async () => {
    const { root, request } = await openPage(BASE, USERS);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.OPERATORS.TAB.takings',
      'STATS.OPERATORS.TAB.sent',
      'STATS.OPERATORS.TAB.sentProducts',
      'STATS.OPERATORS.TAB.sentCategories',
      'STATS.OPERATORS.TAB.tips',
      'STATS.OPERATORS.TAB.attention',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.OPERATORS.TAB.takings',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    const sent = request();
    expect(bodyOf(sent)).toMatchObject({ queries: OPERATORS_VIEWS.takings.queries });
    expect(bodyOf(sent)).not.toHaveProperty('filters');
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('changes tab from the tab list, in the URL', async () => {
    const { answer, root, request, settle } = await openPage(BASE, USERS);
    await answer(statsAnswer({}));
    root.querySelectorAll<HTMLElement>('[role=tab]')[4].click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off&tab=tips`);
    request().flush(statsStreamText(statsAnswer({})));
  });

  it('offers the operators that are not hidden from the statistics, by surname and name', async () => {
    const { root, answer } = await openPage(BASE, USERS);
    await answer(statsAnswer({}));
    expect(
      [...root.querySelectorAll('fc-stats-operator-filter fc-checkbox label')].map((label) =>
        label.textContent!.trim(),
      ),
    ).toEqual(['Rossi Mario', 'Bianchi']);
  });

  it('draws the takings by operator and store, the hidden operators summed in one row, and the totals', async () => {
    const { answer, section } = await openPage(BASE, USERS);
    await answer(
      statsAnswer({
        operators: statsResult([{ operator: U1, operatorLabel: 'Rossi Mario', revenue: 30 }]),
        placeOperator: statsResult(
          [
            {
              operator: U1,
              operatorLabel: 'Rossi Mario',
              place: P1,
              placeLabel: 'Bar Roma',
              salesCount: 3,
              cash: 10,
              electronic: 20,
              cheque: 0,
              tickets: 0,
              fidelityCredit: 0,
              unpaid: 0,
              refundAmount: 2,
              revenue: 28,
            },
            {
              operator: U3,
              operatorHidden: true,
              place: P1,
              placeLabel: 'Bar Roma',
              salesCount: 1,
              cash: 4,
              revenue: 4,
            },
            { operator: null, place: P1, placeLabel: 'Bar Roma', salesCount: 1, revenue: 1 },
          ],
          { salesCount: 5, cash: 14, electronic: 20, refundAmount: 2, revenue: 33 },
        ),
      }),
    );
    expect(section('STATS.SECTION.REVENUE_BY_OPERATOR').querySelector('fc-chart')).not.toBeNull();
    const table = section('STATS.SECTION.OPERATOR_PLACE');
    expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.OPERATORS_NOTE');
    expect(cells(table)).toEqual([
      [
        'Rossi Mario',
        'Bar Roma',
        '3',
        '60%',
        '10,00 €',
        '20,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '2,00 €',
        '28,00 €',
      ],
      [
        'STATS.OPERATOR.NONE',
        'Bar Roma',
        '1',
        '20%',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '1,00 €',
      ],
      [
        'STATS.OPERATOR.HIDDEN',
        'Bar Roma',
        '1',
        '20%',
        '4,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '4,00 €',
      ],
    ]);
    expect(cells(table, 'tfoot')[0].slice(0, 3)).toEqual(['STATS.TOTAL', '', '5']);
  });

  it('limits the takings to the operators chosen, in the URL, and goes back to all of them', async () => {
    const { root, answer, request, settle } = await openPage(BASE, USERS);
    await answer(statsAnswer({}));
    const boxes = () => [
      ...root.querySelectorAll<HTMLInputElement>('fc-stats-operator-filter input[type=checkbox]'),
    ];
    boxes()[0].click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off&operators=${U1}`);
    let sent = request();
    expect(bodyOf(sent).filters).toEqual({ operators: [U1] });
    sent.flush(statsStreamText(statsAnswer({})));
    await settle();
    root.querySelector<HTMLButtonElement>('fc-stats-operator-filter .panel button')!.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off`);
    sent = request();
    expect(bodyOf(sent)).not.toHaveProperty('filters');
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('ignores what is not an id in the URL and repeats nothing', async () => {
    const { request } = await openPage(`${BASE}?operators=pippo,${U1},${U1}&tab=tips`, USERS);
    const sent = request();
    expect(bodyOf(sent).filters).toEqual({ operators: [U1] });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('filters the sent products by who sent them', async () => {
    const { request } = await openPage(`${BASE}?operators=${U2}&tab=sentCategories`, USERS);
    const sent = request();
    expect(bodyOf(sent).filters).toEqual({ sentBy: [U2] });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the products sent by operator and store, opens an operator in the sent products and sums the hidden ones', async () => {
    const { answer, section, request, settle, root } = await openPage(`${BASE}?tab=sent`, USERS);
    await answer(
      statsAnswer({
        sent: statsResult(
          [
            {
              sentBy: U1,
              sentByLabel: 'Rossi Mario',
              place: P1,
              placeLabel: 'Bar Roma',
              quantity: 4,
              lineRevenue: 20,
              lineNet: 18,
              commission: 1.8,
            },
            {
              sentBy: U3,
              sentByHidden: true,
              place: P1,
              placeLabel: 'Bar Roma',
              quantity: 1,
              lineRevenue: 2,
              lineNet: 2,
              commission: 0,
            },
          ],
          { quantity: 5, lineRevenue: 22, lineNet: 20, commission: 1.8 },
        ),
      }),
    );
    const table = section('STATS.SECTION.SENT_PLACE');
    expect(cells(table)).toEqual([
      ['Rossi Mario', 'Bar Roma', '4', '80%', '20,00 €', '18,00 €', '1,80 €'],
      ['STATS.OPERATOR.HIDDEN', 'Bar Roma', '1', '20%', '2,00 €', '2,00 €', '0,00 €'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([
      ['STATS.TOTAL', '', '5', '100%', '22,00 €', '20,00 €', '1,80 €'],
    ]);
    table.querySelector<HTMLButtonElement>('tbody .link')!.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?tab=sentProducts&vs=off&operators=${U1}`);
    const sent = request();
    expect(bodyOf(sent).filters).toEqual({ sentBy: [U1] });
    expect(bodyOf(sent).queries.map((query) => query.id)).toEqual(['sentProducts']);
    sent.flush(statsStreamText(statsAnswer({})));
    expect(root.querySelector('fc-stats-operators')).not.toBeNull();
  });

  it('draws the sent products and categories with the effective commission', async () => {
    const products = await openPage(`${BASE}?tab=sentProducts`, USERS);
    await products.answer(
      statsAnswer({
        sentProducts: statsResult(
          [
            {
              sentBy: U1,
              sentByLabel: 'Rossi Mario',
              product: 'a',
              productName: 'Caffè',
              quantity: 4,
              lineRevenue: 20,
              lineNet: 20,
              commission: 2,
            },
          ],
          { quantity: 4, lineRevenue: 20, lineNet: 20, commission: 2 },
        ),
      }),
    );
    const table = products.section('STATS.SECTION.SENT_PRODUCTS');
    expect(cells(table)).toEqual([
      ['Rossi Mario', 'Caffè', '4', '100%', '20,00 €', '20,00 €', '2,00 €', '10%'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([
      ['STATS.TOTAL', '', '4', '100%', '20,00 €', '20,00 €', '2,00 €', '10%'],
    ]);
  });

  it('draws the sent categories', async () => {
    const page = await openPage(`${BASE}?tab=sentCategories`, USERS);
    await page.answer(
      statsAnswer({
        sentCategories: statsResult(
          [
            {
              sentBy: U1,
              sentByLabel: 'Rossi Mario',
              category: 'c1',
              categoryLabel: 'Bibite',
              quantity: 2,
              lineRevenue: 8,
              lineNet: 0,
              commission: 0,
            },
          ],
          {},
        ),
      }),
    );
    const table = page.section('STATS.SECTION.SENT_CATEGORIES');
    expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.SENT_CATEGORIES_NOTE');
    expect(cells(table)).toEqual([
      ['Rossi Mario', 'Bibite', '2', '–', '8,00 €', '0,00 €', '0,00 €', '–'],
    ]);
  });

  it('draws the tips by operator and store with their average', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=tips`, USERS);
    await answer(
      statsAnswer({
        tips: statsResult(
          [
            {
              operator: U1,
              operatorLabel: 'Rossi Mario',
              place: P1,
              placeLabel: 'Bar Roma',
              tipsCount: 3,
              tips: 9,
            },
            {
              operator: U3,
              operatorHidden: true,
              place: P1,
              placeLabel: 'Bar Roma',
              tipsCount: 0,
              tips: 0,
            },
          ],
          { tipsCount: 3, tips: 9 },
        ),
      }),
    );
    const table = section('STATS.SECTION.TIPS');
    expect(cells(table)).toEqual([
      ['Rossi Mario', 'Bar Roma', '3', '100%', '3,00 €', '9,00 €'],
      ['STATS.OPERATOR.HIDDEN', 'Bar Roma', '0', '0%', '–', '0,00 €'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([['STATS.TOTAL', '', '3', '100%', '3,00 €', '9,00 €']]);
  });

  it('says so when the operators cannot be read, and reads them again on request', async () => {
    const { root, answer, settle } = await openPage(BASE, 'fail');
    await answer(statsAnswer({}));
    expect(root.querySelector('fc-stats-operator-filter [role=alert]')!.textContent).toBe(
      'STATS.OPERATORS.ERROR',
    );
    root.querySelector<HTMLButtonElement>('fc-stats-operator-filter .panel button')!.click();
    await settle();
    backend()
      .expectOne((request) => request.url === USERS_URL)
      .flush({ data: [user(U1, { lastName: 'Rossi' })], page: { limit: 100, next: null } });
    await settle();
    expect(root.querySelectorAll('fc-stats-operator-filter fc-checkbox')).toHaveLength(1);
  });

  it('shows the loading state while the operators are read', async () => {
    const page = await open(BASE);
    expect(page.root.querySelector('fc-stats-operator-filter [role=status]')).not.toBeNull();
    backend()
      .expectOne((request) => request.url === USERS_URL)
      .flush({ data: [], page: { limit: 100, next: null } });
    backend()
      .expectOne(`${API}/v1/groups/${STATS_GROUP}/stats/query/stream`)
      .flush(statsStreamText(statsAnswer({})));
  });
});

describe('the views of the operators', () => {
  it('knows the tabs, falls back to the takings and says which are of the sent products', () => {
    expect(operatorsTabOf('tips')).toBe('tips');
    expect(operatorsTabOf('nope')).toBe('takings');
    expect(operatorsTabOf(undefined)).toBe('takings');
    expect([...SENT_TABS]).toEqual(['sent', 'sentProducts', 'sentCategories']);
  });

  it('names the guide of every block, one per block', () => {
    const expected: Record<string, Record<string, string>> = {
      takings: { operators: 'operators.revenue', placeOperator: 'operators.placeOperator' },
      sent: { sent: 'operators.sent' },
      sentProducts: { sentProducts: 'operators.sentProducts' },
      sentCategories: { sentCategories: 'operators.sentCategories' },
      tips: { tips: 'operators.tips', tipsTime: 'operators.tipsTime' },
      attention: { attention: 'operators.attention' },
    };
    for (const [tab, view] of Object.entries(OPERATORS_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
  });
});
