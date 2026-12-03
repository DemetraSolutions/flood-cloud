import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../../core/i18n/dictionary';
import { API, backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  plainText,
  STATS_COMPARE_URL,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  statsStreamText,
} from '../../../../testing/stats';
import { reportOf } from '../stats-spec';
import { ATTENTION_SIGNALS } from './attention';
import { OPERATORS_TABS, OPERATORS_VIEWS, operatorsTabOf } from './operators-views';

const BASE = `/groups/${STATS_GROUP}/stats/operators`;
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const U1 = '665f1c2e9b1d4a0012ab3601';
const U2 = '665f1c2e9b1d4a0012ab3602';
const U9 = '665f1c2e9b1d4a0012ab3609';
const P1 = '665f1c2e9b1d4a0012ab3421';

async function openPage(url: string) {
  const page = await open(url);
  backend()
    .expectOne((request) => request.url === USERS_URL)
    .flush({ data: [], page: { limit: 100, next: null } });
  await page.settle();
  return page;
}

const bodyOf = (request: { request: { body: unknown } }) =>
  request.request.body as { filters?: unknown; queries: { id: string; limit?: number }[] };

/** What a cell of the table says: its value, what it is compared with, and whether it carries the flag. */
const figureOf = (cell: Element) => ({
  value: plainText(cell.querySelector('.value')!.textContent!.trim()),
  reference: plainText(cell.querySelector('.reference')?.textContent?.trim() ?? ''),
  flag: cell.querySelector('.flag')?.textContent?.trim() ?? '',
});

const place = { place: P1, placeLabel: 'Bar Roma' };
const rossi = { operator: U1, operatorLabel: 'Rossi Mario', ...place };
const bianchi = { operator: U2, operatorLabel: 'Bianchi', ...place };
const ghost = { operator: U9, operatorLabel: 'Verdi', ...place };

const ANSWER = statsAnswer({
  sales: statsResult([
    {
      ...rossi,
      salesCount: 50,
      revenue: 500,
      averageTicket: 10,
      refundAmount: 15,
      canceledAmount: 0,
      discount: 0,
    },
    {
      ...bianchi,
      salesCount: 5,
      revenue: 50,
      averageTicket: 10,
      refundAmount: 50,
      canceledAmount: 0,
      discount: 0,
    },
  ]),
  salesByPlace: statsResult([
    {
      ...place,
      salesCount: 100,
      revenue: 1000,
      averageTicket: 10,
      refundAmount: 10,
      canceledAmount: 0,
      discount: 0,
    },
  ]),
  log: statsResult([
    { ...rossi, logDeletedProductsSentAmount: 30 },
    { ...ghost, logDeletedProductsSentAmount: 40 },
  ]),
  logByPlace: statsResult([{ ...place, logDeletedProductsSentAmount: 100 }]),
});

describe('Operators: the Attenzione tab', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('asks for the sales and the log by operator and store and by store, all of them and with no comparison', async () => {
    const { request, root } = await openPage(`${BASE}?tab=attention&operators=${U1}&vs=`);
    const sent = request();
    // The operators picked in the URL are not a filter here, and the picker is not offered.
    expect(bodyOf(sent)).not.toHaveProperty('filters');
    expect(bodyOf(sent).queries.map((query) => [query.id, query.limit])).toEqual([
      ['sales', 1000],
      ['salesByPlace', 1000],
      ['log', 1000],
      ['logByPlace', 1000],
    ]);
    backend().expectNone(STATS_COMPARE_URL);
    expect(root.querySelector('fc-stats-operator-filter')).toBeNull();
    expect(root.textContent).not.toContain('STATS.FILTER.COMPARE');
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.OPERATORS.TAB.attention',
    );
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('shows the loading state while the answer is read', async () => {
    const { request, root, settle } = await openPage(`${BASE}?tab=attention`);
    expect(root.querySelector('fc-stats-attention fc-skeleton')).not.toBeNull();
    request().flush(statsStreamText(statsAnswer({})));
    await settle();
    expect(root.querySelector('fc-stats-attention fc-skeleton')).toBeNull();
  });

  it('says there is nothing when the answers have no rows', async () => {
    const { answer, root } = await openPage(`${BASE}?tab=attention`);
    await answer(statsAnswer({}));
    expect(root.querySelector('fc-stats-attention fc-empty-state')).not.toBeNull();
    expect(root.querySelector('fc-stats-attention table')).toBeNull();
  });

  it('draws the explanation, the two big numbers and a row per operator and store, the flagged ones first', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=attention`);
    await answer(ANSWER);
    const block = section('STATS.SECTION.ATTENTION');
    expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.ATTENTION_NOTE');
    const figures = [...block.querySelectorAll('.figure')].map((figure) =>
      [...figure.children].map((child) => child.textContent!.trim()),
    );
    expect(figures).toEqual([
      ['STATS.ATTENTION.ANALYSED', '1', 'STATS.ATTENTION.ANALYSED_DETAIL {"count":20}'],
      ['STATS.ATTENTION.FLAGGED', '1', 'STATS.ATTENTION.FLAGGED_DETAIL'],
    ]);
    expect(
      [...block.querySelectorAll('thead th')].map((header) => header.textContent!.trim()),
    ).toEqual([
      'STATS.COLUMN.operator',
      'STATS.COLUMN.place',
      'STATS.COLUMN.salesCount',
      'STATS.COLUMN.revenue',
      ...ATTENTION_SIGNALS.map((signal) => `STATS.ATTENTION.SIGNAL.${signal.id}`),
      'STATS.COLUMN.averageTicket',
    ]);
    const rows = [...block.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(3);
    const [first, second, third] = rows;
    // Rossi: over twice the refunds of the store, flagged with words, not only with colour.
    expect(plainText(first.querySelector('th')!.textContent!.trim())).toBe('Rossi Mario');
    expect(
      [...first.querySelectorAll('td')]
        .slice(0, 3)
        .map((cell) => plainText(cell.textContent!.trim())),
    ).toEqual(['Bar Roma', '50', '500,00 €']);
    const cells = [...first.querySelectorAll('td')].slice(3).map(figureOf);
    expect(cells[0]).toEqual({
      value: '3%',
      reference: 'STATS.ATTENTION.AVERAGE {"value":"1%"}',
      flag: 'STATS.ATTENTION.FLAG',
    });
    expect(cells[1]).toMatchObject({ value: '0%', flag: '' });
    expect(cells[2]).toMatchObject({
      value: '6%',
      reference: 'STATS.ATTENTION.AVERAGE {"value":"10%"}',
      flag: '',
    });
    expect(cells[6]).toEqual({
      value: '10,00 €',
      reference: plainText('STATS.ATTENTION.AVERAGE {"value":"10,00 €"}'),
      flag: '',
    });
    expect(first.querySelector('td[data-flagged=true]')).toBe(first.querySelectorAll('td')[3]);
    expect(first.classList.contains('low')).toBe(false);
    expect(first.querySelector('.caveat')).toBeNull();
    // Bianchi: five sales, greyed and never flagged, whatever his refunds.
    expect(second.classList.contains('low')).toBe(true);
    expect(second.querySelector('th .caveat')!.textContent!.trim()).toBe(
      'STATS.ATTENTION.LOW_SALES {"count":20}',
    );
    expect(second.querySelector('.flag')).toBeNull();
    // Verdi: only in the log, the amounts and no percentage.
    expect(third.classList.contains('low')).toBe(true);
    expect(third.querySelector('th .caveat')!.textContent!.trim()).toBe('STATS.ATTENTION.NO_SALES');
    const logged = [...third.querySelectorAll('td')].slice(3).map(figureOf);
    expect(logged[2]).toEqual({
      value: '–',
      reference: plainText('STATS.ATTENTION.AMOUNT {"value":"40,00 €"}'),
      flag: '',
    });
    expect(logged[0]).toEqual({ value: '–', reference: '', flag: '' });
    expect(logged[6]).toMatchObject({ value: '–' });
    expect(block.querySelector('fc-stats-attention .note')!.textContent).toBe(
      'STATS.ATTENTION.NO_SALES_NOTE {"count":1}',
    );
  });

  it('says when an answer was cut, and shows a dash for a store without an average', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=attention`);
    await answer(
      statsAnswer({
        sales: statsResult(
          [
            {
              ...rossi,
              salesCount: 30,
              revenue: 300,
              refundAmount: 3,
              discount: 0,
              canceledAmount: 0,
            },
          ],
          {},
          true,
        ),
        salesByPlace: statsResult([]),
        log: statsResult([]),
        logByPlace: statsResult([]),
      }),
    );
    const block = section('STATS.SECTION.ATTENTION');
    expect(block.querySelector('fc-stats-attention .note')!.textContent).toBe(
      'STATS.ATTENTION.TRUNCATED',
    );
    const cells = [...block.querySelectorAll('tbody tr td')].slice(3).map(figureOf);
    expect(cells[0]).toEqual({
      value: '1%',
      reference: 'STATS.ATTENTION.AVERAGE {"value":"–"}',
      flag: '',
    });
    expect(cells[6]).toEqual({
      value: '–',
      reference: 'STATS.ATTENTION.AVERAGE {"value":"–"}',
      flag: '',
    });
  });

  it('changes the tab in the URL like the other tabs and leaves it for the takings', async () => {
    const { answer, root, request, settle } = await openPage(`${BASE}?tab=attention`);
    await answer(statsAnswer({}));
    root.querySelectorAll<HTMLElement>('[role=tab]')[0].click();
    await settle();
    expect(root.querySelector('fc-stats-operator-filter')).not.toBeNull();
    request().flush(statsStreamText(statsAnswer({})));
  });
});

describe('the Attenzione tab, its view and its texts', () => {
  const dictionary = flattenDictionary(
    JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
  );

  it('is a tab of the page that reads the plain query', () => {
    expect(OPERATORS_TABS).toContain('attention');
    expect(operatorsTabOf('attention')).toBe('attention');
    expect(OPERATORS_VIEWS.attention.comparison).toBe('never');
  });

  it('has nothing for a file: the analysis is only on the page', () => {
    const texts = { t: (key: string) => key, code: (_dimension: unknown, value: string) => value };
    expect(reportOf(OPERATORS_VIEWS.attention, texts as never).sections).toEqual([]);
  });

  it.each([
    'STATS.OPERATORS.TAB.attention',
    'STATS.OPERATORS.REPORT_TITLE.ATTENTION',
    'STATS.SECTION.ATTENTION',
    'STATS.SECTION.ATTENTION_NOTE',
    ...ATTENTION_SIGNALS.map((signal) => `STATS.ATTENTION.SIGNAL.${signal.id}`),
    ...[
      'AVERAGE',
      'AMOUNT',
      'FLAG',
      'LOW_SALES',
      'NO_SALES',
      'ANALYSED',
      'ANALYSED_DETAIL',
      'FLAGGED',
      'FLAGGED_DETAIL',
      'NO_SALES_NOTE',
      'TRUNCATED',
    ].map((key) => `STATS.ATTENTION.${key}`),
  ])('has the text %s', (key) => {
    expect(dictionary.get(key)).toBeTruthy();
  });

  it('has the title and the note of the view', () => {
    const view = OPERATORS_VIEWS.attention;
    expect(dictionary.get(view.title)).toBeTruthy();
    for (const section of view.sections) {
      expect(dictionary.get(section.title)).toBeTruthy();
      expect(dictionary.get((section as { note: string }).note)).toBeTruthy();
    }
  });
});
