import { TestBed } from '@angular/core/testing';
import { EMPTY } from 'rxjs';
import {
  openStatsPage as open,
  plainText as plain,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { backend } from '../../../../testing/api';
import { StatsExportApi } from '../stats-export-api';
import { PAYMENTS_VIEWS } from './payments-views';

const BASE = `/groups/${STATS_GROUP}/stats/payments`;
const P1 = '665f1c2e9b1d4a0012ab3421';

describe('Payments', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the methods', async () => {
    const { root, request } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.PAYMENTS.TAB.methods',
      'STATS.PAYMENTS.TAB.invoices',
      'STATS.PAYMENTS.TAB.terminals',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.PAYMENTS.TAB.methods',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    const sent = request();
    expect(sent.request.body).toMatchObject({ queries: PAYMENTS_VIEWS.methods.queries });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  describe('the methods', () => {
    const ANSWER = statsAnswer({
      methodType: statsResult(
        [
          { paymentChannel: 'cash', documentType: 'receipt', paymentAmount: 30 },
          { paymentChannel: 'cash', documentType: 'invoice', paymentAmount: 10 },
          { paymentChannel: 'electronic', documentType: 'receipt', paymentAmount: 20 },
          { paymentChannel: 'unpaid', documentType: 'charge', paymentAmount: 5 },
        ],
        { paymentAmount: 65 },
      ),
      methods: statsResult(
        [
          { paymentChannel: 'cash', paymentAmount: 40 },
          { paymentChannel: 'electronic', paymentAmount: 20 },
        ],
        { paymentAmount: 60 },
      ),
      channels: statsResult(
        [{ paymentType: 'c1', paymentTypeLabel: 'Satispay', salesCount: 5, revenue: 20 }],
        {
          salesCount: 5,
          revenue: 20,
        },
      ),
      placeChannel: statsResult(
        [
          { place: P1, placeLabel: 'Bar Roma', paymentType: null, salesCount: 2, revenue: 8 },
          { place: P1, placeLabel: 'Bar Roma', paymentType: 'c9', salesCount: 1, revenue: 4 },
        ],
        { salesCount: 3, revenue: 12 },
      ),
      specific: statsResult(
        [
          {
            specificPayment: 'Buono pasto',
            specificPaymentType: 'electronic',
            specificPaymentAmount: 9,
            salesCount: 3,
          },
        ],
        { specificPaymentAmount: 9, salesCount: 3 },
      ),
      placeSpecific: statsResult(
        [
          {
            place: P1,
            placeLabel: 'Bar Roma',
            specificPayment: 'Mancia',
            specificPaymentType: 'cash',
            specificPaymentAmount: 2,
            salesCount: 1,
          },
          {
            place: P1,
            placeLabel: 'Bar Roma',
            specificPayment: 'Welfare',
            specificPaymentType: 'welfare',
            specificPaymentAmount: 1,
            salesCount: 1,
          },
        ],
        { specificPaymentAmount: 3, salesCount: 2 },
      ),
    });

    it('draws the methods by type of document with every method and the sums, the pie of the methods and the note', async () => {
      const { answer, section } = await open(BASE);
      await answer(ANSWER);
      const pivot = section('STATS.SECTION.METHOD_TYPE');
      expect(pivot.querySelector('.note')!.textContent).toBe('STATS.SECTION.METHODS_NOTE');
      expect(
        [...pivot.querySelectorAll('thead th')].map((cell) => cell.textContent!.trim()),
      ).toEqual([
        'STATS.COLUMN.paymentChannel',
        'STATS.CODE.documentType.receipt',
        'STATS.CODE.documentType.invoice',
        'STATS.CODE.documentType.charge',
        'STATS.TOTAL',
      ]);
      expect(cells(pivot).map((row) => row[0])).toEqual([
        'STATS.CODE.paymentChannel.cash',
        'STATS.CODE.paymentChannel.electronic',
        'STATS.CODE.paymentChannel.cheque',
        'STATS.CODE.paymentChannel.tickets',
        'STATS.CODE.paymentChannel.fidelityCredit',
        'STATS.CODE.paymentChannel.unpaid',
      ]);
      expect(cells(pivot)[0]).toEqual([
        'STATS.CODE.paymentChannel.cash',
        '30,00 €',
        '10,00 €',
        '0,00 €',
        '40,00 €',
      ]);
      expect(cells(pivot, 'tfoot')).toEqual([
        ['STATS.TOTAL', '50,00 €', '10,00 €', '5,00 €', '65,00 €'],
      ]);
      const methods = section('STATS.SECTION.METHODS');
      expect(methods.querySelector('fc-chart')).not.toBeNull();
      expect(methods.querySelector('fc-stats-table')).toBeNull();
    });

    it('adds the column of the quotes only when the answer has them', async () => {
      const { answer, section } = await open(BASE);
      await answer(
        statsAnswer({
          methodType: statsResult(
            [{ paymentChannel: 'cash', documentType: 'quote', paymentAmount: 7 }],
            {},
          ),
        }),
      );
      expect(
        [...section('STATS.SECTION.METHOD_TYPE').querySelectorAll('thead th')].map((cell) =>
          cell.textContent!.trim(),
        ),
      ).toContain('STATS.CODE.documentType.quote');
    });

    it('draws the channels by their current name and the stores by channel (none, deleted)', async () => {
      const { answer, section } = await open(BASE);
      await answer(ANSWER);
      expect(section('STATS.SECTION.CHANNELS').querySelector('fc-chart')).not.toBeNull();
      expect(cells(section('STATS.SECTION.PLACE_CHANNEL'))).toEqual([
        ['Bar Roma', 'STATS.PAYMENT_TYPE.NONE', '2', '66,7%', '8,00 €'],
        ['Bar Roma', 'STATS.PAYMENT_TYPE.DELETED', '1', '33,3%', '4,00 €'],
      ]);
    });

    it('draws the specific payments with their type: cash and electronic translated, any other as it is', async () => {
      const { answer, section } = await open(BASE);
      await answer(ANSWER);
      expect(section('STATS.SECTION.SPECIFIC').querySelector('fc-chart')).not.toBeNull();
      const table = section('STATS.SECTION.PLACE_SPECIFIC');
      expect(cells(table)).toEqual([
        ['Bar Roma', 'Mancia (STATS.CODE.paymentChannel.cash)', '1', '50%', '2,00 €'],
        ['Bar Roma', 'Welfare (welfare)', '1', '50%', '1,00 €'],
      ]);
      expect(cells(table, 'tfoot')).toEqual([['STATS.TOTAL', '', '2', '100%', '3,00 €']]);
    });

    it('exports the pivot as a table of its query, with the names of the methods and of the documents', async () => {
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
            sections: { query: string; columns: { key: string; values?: object }[] }[];
          };
        },
      ];
      expect(sent.report.sections.map((section) => section.query)).toEqual([
        'methodType',
        'methods',
        'channels',
        'placeChannel',
        'specific',
        'placeSpecific',
      ]);
      expect(sent.report.sections[0].columns.map((column) => column.key)).toEqual([
        'paymentChannel',
        'documentType',
        'paymentAmount',
      ]);
      expect(sent.report.sections[0].columns[1].values).toHaveProperty(
        'invoice',
        'STATS.CODE.documentType.invoice',
      );
    });
  });

  describe('the invoices', () => {
    it('draws the payments by method with their official name, "not indicated" for the invoices without payment, and the pie', async () => {
      const { answer, section } = await open(`${BASE}?tab=invoices`);
      await answer(
        statsAnswer({
          methods: statsResult(
            [
              { invoicePaymentMethod: 'MP05', invoicePaymentCount: 4, invoicePaymentAmount: 120 },
              { invoicePaymentMethod: null, invoicePaymentCount: 1, invoicePaymentAmount: 30 },
            ],
            { invoicePaymentCount: 5, invoicePaymentAmount: 150 },
          ),
          types: statsResult(
            [
              {
                invoiceType: 'TD01',
                invoiceCount: 4,
                invoicePaymentCount: 4,
                invoicePaymentAmount: 120,
              },
              {
                invoiceType: 'TD24',
                invoiceCount: 1,
                invoicePaymentCount: 1,
                invoicePaymentAmount: 30,
              },
              {
                invoiceType: 'TD16',
                invoiceCount: 1,
                invoicePaymentCount: 0,
                invoicePaymentAmount: 0,
              },
            ],
            { invoiceCount: 6, invoicePaymentCount: 5, invoicePaymentAmount: 150 },
          ),
          placeType: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                invoiceType: 'TD01',
                invoiceCount: 4,
                invoicePaymentAmount: 120,
              },
            ],
            { invoiceCount: 4, invoicePaymentAmount: 120 },
          ),
          placeMethod: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                invoicePaymentMethod: 'MP08',
                invoicePaymentCount: 2,
                invoicePaymentAmount: 60,
              },
            ],
            { invoicePaymentCount: 2, invoicePaymentAmount: 60 },
          ),
          typeMethod: statsResult(
            [
              {
                invoiceType: 'TD01',
                invoicePaymentMethod: 'MP05',
                invoicePaymentCount: 4,
                invoicePaymentAmount: 120,
              },
            ],
            { invoicePaymentCount: 4, invoicePaymentAmount: 120 },
          ),
        }),
      );
      const methods = section('STATS.SECTION.INVOICE_METHODS');
      expect(methods.querySelector('.note')!.textContent).toBe('STATS.SECTION.INVOICES_NOTE');
      expect(methods.querySelector('fc-chart')).not.toBeNull();
      expect(cells(methods)).toEqual([
        ['STATS.CODE.invoicePaymentMethod.MP05', '4', '120,00 €', '80%'],
        ['STATS.INVOICE_METHOD.NONE', '1', '30,00 €', '20%'],
      ]);
      expect(cells(methods, 'tfoot')).toEqual([['STATS.TOTAL', '5', '150,00 €', '100%']]);
      expect(cells(section('STATS.SECTION.INVOICE_TYPES'))).toEqual([
        ['STATS.CODE.invoiceType.TD01', '4', '66,7%', '4', '120,00 €'],
        ['STATS.CODE.invoiceType.TD24', '1', '16,7%', '1', '30,00 €'],
        ['TD16', '1', '16,7%', '0', '0,00 €'],
      ]);
      expect(cells(section('STATS.SECTION.PLACE_INVOICE_TYPE'))).toEqual([
        ['Bar Roma', 'STATS.CODE.invoiceType.TD01', '4', '100%', '120,00 €'],
      ]);
      expect(cells(section('STATS.SECTION.PLACE_INVOICE_METHOD'))).toEqual([
        ['Bar Roma', 'STATS.CODE.invoicePaymentMethod.MP08', '2', '100%', '60,00 €'],
      ]);
      expect(cells(section('STATS.SECTION.TYPE_INVOICE_METHOD'))).toEqual([
        [
          'STATS.CODE.invoiceType.TD01',
          'STATS.CODE.invoicePaymentMethod.MP05',
          '4',
          '100%',
          '120,00 €',
        ],
      ]);
    });
  });

  describe('the terminals', () => {
    it('lists the terminals by name or id, and the sales without one as such, totals included', async () => {
      const { answer, section } = await open(`${BASE}?tab=terminals`);
      await answer(
        statsAnswer({
          terminals: statsResult(
            [
              { posTerminal: 't1', posTerminalLabel: 'Dojo banco', salesCount: 3, electronic: 30 },
              { posTerminal: null, salesCount: 50, electronic: 500 },
            ],
            { salesCount: 53, electronic: 530 },
          ),
          placeTerminal: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                posTerminal: 't1',
                posTerminalLabel: 'Dojo banco',
                salesCount: 3,
                electronic: 30,
              },
              {
                place: P1,
                placeLabel: 'Bar Roma',
                posTerminal: 't2',
                salesCount: 1,
                electronic: 5,
              },
              {
                place: P1,
                placeLabel: 'Bar Roma',
                posTerminal: null,
                salesCount: 50,
                electronic: 500,
              },
            ],
            { salesCount: 54, electronic: 535 },
          ),
        }),
      );
      const pie = section('STATS.SECTION.TERMINALS');
      expect(pie.querySelector('fc-chart')).not.toBeNull();
      const table = section('STATS.SECTION.PLACE_TERMINAL');
      expect(cells(table)).toEqual([
        ['Bar Roma', 'Dojo banco', '3', '5,6%', '30,00 €', '10,00 €'],
        ['Bar Roma', 'STATS.POS_TERMINAL.UNNAMED {"id":"t2"}', '1', '1,9%', '5,00 €', '5,00 €'],
        ['Bar Roma', 'STATS.POS_TERMINAL.NONE', '50', '92,6%', '500,00 €', '10,00 €'],
      ]);
      expect(cells(table, 'tfoot')).toEqual([
        ['STATS.TOTAL', '', '54', '100%', plain('535,00 €'), plain('9,91 €')],
      ]);
    });

    it('shows a dash as the average of a terminal with no sales', async () => {
      const { answer, section } = await open(`${BASE}?tab=terminals`);
      await answer(
        statsAnswer({
          terminals: statsResult(
            [{ posTerminal: 't1', posTerminalLabel: 'Dojo banco', salesCount: 0, electronic: 12 }],
            { salesCount: 0, electronic: 12 },
          ),
          placeTerminal: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                posTerminal: 't1',
                posTerminalLabel: 'Dojo banco',
                salesCount: 0,
                electronic: 12,
              },
            ],
            { salesCount: 0, electronic: 12 },
          ),
        }),
      );
      const table = section('STATS.SECTION.PLACE_TERMINAL');
      expect(cells(table)[0]!.at(-1)).toBe('–');
      expect(cells(table, 'tfoot')[0]!.at(-1)).toBe('–');
    });
  });

  describe('the share over time', () => {
    const rows = (block: Element) =>
      [...block.querySelectorAll('fc-chart tbody tr')].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );

    it('asks for the methods and the channels by day, week or month, as the granularity says', async () => {
      const day = await open(BASE);
      const queries = (day.request().request.body as { queries: { id: string }[] }).queries;
      expect(queries.find((query) => query.id === 'methodTime')).toEqual({
        id: 'methodTime',
        measures: ['paymentAmount'],
        dimensions: ['day', 'paymentChannel'],
      });
      expect(queries.find((query) => query.id === 'typeTime')).toEqual({
        id: 'typeTime',
        measures: ['revenue'],
        dimensions: ['day', 'paymentType'],
      });
      TestBed.resetTestingModule();
      const month = await open(`${BASE}?grain=month`);
      const monthly = (
        month.request().request.body as { queries: { id: string; dimensions: string[] }[] }
      ).queries;
      expect(monthly.find((query) => query.id === 'methodTime')!.dimensions).toEqual([
        'month',
        'paymentChannel',
      ]);
      expect(monthly.find((query) => query.id === 'typeTime')!.dimensions).toEqual([
        'month',
        'paymentType',
      ]);
    });

    it('draws each period as 100%, with the amounts, and no area for a period with nothing', async () => {
      const { answer, section, root } = await open(BASE);
      await answer(
        statsAnswer({
          methodTime: statsResult([
            { day: '2026-11-01', paymentChannel: 'cash', paymentAmount: 10 },
            { day: '2026-11-01', paymentChannel: 'electronic', paymentAmount: 30 },
            { day: '2026-11-02', paymentChannel: 'cash', paymentAmount: 0 },
            { day: '2026-11-03', paymentChannel: 'cash', paymentAmount: 15 },
          ]),
          typeTime: statsResult([
            { day: '2026-11-01', paymentType: 'c1', paymentTypeLabel: 'Satispay', revenue: 5 },
            { day: '2026-11-01', paymentType: null, revenue: 15 },
          ]),
        }),
      );
      const methods = section('STATS.SECTION.METHOD_SHARE_TIME');
      expect(methods.querySelector('.note')!.textContent).toBe('STATS.SECTION.SHARE_TIME_NOTE');
      expect(
        [...methods.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim()),
      ).toEqual([
        'CHART.CATEGORY',
        'STATS.CODE.paymentChannel.electronic',
        'STATS.CODE.paymentChannel.cash',
      ]);
      expect(rows(methods)).toEqual([
        ['1 nov 2026', '75% (30,00 €)', '25% (10,00 €)'],
        ['2 nov 2026', '–', '–'],
        ['3 nov 2026', '0% (0,00 €)', '100% (15,00 €)'],
      ]);
      const channels = section('STATS.SECTION.CHANNEL_SHARE_TIME');
      expect(rows(channels)).toEqual([['1 nov 2026', '75% (15,00 €)', '25% (5,00 €)']]);
      expect(
        [...channels.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim()),
      ).toEqual(['CHART.CATEGORY', 'STATS.PAYMENT_TYPE.NONE', 'Satispay']);
      expect(root.querySelector('fc-stats-export')).not.toBeNull();
    });

    it('is not in the file of the methods: its queries are read, but no section of it is', async () => {
      const download = vi.fn(() => EMPTY);
      const { answer, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await answer(statsAnswer({}));
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[2]!.click();
      await settle();
      const [, sent] = download.mock.calls[0] as unknown as [
        string,
        { report: { sections: { query: string }[] } },
      ];
      expect(sent.report.sections.map((section) => section.query)).not.toContain('methodTime');
      expect(sent.report.sections.map((section) => section.query)).not.toContain('typeTime');
    });
  });

  it('opens on the methods for a tab that does not exist', async () => {
    const { request, root } = await open(`${BASE}?tab=nope`);
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe(
      'methodType',
    );
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.PAYMENTS.TAB.methods',
    );
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answer } = await open(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('methods');
    expect(STATS_QUERY_URL).toContain(STATS_GROUP);
  });
});
