import { EMPTY } from 'rxjs';
import { backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  plainText as plain,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { CUSTOMERS_VIEWS } from './customers-views';

const BASE = `/groups/${STATS_GROUP}/stats/customers`;
const P1 = '665f1c2e9b1d4a0012ab3421';

const row = (customer: string | null, revenue: number, extra: object = {}) => ({
  customer,
  salesCount: 1,
  cash: revenue,
  electronic: 0,
  cheque: 0,
  tickets: 0,
  fidelityCredit: 0,
  unpaid: 0,
  refundAmount: 0,
  revenue,
  averageTicket: revenue,
  ...extra,
});

const ANSWER = statsAnswer({
  distinct: statsResult([], { customersCount: 2 }),
  customers: statsResult(
    [
      row(null, 800, { salesCount: 90, averageTicket: 8.89 }),
      row('c1', 120, { customerLabel: 'Rossi' }),
      row('unregistered', 50),
      row('c3', 20),
      row('c2', 10, { customerLabel: 'Bianchi' }),
    ],
    { salesCount: 94, revenue: 1000 },
  ),
});

describe('Customers', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, opens on the customers and asks for the whole group', async () => {
    const { root, request } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.CUSTOMERS.TAB.customers',
      'STATS.CUSTOMERS.TAB.places',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.CUSTOMERS.TAB.customers',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    const sent = request();
    expect(sent.request.body).toMatchObject({ queries: CUSTOMERS_VIEWS.customers.queries });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('shows the distinct customers, the sold with a customer and its average ticket', async () => {
    const { answer, section } = await open(BASE);
    await answer(ANSWER);
    const figures = section('STATS.SECTION.CUSTOMER_FIGURES');
    expect([...figures.querySelectorAll('dd')].map((dd) => plain(dd.textContent!))).toEqual([
      '2',
      '200,00 €',
      '50,00 €',
    ]);
  });

  it('draws the ten best customers without the rows that are not customers', async () => {
    const { answer, section } = await open(BASE);
    await answer(ANSWER);
    const top = section('STATS.SECTION.CUSTOMERS_TOP');
    expect(top.querySelector('fc-chart')).not.toBeNull();
    expect(top.querySelector('fc-stats-table')).toBeNull();
    expect(
      [...top.querySelectorAll('fc-chart tbody tr')].map((line) =>
        [...line.children].map((cell) => plain(cell.textContent!.trim())),
      ),
    ).toEqual([
      ['Rossi', '120,00 €'],
      ['STATS.CUSTOMER.UNNAMED', '20,00 €'],
      ['Bianchi', '10,00 €'],
    ]);
  });

  it('lists a row per customer with the special rows, the shares and the totals', async () => {
    const { answer, section } = await open(BASE);
    await answer(ANSWER);
    const table = section('STATS.SECTION.CUSTOMERS');
    expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.CUSTOMERS_NOTE');
    expect([...table.querySelectorAll('thead th')].map((cell) => cell.textContent!.trim())).toEqual(
      [
        'STATS.COLUMN.customer',
        'STATS.COLUMN.salesCount',
        'STATS.COLUMN.cash',
        'STATS.COLUMN.electronic',
        'STATS.COLUMN.cheque',
        'STATS.COLUMN.tickets',
        'STATS.COLUMN.fidelityCredit',
        'STATS.COLUMN.unpaid',
        'STATS.COLUMN.refundAmount',
        'STATS.COLUMN.revenue',
        'STATS.COLUMN.averageTicket',
        'STATS.COLUMN.revenueShare',
      ],
    );
    const lines = cells(table);
    expect(lines.map((line) => [line[0], line[1], line[9], line[10], line[11]])).toEqual([
      ['STATS.CUSTOMER.NONE', '90', '800,00 €', '8,89 €', '80%'],
      ['Rossi', '1', '120,00 €', '120,00 €', '12%'],
      ['STATS.CUSTOMER.UNREGISTERED', '1', '50,00 €', '50,00 €', '5%'],
      ['STATS.CUSTOMER.UNNAMED', '1', '20,00 €', '20,00 €', '2%'],
      ['Bianchi', '1', '10,00 €', '10,00 €', '1%'],
    ]);
    expect(cells(table, 'tfoot')[0][11]).toBe('100%');
  });

  it('reads the customers by store in the second tab', async () => {
    const { answer, section } = await open(`${BASE}?tab=places`);
    await answer(
      statsAnswer({
        placeCustomers: statsResult(
          [row('c1', 30, { customerLabel: 'Rossi', place: P1, placeLabel: 'Bar Roma' })],
          { revenue: 60 },
        ),
      }),
    );
    const table = section('STATS.SECTION.CUSTOMER_PLACE');
    expect(cells(table).map((line) => [line[0], line[1], line[10], line[12]])).toEqual([
      ['Rossi', 'Bar Roma', '30,00 €', '50%'],
    ]);
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answer } = await open(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe(
      'placeCustomers',
    );
  });

  it('opens on the customers for a tab that does not exist', async () => {
    const { request } = await open(`${BASE}?tab=nope`);
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe(
      'distinct',
    );
  });

  it('exports the distinct customers and the table without the share, the special rows named', async () => {
    const download = vi.fn(() => EMPTY);
    const { answer, root, settle } = await open(BASE, [
      { provide: StatsExportApi, useValue: { download } },
    ]);
    await answer(ANSWER);
    root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
    await settle();
    root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[1].click();
    await settle();
    const [, sent] = download.mock.calls[0] as unknown as [
      string,
      {
        report: {
          sections: {
            query: string;
            columns: { key: string; none?: string; values?: object }[];
          }[];
        };
      },
    ];
    expect(sent.report.sections.map((section) => section.query)).toEqual(['distinct', 'customers']);
    expect(sent.report.sections[1].columns.map((column) => column.key)).not.toContain(
      'revenueShare',
    );
    expect(sent.report.sections[1].columns[0]).toMatchObject({
      key: 'customer',
      none: 'STATS.CUSTOMER.NONE',
      values: { unregistered: 'STATS.CUSTOMER.UNREGISTERED' },
    });
  });
});
