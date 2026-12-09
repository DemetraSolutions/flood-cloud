import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../../core/i18n/dictionary';
import { API, backend, failRequest } from '../../../../testing/api';
import {
  openStatsPage as open,
  pendingComparisons,
  pendingQueries,
  plainText,
  STATS_GROUP,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  viewAnswer,
} from '../../../../testing/stats';
import { attentionTableOf, CsvTexts } from '../stats-export-tables';
import { StatsFormat } from '../stats-format';
import { reportOf } from '../stats-spec';
import { AttentionResult, AttentionRow, AttentionSignal, AttentionSignalId } from '../stats-views';
import { OPERATORS_TABS, OPERATORS_VIEWS, operatorsTabOf } from './operators-views';

const BASE = `/groups/${STATS_GROUP}/stats/operators`;
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const VIEW_PATH = `/v1/groups/${STATS_GROUP}/stats/views/stream`;
const U1 = '665f1c2e9b1d4a0012ab3601';
const P1 = '665f1c2e9b1d4a0012ab3421';

const SIGNALS: readonly AttentionSignalId[] = [
  'refunds',
  'canceled',
  'productsSent',
  'tablesSent',
  'tablesPrebilling',
  'discount',
];

async function openPage(url: string) {
  const page = await open(url);
  backend()
    .expectOne((request) => request.url === USERS_URL)
    .flush({ data: [], page: { limit: 100, next: null } });
  // The block of the logs over time under the analysis reads its own query: nothing to say here.
  pendingQueries().forEach((request) =>
    request.flush(statsStreamText(statsAnswer({ logsTime: statsResult([]) }))),
  );
  await page.settle();
  return page;
}

const bodyOf = (request: { request: { body: unknown } }) => request.request.body as object;

/** What a cell of the table says: its value, what it is compared with, and whether it carries the flag. */
const figureOf = (cell: Element) => ({
  value: plainText(cell.querySelector('.value')!.textContent!.trim()),
  reference: plainText(cell.querySelector('.reference')?.textContent?.trim() ?? ''),
  flag: cell.querySelector('.flag')?.textContent?.trim() ?? '',
});

const place = { place: P1, placeLabel: 'Bar Roma' };

/** A signal: the amount, the ratio of the operator and of the store (1 being 100%) and the flag. */
const signal = (
  id: AttentionSignalId,
  amount: number,
  ratio: number | null,
  placeRatio: number | null,
  flagged = false,
): AttentionSignal => ({ id, amount, ratio, placeRatio, flagged });

/** The six signals of a row, in the order of the columns, from `[amount, ratio, placeRatio, flagged]`. */
const signalsOf = (
  figures: readonly (readonly [number, number | null, number | null, boolean?])[],
): AttentionSignal[] => figures.map((figure, index) => signal(SIGNALS[index], ...figure));

const rossi: AttentionRow = {
  operator: { operator: U1, operatorLabel: 'Rossi Mario' },
  place,
  salesCount: 50,
  revenue: 500,
  noSales: false,
  lowSales: false,
  signals: signalsOf([
    [15, 0.03, 0.01, true],
    [0, 0, 0],
    [30, 0.06, 0.1],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]),
  ticket: { value: 10, place: 10, flagged: false },
  flags: 1,
};

const bianchi: AttentionRow = {
  operator: { operator: '665f1c2e9b1d4a0012ab3602', operatorLabel: 'Bianchi' },
  place,
  salesCount: 5,
  revenue: 50,
  noSales: false,
  lowSales: true,
  signals: signalsOf([
    [50, 1, 0.01],
    [0, 0, 0],
    [0, 0, 0.1],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]),
  ticket: { value: 10, place: 10, flagged: false },
  flags: 0,
};

/** Verdi has no sale in the store: only the log names him. */
const verdi: AttentionRow = {
  operator: { operator: '665f1c2e9b1d4a0012ab3609', operatorLabel: 'Verdi' },
  place,
  salesCount: 0,
  revenue: 0,
  noSales: true,
  lowSales: true,
  signals: signalsOf([
    [0, null, 0.01],
    [0, null, 0],
    [40, null, 0.1],
    [0, null, 0],
    [0, null, 0],
    [0, null, 0],
  ]),
  ticket: { value: null, place: 10, flagged: false },
  flags: 0,
};

/** The operators hidden from the statistics of the store, one row. */
const hidden: AttentionRow = {
  operator: { operator: '__hidden__' },
  place,
  salesCount: 30,
  revenue: 300,
  noSales: false,
  lowSales: false,
  signals: signalsOf([
    [0, 0, 0.01],
    [0, 0, 0],
    [0, 0, 0.1],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]),
  ticket: { value: 10, place: 10, flagged: false },
  flags: 0,
};

const result = (rows: AttentionRow[], parts: Partial<AttentionResult> = {}): AttentionResult => ({
  minSales: 20,
  factor: 2,
  signals: SIGNALS,
  rows,
  analysed: 0,
  flagged: 0,
  noSales: 0,
  truncated: false,
  ...parts,
});

/** What the service derives from Rossi (flagged), Bianchi (five sales) and Verdi (log only). */
const RESULT = result([rossi, bianchi, verdi], { analysed: 1, flagged: 1, noSales: 1 });

describe('Operators: the Attenzione tab', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('asks for the view alone, once, with the period and the stores and nothing else', async () => {
    const { view, root } = await openPage(`${BASE}?tab=attention&operators=${U1}&vs=`);
    const sent = view();
    const body = bodyOf(sent);
    // One request, no query and no comparison, and the operators of the URL are not a filter here.
    expect(body).toMatchObject({ view: 'operatorAttention' });
    expect(body).not.toHaveProperty('filters');
    expect(body).not.toHaveProperty('tables');
    expect(body).not.toHaveProperty('reference');
    expect(body).not.toHaveProperty('params');
    expect(body).not.toHaveProperty('queries');
    expect(pendingQueries()).toEqual([]);
    expect(pendingComparisons()).toEqual([]);
    expect(root.querySelector('fc-stats-operator-filter')).toBeNull();
    expect(root.textContent).not.toContain('STATS.FILTER.COMPARE');
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.OPERATORS.TAB.attention',
    );
    sent.flush('');
  });

  it('never sends a reference, not even with a comparison chosen in the URL', async () => {
    const { view } = await openPage(`${BASE}?tab=attention&vs=year`);
    const sent = view();
    expect(bodyOf(sent)).toMatchObject({ view: 'operatorAttention' });
    expect(bodyOf(sent)).not.toHaveProperty('reference');
    expect(pendingComparisons()).toEqual([]);
    expect(pendingQueries()).toEqual([]);
    sent.flush('');
  });

  it('shows the extraction while the answer is read', async () => {
    const { view, root, settle } = await openPage(`${BASE}?tab=attention`);
    expect(root.querySelector('fc-stats-extraction-status')).not.toBeNull();
    view().flush('');
    await settle();
  });

  it('says there is nothing when the view has nothing to show', async () => {
    const { answerView, root } = await openPage(`${BASE}?tab=attention`);
    await answerView(viewAnswer('operatorAttention', null));
    expect(root.querySelector('fc-stats-extraction-status')).toBeNull();
    expect(root.querySelector('fc-stats-attention fc-empty-state')).not.toBeNull();
    expect(root.querySelector('fc-stats-attention table')).toBeNull();
  });

  it('says there is nothing when the result has no rows', async () => {
    const { answerView, root } = await openPage(`${BASE}?tab=attention`);
    await answerView(viewAnswer('operatorAttention', result([])));
    expect(root.querySelector('fc-stats-attention fc-empty-state')).not.toBeNull();
    expect(root.querySelector('fc-stats-attention table')).toBeNull();
  });

  it('shows the error of the server with the way to try again', async () => {
    const { root, settle } = await openPage(`${BASE}?tab=attention`);
    failRequest(backend(), VIEW_PATH, 'RATE_LIMITED');
    await settle();
    expect(root.textContent).toContain('STATS.ERROR.BUSY');
    expect(root.querySelector('fc-stats-attention table')).toBeNull();
  });

  it('draws the explanation, the two big numbers and a row per operator and store, the flagged ones first', async () => {
    const { answerView, section } = await openPage(`${BASE}?tab=attention`);
    await answerView(viewAnswer('operatorAttention', RESULT));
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
      ...SIGNALS.map((id) => `STATS.ATTENTION.SIGNAL.${id}`),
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

  it('names the operators hidden from the statistics as one row', async () => {
    const { answerView, section } = await openPage(`${BASE}?tab=attention`);
    await answerView(
      viewAnswer('operatorAttention', result([rossi, hidden], { analysed: 2, flagged: 1 })),
    );
    const block = section('STATS.SECTION.ATTENTION');
    const rows = [...block.querySelectorAll('tbody tr')];
    expect(rows.map((row) => row.querySelector('th')!.textContent!.trim())).toEqual([
      'Rossi Mario',
      'STATS.OPERATOR.HIDDEN',
    ]);
    expect(block.querySelector('fc-stats-attention .note')).toBeNull();
  });

  it('says when an answer was cut, and shows a dash for a store without an average', async () => {
    const { answerView, section } = await openPage(`${BASE}?tab=attention`);
    const cut: AttentionRow = {
      ...rossi,
      salesCount: 30,
      revenue: 300,
      signals: signalsOf([
        [3, 0.01, null],
        [0, 0, null],
        [0, 0, null],
        [0, 0, null],
        [0, 0, null],
        [0, 0, null],
      ]),
      ticket: { value: null, place: null, flagged: false },
      flags: 0,
    };
    await answerView(
      viewAnswer('operatorAttention', result([cut], { analysed: 1, truncated: true })),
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
    const { answerView, root, request, settle } = await openPage(`${BASE}?tab=attention`);
    await answerView(viewAnswer('operatorAttention', null));
    root.querySelectorAll<HTMLElement>('[role=tab]')[0].click();
    await settle();
    expect(root.querySelector('fc-stats-operator-filter')).not.toBeNull();
    request().flush('');
  });
});

describe('the CSV of the Attenzione block', () => {
  const texts: CsvTexts = {
    t: (key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`),
    format: {
      dimension: (dimension: string, row: Record<string, unknown>) =>
        String(row[`${dimension}Label`] ?? row[dimension] ?? ''),
    } as unknown as StatsFormat,
  };

  it('has the two big numbers of the result', () => {
    expect(attentionTableOf('figures', 'Attenzione', RESULT, texts).rows).toEqual([
      ['STATS.ATTENTION.ANALYSED', { kind: 'count', value: 1 }],
      ['STATS.ATTENTION.FLAGGED', { kind: 'count', value: 1 }],
    ]);
  });

  it('has a row per operator and store with each ratio next to the one of the store', () => {
    const table = attentionTableOf('table', 'Operatori', RESULT, texts);
    expect(table.columns).toContain(
      'STATS.ATTENTION.CSV.PLACE {"name":"STATS.ATTENTION.SIGNAL.refunds"}',
    );
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0]!.slice(0, 6)).toEqual([
      'Rossi Mario',
      'Bar Roma',
      { kind: 'count', value: 50 },
      { kind: 'amount', value: 500 },
      { kind: 'amount', value: 3 },
      { kind: 'amount', value: 1 },
    ]);
    expect(table.rows[0]).toHaveLength(table.columns.length);
  });

  it('has nothing without a result', () => {
    expect(attentionTableOf('table', 'Operatori', null, texts).rows).toEqual([]);
    expect(attentionTableOf('figures', 'Attenzione', null, texts).rows).toEqual([
      ['STATS.ATTENTION.ANALYSED', { kind: 'count', value: 0 }],
      ['STATS.ATTENTION.FLAGGED', { kind: 'count', value: 0 }],
    ]);
  });
});

describe('the Attenzione tab, its view and its texts', () => {
  const dictionary = flattenDictionary(
    JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
  );

  it('is a tab of the page that reads the view of the server, never compared', () => {
    expect(OPERATORS_TABS).toContain('attention');
    expect(operatorsTabOf('attention')).toBe('attention');
    expect(OPERATORS_VIEWS.attention.comparison).toBe('never');
    expect(OPERATORS_VIEWS.attention.server).toEqual({ view: 'operatorAttention' });
    expect(OPERATORS_VIEWS.attention.queries).toEqual([]);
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
    ...SIGNALS.map((id) => `STATS.ATTENTION.SIGNAL.${id}`),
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
