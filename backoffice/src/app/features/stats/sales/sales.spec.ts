import { EMPTY } from 'rxjs';
import { HttpEventType } from '@angular/common/http';
import { backend } from '../../../../testing/api';
import {
  openStats,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { SALES_VIEWS } from './sales-views';

const BASE = `/groups/${STATS_GROUP}/stats/sales`;
const P1 = '665f1c2e9b1d4a0012ab3421';
const P2 = '665f1c2e9b1d4a0012ab3422';

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ');

async function open(url: string, providers: Parameters<typeof openStats>[1] = {}) {
  const page = await openStats(url, providers);
  return {
    ...page,
    /** The request of the page. */
    request: () => backend().expectOne(STATS_QUERY_URL),
    async answer(body: ReturnType<typeof statsAnswer>) {
      backend().expectOne(STATS_QUERY_URL).flush(statsStreamText(body));
      await page.settle();
    },
    section: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-section')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
  };
}

/** The cells of the rows (or of the totals line) of the table of a block. */
function cells(block: Element, part: 'tbody' | 'tfoot' = 'tbody') {
  return [...block.querySelectorAll(`fc-stats-table ${part} tr`)].map((row) =>
    [...row.children].map((cell) => plain(cell.textContent!.trim())),
  );
}

describe('Sales', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 12, 0));
  });

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the stores', async () => {
    const { root, request } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.SALES.TAB.places',
      'STATS.SALES.TAB.daily',
      'STATS.SALES.TAB.types',
      'STATS.SALES.TAB.payments',
      'STATS.SALES.TAB.discounts',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.SALES.TAB.places',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    request().flush(statsStreamText(statsAnswer({})));
  });

  it('sends the period, the hours and the stores of the filter bar, and the queries of the tab', async () => {
    const { request, settle, root } = await open(
      `${BASE}?period=lastWeek&fromTime=08:00&toTime=23:00&places=${P1},${P2}`,
    );
    const sent = request();
    expect(sent.request.body).toEqual({
      period: 'lastWeek',
      fromTime: '08:00',
      toTime: '23:00',
      places: [P1, P2],
      queries: SALES_VIEWS.places.queries,
    });
    sent.flush(
      statsStreamText(statsAnswer({}, { period: { from: '2026-11-23', to: '2026-11-29' } })),
    );
    await settle();
    expect(root.querySelector('.resolved')!.textContent).toContain(
      'STATS.FILTER.RESOLVED {"from":"23 nov 2026","to":"29 nov 2026"}',
    );
  });

  it('shows the progress of the server while it works, and cancels the extraction on "Annulla"', async () => {
    const { request, settle, root } = await open(BASE);
    const sent = request();
    expect(root.querySelector('fc-stats-progress-bar')?.textContent).toContain(
      'STATS.PROGRESS.STARTING',
    );
    const line = `${JSON.stringify({ type: 'progress', done: 2, total: 5 })}\n`;
    sent.event({ type: HttpEventType.DownloadProgress, loaded: line.length, partialText: line });
    await settle();
    expect(root.querySelector('fc-stats-progress-bar .text')?.textContent).toBe(
      'STATS.PROGRESS.BLOCK {"current":3,"total":5}',
    );
    root.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
    await settle();
    expect(sent.cancelled).toBe(true);
    expect(root.querySelector('fc-stats-progress-bar')).toBeNull();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('STATS.PROGRESS.CANCELLED');
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await settle();
    request().flush(statsStreamText(statsAnswer({})));
    await settle();
    expect(root.querySelector('fc-error-state')).toBeNull();
  });

  it('sends the days of a custom period as they are', async () => {
    const { request } = await open(`${BASE}?from=2026-10-01&to=2026-10-31`);
    expect(request().request.body).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('sends nothing, and cannot export, while the filters are wrong', async () => {
    const { root } = await open(`${BASE}?from=2026-10-10&to=2026-10-01`);
    backend().expectNone(STATS_QUERY_URL);
    expect(root.querySelector('.issue')!.textContent).toContain('STATS.ISSUE.ORDER');
    expect(root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(true);
  });

  describe('the stores', () => {
    const ANSWER = statsAnswer(
      {
        places: statsResult(
          [
            {
              place: P1,
              placeLabel: 'Bar Roma',
              salesCount: 10,
              averageTicket: 5,
              revenue: 50,
              refundCount: 1,
              refundAmount: 2,
              canceledCount: 0,
              canceledAmount: 0,
            },
          ],
          {
            salesCount: 10,
            averageTicket: 5,
            revenue: 50,
            refundCount: 1,
            refundAmount: 2,
            canceledCount: 0,
            canceledAmount: 0,
          },
        ),
        creditNotes: statsResult(
          [
            { place: P1, placeLabel: 'Bar Roma', creditNotesCount: 2, creditNotesAmount: 8 },
            { place: P2, placeLabel: 'Bar Milano', creditNotesCount: 1, creditNotesAmount: 3 },
          ],
          { creditNotesCount: 3, creditNotesAmount: 11 },
        ),
      },
      { period: { from: '2026-11-01', to: '2026-11-30' } },
    );

    it('draws the sold by store and the table with the credit notes joined by store, with totals', async () => {
      const { answer, section, root } = await open(BASE);
      await answer(ANSWER);
      const block = section('STATS.SECTION.BY_PLACE');
      expect(
        [...block.querySelectorAll('fc-stats-table thead th')].map((cell) => cell.textContent),
      ).toEqual([
        'STATS.COLUMN.place',
        'STATS.COLUMN.salesCount',
        'STATS.COLUMN.averageTicket',
        'STATS.COLUMN.revenue',
        'STATS.COLUMN.mainShare',
        'STATS.COLUMN.refundCount',
        'STATS.COLUMN.refundAmount',
        'STATS.COLUMN.canceledCount',
        'STATS.COLUMN.canceledAmount',
        'STATS.COLUMN.creditNotesCount',
        'STATS.COLUMN.creditNotesAmount',
      ]);
      expect(cells(block)).toEqual([
        [
          'Bar Roma',
          '10',
          '5,00 €',
          '50,00 €',
          '100%',
          '1',
          '2,00 €',
          '0',
          '0,00 €',
          '2',
          '8,00 €',
        ],
        ['Bar Milano', '0', '0,00 €', '0,00 €', '0%', '0', '0,00 €', '0', '0,00 €', '1', '3,00 €'],
      ]);
      expect(cells(block, 'tfoot')).toEqual([
        [
          'STATS.TOTAL',
          '10',
          '5,00 €',
          '50,00 €',
          '100%',
          '1',
          '2,00 €',
          '0',
          '0,00 €',
          '3',
          '11,00 €',
        ],
      ]);
      expect(
        [...block.querySelectorAll('fc-chart tbody tr')].map((row) => plain(row.textContent!)),
      ).toEqual(['Bar Roma50,00 €', 'Bar Milano0,00 €']);
      expect(root.querySelector('.resolved')!.textContent).toContain(
        'STATS.FILTER.RESOLVED {"from":"1 nov 2026","to":"30 nov 2026"}',
      );
    });

    it('exports a table of the stores and another of the credit notes by store', async () => {
      const download = vi.fn(() => EMPTY);
      const { answer, root, settle } = await open(BASE, {
        providers: [{ provide: StatsExportApi, useValue: { download } }],
      });
      await answer(ANSWER);
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[2].click();
      await settle();
      const [, sent] = download.mock.calls[0] as unknown as [
        string,
        {
          format: string;
          query: { period: string };
          report: { sections: { query: string; columns: { key: string }[] }[] };
        },
      ];
      expect(sent.format).toBe('pdf');
      expect(sent.query.period).toBe('thisMonth');
      expect(sent.report.sections.map((section) => section.query)).toEqual([
        'places',
        'creditNotes',
      ]);
      expect(sent.report.sections[1].columns.map((column) => column.key)).toEqual([
        'place',
        'creditNotesCount',
        'creditNotesAmount',
      ]);
    });
  });

  describe('the days', () => {
    it('draws the sold by day with the refunds and the canceled sales, with totals', async () => {
      const { answer, section } = await open(`${BASE}?tab=daily`);
      await answer(
        statsAnswer({
          daily: statsResult(
            [
              {
                day: '2026-11-17',
                salesCount: 4,
                averageTicket: 10,
                revenue: 40,
                refundCount: 0,
                refundAmount: 0,
                canceledCount: 1,
                canceledAmount: 9,
              },
            ],
            { salesCount: 4, averageTicket: 10, revenue: 40, canceledCount: 1, canceledAmount: 9 },
          ),
        }),
      );
      const block = section('STATS.SECTION.BY_DAY');
      expect(cells(block)).toEqual([
        ['17 nov 2026', '4', '10,00 €', '40,00 €', '100%', '0', '0,00 €', '1', '9,00 €'],
      ]);
      expect(cells(block, 'tfoot')[0].slice(0, 4)).toEqual([
        'STATS.TOTAL',
        '4',
        '10,00 €',
        '40,00 €',
      ]);
      expect(block.querySelector('fc-chart')).not.toBeNull();
    });
  });

  describe('the document types', () => {
    const ANSWER = statsAnswer({
      types: statsResult(
        [
          { documentType: 'receipt', salesCount: 8, revenue: 40, averageTicket: 5 },
          { documentType: 'invoice', salesCount: 2, revenue: 10, averageTicket: 5 },
        ],
        { salesCount: 10, revenue: 50, averageTicket: 5 },
      ),
      excludedSales: statsResult([], {
        refundCount: 2,
        refundAmount: 7,
        canceledCount: 1,
        canceledAmount: 3,
      }),
      excludedDocuments: statsResult([], {
        creditNotesCount: 4,
        creditNotesAmount: 20,
        deferredInvoicesCount: 1,
        deferredInvoicesAmount: 12,
      }),
      placeType: statsResult(
        [
          {
            place: P1,
            placeLabel: 'Bar Roma',
            documentType: 'receipt',
            salesCount: 8,
            revenue: 40,
          },
        ],
        { salesCount: 8, revenue: 40 },
      ),
    });

    it('shows the sold by type, what the sold leaves out apart with its note, and the stores by type', async () => {
      const { answer, section } = await open(`${BASE}?tab=types`);
      await answer(ANSWER);
      expect(cells(section('STATS.SECTION.BY_TYPE'))).toEqual([
        ['STATS.CODE.documentType.receipt', '8', '5,00 €', '40,00 €', '80%'],
        ['STATS.CODE.documentType.invoice', '2', '5,00 €', '10,00 €', '20%'],
      ]);
      const excluded = section('STATS.SECTION.EXCLUDED');
      expect(excluded.querySelector('.note')!.textContent).toBe('STATS.SECTION.EXCLUDED_NOTE');
      expect(cells(excluded)).toEqual([
        ['STATS.SUMMARY.CREDIT_NOTES', '4', '20,00 €'],
        ['STATS.SUMMARY.DEFERRED_INVOICES', '1', '12,00 €'],
        ['STATS.SUMMARY.REFUNDS', '2', '7,00 €'],
        ['STATS.SUMMARY.CANCELED', '1', '3,00 €'],
      ]);
      expect(cells(excluded, 'tfoot')).toEqual([]);
      expect(cells(section('STATS.SECTION.PLACE_TYPE'))).toEqual([
        ['Bar Roma', 'STATS.CODE.documentType.receipt', '8', '100%', '40,00 €'],
      ]);
    });

    it('exports one section per query, the document types with their names', async () => {
      const download = vi.fn(() => EMPTY);
      const { answer, root, settle } = await open(`${BASE}?tab=types`, {
        providers: [{ provide: StatsExportApi, useValue: { download } }],
      });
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
              totals?: boolean;
              columns: { key: string; values?: Record<string, string> }[];
            }[];
          };
        },
      ];
      expect(sent.report.sections.map((section) => section.query)).toEqual([
        'types',
        'excludedDocuments',
        'excludedSales',
        'placeType',
      ]);
      expect(sent.report.sections[0].columns[0].values).toEqual({
        receipt: 'STATS.CODE.documentType.receipt',
        invoice: 'STATS.CODE.documentType.invoice',
        charge: 'STATS.CODE.documentType.charge',
        quote: 'STATS.CODE.documentType.quote',
        other: 'STATS.CODE.documentType.other',
      });
      expect(sent.report.sections[1].totals).toBe(false);
    });
  });

  describe('the payments', () => {
    it('draws the methods, the channels by their current name (deleted or none when they have none) and the stores by channel', async () => {
      const { answer, section } = await open(`${BASE}?tab=payments`);
      await answer(
        statsAnswer({
          methods: statsResult(
            [
              { paymentChannel: 'cash', paymentAmount: 30 },
              { paymentChannel: 'fidelityCredit', paymentAmount: 5 },
            ],
            { paymentAmount: 35 },
          ),
          channels: statsResult(
            [
              { paymentType: 'c1', paymentTypeLabel: 'Satispay', salesCount: 5, revenue: 20 },
              { paymentType: 'c9', salesCount: 2, revenue: 10 },
              { paymentType: null, salesCount: 1, revenue: 5 },
            ],
            { salesCount: 8, revenue: 35 },
          ),
          placeChannel: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                paymentType: 'c1',
                paymentTypeLabel: 'Satispay',
                salesCount: 5,
                revenue: 20,
              },
            ],
            { salesCount: 5, revenue: 20 },
          ),
        }),
      );
      const methods = section('STATS.SECTION.METHODS');
      expect(cells(methods)).toEqual([
        ['STATS.CODE.paymentChannel.cash', '30,00 €', '85,7%'],
        ['STATS.CODE.paymentChannel.fidelityCredit', '5,00 €', '14,3%'],
      ]);
      expect(cells(methods, 'tfoot')).toEqual([['STATS.TOTAL', '35,00 €', '100%']]);
      expect(methods.querySelector('fc-chart')).not.toBeNull();
      const channels = section('STATS.SECTION.CHANNELS');
      expect(cells(channels)).toEqual([
        ['Satispay', '5', '20,00 €', '57,1%'],
        ['STATS.PAYMENT_TYPE.DELETED', '2', '10,00 €', '28,6%'],
        ['STATS.PAYMENT_TYPE.NONE', '1', '5,00 €', '14,3%'],
      ]);
      expect(cells(section('STATS.SECTION.PLACE_CHANNEL'))).toEqual([
        ['Bar Roma', 'Satispay', '5', '100%', '20,00 €'],
      ]);
    });
  });

  describe('the discounts', () => {
    it('shows the figures, the three forms with their total and the stores', async () => {
      const { answer, section } = await open(`${BASE}?tab=discounts`);
      await answer(
        statsAnswer({
          discounts: statsResult([], {
            discountedSales: 6,
            averageDiscount: 2,
            discount: 12,
            surcharge: 3,
            surchargeCount: 2,
            receiptDiscount: 5,
            lineDiscount: 6,
            discountLines: 1,
          }),
          byPlace: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                discountedSales: 6,
                averageDiscount: 2,
                discount: 12,
                surcharge: 3,
              },
            ],
            { discountedSales: 6, averageDiscount: 2, discount: 12, surcharge: 3 },
          ),
        }),
      );
      expect(
        [...section('STATS.SECTION.DISCOUNT_FIGURES').querySelectorAll('dd')].map((dd) =>
          plain(dd.textContent!),
        ),
      ).toEqual(['6', '2,00 €', '12,00 €', '3,00 €', '2']);
      const forms = section('STATS.SECTION.DISCOUNT_FORMS');
      expect(cells(forms)).toEqual([
        ['STATS.COLUMN.receiptDiscount', '5,00 €'],
        ['STATS.COLUMN.lineDiscount', '6,00 €'],
        ['STATS.COLUMN.discountLines', '1,00 €'],
      ]);
      expect(cells(forms, 'tfoot')).toEqual([['STATS.TOTAL', '12,00 €']]);
      const byPlace = section('STATS.SECTION.DISCOUNTS_BY_PLACE');
      expect(cells(byPlace)).toEqual([['Bar Roma', '6', '2,00 €', '12,00 €', '100%', '3,00 €']]);
      expect(cells(byPlace, 'tfoot')).toEqual([
        ['STATS.TOTAL', '6', '2,00 €', '12,00 €', '100%', '3,00 €'],
      ]);
    });
  });

  it('opens on the stores for a tab that does not exist', async () => {
    const { request, root } = await open(`${BASE}?tab=nope`);
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('places');
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.SALES.TAB.places',
    );
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answer } = await open(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('daily');
  });
});
