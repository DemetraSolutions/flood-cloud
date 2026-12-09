import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { EMPTY } from 'rxjs';
import {
  compareResult,
  compareRow,
  openStatsPage as open,
  plainText as plain,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
  viewAnswer,
  viewCompareAnswer,
} from '../../../../testing/stats';
import { API, backend, failStream } from '../../../../testing/api';
import { StatsExportApi } from '../stats-export-api';
import { ShareResult } from '../stats-views';
import { StatsResult } from '../stats.types';

const BASE = `/groups/${STATS_GROUP}/stats/payments`;
const P1 = '665f1c2e9b1d4a0012ab3421';

/** The parameters the server answers for the methods and channels by day. */
const MIX = { mix: 'payments', grain: 'day' } as const;

/** What the view derives when the queries by time have no row: nothing to share. */
const NO_SERIES: ShareResult = { series: { paymentChannel: null, paymentType: null } };

/** What the view derives (`derive.ts` of the service) from the methods and the channels by day of the test of the share. */
const SERIES: ShareResult = {
  series: {
    paymentChannel: {
      times: ['2026-11-01', '2026-11-02', '2026-11-03'],
      lines: [
        { key: { paymentChannel: 'electronic' }, amounts: [30, 0, 0], shares: [0.75, null, 0] },
        { key: { paymentChannel: 'cash' }, amounts: [10, 0, 15], shares: [0.25, null, 1] },
      ],
      cut: false,
    },
    paymentType: {
      times: ['2026-11-01'],
      lines: [
        { key: { paymentType: null }, amounts: [15], shares: [0.75] },
        { key: { paymentType: 'c1', paymentTypeLabel: 'Satispay' }, amounts: [5], shares: [0.25] },
      ],
      cut: false,
    },
  },
};

/** The answer of the view with these answers of the queries of the page (side B, `tables`). */
const served = (
  tables: Readonly<Record<string, StatsResult>>,
  result: ShareResult | null = NO_SERIES,
  params: Readonly<Record<string, string>> = MIX,
) => viewAnswer('shareSeries', result, params, tables);

describe('Payments', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the methods', async () => {
    const { root, view, settle } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.PAYMENTS.TAB.methods',
      'STATS.PAYMENTS.TAB.invoices',
      'STATS.PAYMENTS.TAB.terminals',
      'STATS.PAYMENTS.TAB.unpaid',
      'STATS.PAYMENTS.TAB.documents',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.PAYMENTS.TAB.methods',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    view().flush(statsStreamText(served({})));
    await settle();
  });

  it('asks the methods in one request, the view of the mixes with the answers of the queries, never the queries', async () => {
    const { view, settle, root } = await open(`${BASE}?period=today`);
    const sent = view();
    // The perimeter of the page, the view and its parameters, the raw answers; no queries, no filters.
    expect(sent.request.body).toEqual({
      view: 'shareSeries',
      params: { mix: 'payments', grain: 'day' },
      period: 'today',
      tables: true,
    });
    backend().expectNone(STATS_QUERY_URL);
    backend().expectNone(STATS_COMPARE_URL);
    sent.flush(statsStreamText(served({})));
    await settle();
    expect(root.querySelector('.sections')!.getAttribute('aria-busy')).not.toBe('true');
  });

  describe('the methods', () => {
    const ANSWER = served({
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
      const { answerView, section } = await open(BASE);
      await answerView(ANSWER);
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
      const { answerView, section } = await open(BASE);
      await answerView(
        served({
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
      const { answerView, section } = await open(BASE);
      await answerView(ANSWER);
      expect(section('STATS.SECTION.CHANNELS').querySelector('fc-chart')).not.toBeNull();
      expect(cells(section('STATS.SECTION.PLACE_CHANNEL'))).toEqual([
        ['Bar Roma', 'STATS.PAYMENT_TYPE.NONE', '2', '66,7%', '8,00 €'],
        ['Bar Roma', 'STATS.PAYMENT_TYPE.DELETED', '1', '33,3%', '4,00 €'],
      ]);
    });

    it('draws the specific payments with their type: cash and electronic translated, any other as it is', async () => {
      const { answerView, section } = await open(BASE);
      await answerView(ANSWER);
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
      const { answerView, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await answerView(ANSWER);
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
        'methods',
        'channels',
        'methodType',
        'placeChannel',
        'specific',
        'placeSpecific',
      ]);
      expect(sent.report.sections[2].columns.map((column) => column.key)).toEqual([
        'paymentChannel',
        'documentType',
        'paymentAmount',
      ]);
      expect(sent.report.sections[2].columns[1].values).toHaveProperty(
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
    const heads = (block: Element) =>
      [...block.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim());

    it('asks the view with the granularity as a parameter: by day, week or month', async () => {
      const day = await open(BASE);
      expect(day.view().request.body).toEqual({
        view: 'shareSeries',
        params: { mix: 'payments', grain: 'day' },
        period: 'thisMonth',
        tables: true,
      });
      TestBed.resetTestingModule();
      const week = await open(`${BASE}?grain=week`);
      expect(week.view().request.body).toMatchObject({
        params: { mix: 'payments', grain: 'week' },
      });
      TestBed.resetTestingModule();
      const month = await open(`${BASE}?grain=month`);
      expect(month.view().request.body).toMatchObject({
        params: { mix: 'payments', grain: 'month' },
      });
      backend().expectNone(STATS_QUERY_URL);
    });

    it('draws each period as 100%, with the amounts, and no area for a period with nothing', async () => {
      const { answerView, section, root } = await open(BASE);
      await answerView(served({}, SERIES));
      const methods = section('STATS.SECTION.METHOD_SHARE_TIME');
      expect(methods.querySelector('.note')!.textContent).toBe('STATS.SECTION.SHARE_TIME_NOTE');
      expect(heads(methods)).toEqual([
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
      expect(heads(channels)).toEqual(['CHART.CATEGORY', 'STATS.PAYMENT_TYPE.NONE', 'Satispay']);
      expect(methods.querySelector('.note + .note, p.note ~ p.note')).toBeNull();
      expect(root.querySelector('fc-stats-export')).not.toBeNull();
    });

    it('names the periods of the month granularity as months, and says when the series was cut', async () => {
      const { answerView, section } = await open(`${BASE}?grain=month`);
      await answerView(
        served(
          {},
          {
            series: {
              paymentChannel: {
                times: ['2026-10', '2026-11'],
                lines: [
                  { key: { paymentChannel: 'cash' }, amounts: [10, 30], shares: [1, 0.75] },
                  { key: { paymentChannel: 'electronic' }, amounts: [0, 10], shares: [0, 0.25] },
                ],
                cut: true,
              },
              paymentType: null,
            },
          },
          { mix: 'payments', grain: 'month' },
        ),
      );
      const methods = section('STATS.SECTION.METHOD_SHARE_TIME');
      expect(rows(methods)).toEqual([
        ['Ott 2026', '100% (10,00 €)', '0% (0,00 €)'],
        ['Nov 2026', '75% (30,00 €)', '25% (10,00 €)'],
      ]);
      expect([...methods.querySelectorAll('.note')].map((note) => note.textContent)).toEqual([
        'STATS.SECTION.SHARE_TIME_NOTE',
        'STATS.SERIES.CUT',
      ]);
      // The series that was not cut says nothing.
      expect(section('STATS.SECTION.CHANNEL_SHARE_TIME').textContent).not.toContain(
        'STATS.SERIES.CUT',
      );
    });

    it('draws nothing to share when the server has no row for the series', async () => {
      const { answerView, section } = await open(BASE);
      await answerView(served({}, NO_SERIES));
      for (const title of ['STATS.SECTION.METHOD_SHARE_TIME', 'STATS.SECTION.CHANNEL_SHARE_TIME']) {
        expect(rows(section(title))).toEqual([]);
        expect(section(title).textContent).not.toContain('STATS.SERIES.CUT');
      }
    });

    it('has the CSV of the shares of each block: a row per period and series, with the amount and the share', async () => {
      const saveText = vi.fn();
      const { answerView, section, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { saveText } },
      ]);
      await answerView(served({}, SERIES));
      const save = async (title: string) => {
        section(title)
          .querySelector<HTMLButtonElement>('fc-widget-card header .actions button:last-of-type')!
          .click();
        await settle();
        const [text, type, name] = saveText.mock.calls.at(-1) as [string, string, string];
        return { lines: text.replace('﻿', '').split('\r\n'), type, name };
      };
      const methods = await save('STATS.SECTION.METHOD_SHARE_TIME');
      expect(methods.type).toBe('text/csv;charset=utf-8');
      expect(methods.name).toMatch(/^stats-.*\.csv$/);
      expect(methods.lines.slice(4)).toEqual([
        '"STATS.SECTION.METHOD_SHARE_TIME"',
        '"STATS.COLUMN.day";"STATS.COLUMN.paymentChannel";"STATS.COLUMN.paymentAmount";"STATS.ABC.SHARE"',
        '"1 nov 2026";"STATS.CODE.paymentChannel.electronic";30,00;75,00',
        '"1 nov 2026";"STATS.CODE.paymentChannel.cash";10,00;25,00',
        '"2 nov 2026";"STATS.CODE.paymentChannel.electronic";0,00;',
        '"2 nov 2026";"STATS.CODE.paymentChannel.cash";0,00;',
        '"3 nov 2026";"STATS.CODE.paymentChannel.electronic";0,00;0,00',
        '"3 nov 2026";"STATS.CODE.paymentChannel.cash";15,00;100,00',
        '',
      ]);
      const channels = await save('STATS.SECTION.CHANNEL_SHARE_TIME');
      expect(channels.lines.slice(4)).toEqual([
        '"STATS.SECTION.CHANNEL_SHARE_TIME"',
        '"STATS.COLUMN.day";"STATS.COLUMN.paymentType";"STATS.COLUMN.revenue";"STATS.ABC.SHARE"',
        '"1 nov 2026";"STATS.PAYMENT_TYPE.NONE";15,00;75,00',
        '"1 nov 2026";"Satispay";5,00;25,00',
        '',
      ]);
    });

    it('is not in the file of the methods: its queries are read, but no section of it is', async () => {
      const download = vi.fn(() => EMPTY);
      const { answerView, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await answerView(served({}));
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

  describe('against the reference period', () => {
    const REFERENCE = 'previous';

    it('asks one request with the reference, the same view and the answers of the queries, never a comparison', async () => {
      const { view, settle } = await open(`${BASE}?period=today&vs=`);
      const sent = view();
      expect(sent.request.body).toEqual({
        view: 'shareSeries',
        params: { mix: 'payments', grain: 'day' },
        period: 'today',
        reference: REFERENCE,
        tables: true,
      });
      backend().expectNone(STATS_COMPARE_URL);
      backend().expectNone(STATS_QUERY_URL);
      sent.flush(statsStreamText(viewCompareAnswer('shareSeries', null, {}, undefined, MIX)));
      await settle();
    });

    it('draws side B and what changed against A in the tables, and the shares of B only', async () => {
      const { answerView, section } = await open(`${BASE}?vs=`);
      await answerView(
        viewCompareAnswer(
          'shareSeries',
          SERIES,
          {
            placeChannel: compareResult(
              [
                compareRow(
                  { place: P1, placeLabel: 'Bar Roma', paymentType: 'c9' },
                  { salesCount: [2, 3], revenue: [10, 15] },
                ),
              ],
              { salesCount: [2, 3], revenue: [10, 15] },
            ),
          },
          NO_SERIES,
          MIX,
        ),
      );
      const table = section('STATS.SECTION.PLACE_CHANNEL');
      expect(cells(table)).toEqual([
        ['Bar Roma', 'STATS.PAYMENT_TYPE.DELETED', '3', '100%', '▲ +50%', '15,00 €▲ +50%'],
      ]);
      // The mix over time is the one of the period of the page: the reference adds no series to it.
      expect(
        [...section('STATS.SECTION.METHOD_SHARE_TIME').querySelectorAll('fc-chart thead th')].map(
          (cell) => cell.textContent!.trim(),
        ),
      ).toEqual([
        'CHART.CATEGORY',
        'STATS.CODE.paymentChannel.electronic',
        'STATS.CODE.paymentChannel.cash',
      ]);
    });
  });

  describe('while it works and when it fails', () => {
    it('shows the extraction in every card until the answer comes', async () => {
      const { view, settle, root } = await open(BASE);
      const sent = view();
      expect(root.querySelector('.sections')!.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelectorAll('fc-stats-section fc-stats-extraction-status')).toHaveLength(
        root.querySelectorAll('fc-stats-section').length,
      );
      sent.flush(statsStreamText(served({}, SERIES)));
      await settle();
      expect(root.querySelector('fc-stats-extraction-status')).toBeNull();
    });

    it('is empty without an answer and says the error of the server with "Riprova", which asks the view again', async () => {
      const { root, settle, section } = await open(BASE);
      expect(section('STATS.SECTION.METHOD_TYPE').querySelector('fc-empty-state')).not.toBeNull();
      failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR', {
        headers: { 'X-Request-Id': 'req-pay' },
      });
      await settle();
      const card = root.querySelector('fc-stats-section')!;
      expect(card.querySelector('.error-text')!.textContent).toBe('STATS.ERROR.VALIDATION');
      expect(card.querySelector('.request-id')!.textContent).toContain('req-pay');
      card.querySelector<HTMLButtonElement>('.state button')!.click();
      await settle();
      backend()
        .expectOne(STATS_VIEW_URL)
        .flush(statsStreamText(served({}, SERIES)));
      await settle();
      expect(root.querySelector('.error-text')).toBeNull();
    });
  });

  it('opens on the methods for a tab that does not exist', async () => {
    const { view, root, settle } = await open(`${BASE}?tab=nope`);
    const sent = view();
    expect(sent.request.body).toMatchObject({ view: 'shareSeries' });
    sent.flush(statsStreamText(served({})));
    await settle();
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.PAYMENTS.TAB.methods',
    );
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answerView } = await open(BASE);
    await answerView(served({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('methods');
    expect(STATS_QUERY_URL).toContain(STATS_GROUP);
  });
});

const U1 = '665f1c2e9b1d4a0012ab3601';
const U2 = '665f1c2e9b1d4a0012ab3602';
const U3 = '665f1c2e9b1d4a0012ab3603';

describe('Payments: what is left unpaid and the payments that do not add up', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('asks six plain queries, over time, by store and by operator, and draws the share of the unpaid over the sold', async () => {
    const { request, settle, section } = await open(`${BASE}?tab=unpaid`);
    const asked = request();
    expect((asked.request.body as { queries: unknown[] }).queries).toEqual([
      { id: 'unpaidTime', measures: ['unpaid', 'revenue'], dimensions: ['day'] },
      { id: 'unpaidPlace', measures: ['unpaid', 'revenue'], dimensions: ['place'] },
      { id: 'unpaidOperator', measures: ['unpaid', 'revenue'], dimensions: ['operator'] },
      { id: 'anomaliesTime', measures: ['paymentAnomalies', 'salesCount'], dimensions: ['day'] },
      { id: 'anomaliesPlace', measures: ['paymentAnomalies', 'salesCount'], dimensions: ['place'] },
      {
        id: 'anomaliesOperator',
        measures: ['paymentAnomalies', 'salesCount'],
        dimensions: ['operator'],
      },
    ]);
    asked.flush(
      statsStreamText(
        statsAnswer({
          unpaidTime: statsResult(
            [
              { day: '2026-11-01', unpaid: 10, revenue: 100 },
              { day: '2026-11-02', unpaid: 0, revenue: 0 },
            ],
            { unpaid: 10, revenue: 100 },
          ),
          unpaidPlace: statsResult(
            [{ place: P1, placeLabel: 'Bar Roma', unpaid: 10, revenue: 100 }],
            { unpaid: 10, revenue: 100 },
          ),
          unpaidOperator: statsResult(
            [
              { operator: U1, operatorLabel: 'Rossi Mario', unpaid: 6, revenue: 60 },
              { operator: U2, operatorHidden: true, unpaid: 4, revenue: 40 },
              { operator: U3, operatorHidden: true, unpaid: 0, revenue: 0 },
            ],
            { unpaid: 10, revenue: 100 },
          ),
          anomaliesTime: statsResult([{ day: '2026-11-01', paymentAnomalies: 2, salesCount: 40 }], {
            paymentAnomalies: 2,
            salesCount: 40,
          }),
          anomaliesPlace: statsResult(
            [{ place: P1, placeLabel: 'Bar Roma', paymentAnomalies: 2, salesCount: 40 }],
            { paymentAnomalies: 2, salesCount: 40 },
          ),
          anomaliesOperator: statsResult(
            [
              { operator: U1, operatorLabel: 'Rossi Mario', paymentAnomalies: 1, salesCount: 20 },
              { operator: U2, operatorHidden: true, paymentAnomalies: 1, salesCount: 20 },
            ],
            { paymentAnomalies: 2, salesCount: 40 },
          ),
        }),
      ),
    );
    await settle();
    const time = section('STATS.SECTION.UNPAID_TIME');
    expect(time.querySelector('fc-chart')).not.toBeNull();
    expect(cells(time)).toEqual([
      ['1 nov 2026', '10,00 €', '100%', '100,00 €', '10%'],
      ['2 nov 2026', '0,00 €', '0%', '0,00 €', '–'],
    ]);
    expect(cells(time, 'tfoot')).toEqual([['STATS.TOTAL', '10,00 €', '100%', '100,00 €', '10%']]);
    expect(cells(section('STATS.SECTION.UNPAID_PLACE'))).toEqual([
      ['Bar Roma', '10,00 €', '100%', '100,00 €', '10%'],
    ]);
    // The operators hidden from the statistics are one row, with their share of the sum.
    expect(cells(section('STATS.SECTION.UNPAID_OPERATOR'))).toEqual([
      ['Rossi Mario', '6,00 €', '60%', '60,00 €', '10%'],
      ['STATS.OPERATOR.HIDDEN', '4,00 €', '40%', '40,00 €', '10%'],
    ]);
    expect(cells(section('STATS.SECTION.ANOMALIES_TIME'))).toEqual([
      ['1 nov 2026', '2', '100%', '40', '5%'],
    ]);
    expect(cells(section('STATS.SECTION.ANOMALIES_PLACE'))).toEqual([
      ['Bar Roma', '2', '100%', '40', '5%'],
    ]);
    expect(cells(section('STATS.SECTION.ANOMALIES_OPERATOR'))).toEqual([
      ['Rossi Mario', '1', '50%', '20', '5%'],
      ['STATS.OPERATOR.HIDDEN', '1', '50%', '20', '5%'],
    ]);
  });

  it('is read by week with the granularity of the page', async () => {
    const { request, settle } = await open(`${BASE}?tab=unpaid&grain=week`);
    const asked = request();
    const queries = (asked.request.body as { queries: { id: string; dimensions: string[] }[] })
      .queries;
    expect(queries.filter((query) => query.dimensions[0] === 'week').map((query) => query.id)).toEqual(
      ['unpaidTime', 'anomaliesTime'],
    );
    asked.flush(statsStreamText(statsAnswer({})));
    await settle();
  });
});

describe('Payments: the credit notes and the deferred invoices', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('asks the document measures apart from the sold, over time and by store, and draws the amounts and the numbers', async () => {
    const { request, settle, section } = await open(`${BASE}?tab=documents`);
    const asked = request();
    const measures = [
      'creditNotesAmount',
      'creditNotesCount',
      'deferredInvoicesAmount',
      'deferredInvoicesCount',
    ];
    expect((asked.request.body as { queries: unknown[] }).queries).toEqual([
      { id: 'documentsTime', measures, dimensions: ['day'] },
      { id: 'documentsPlace', measures, dimensions: ['place'] },
    ]);
    asked.flush(
      statsStreamText(
        statsAnswer({
          documentsTime: statsResult(
            [
              {
                day: '2026-11-01',
                creditNotesAmount: 30,
                creditNotesCount: 2,
                deferredInvoicesAmount: 100,
                deferredInvoicesCount: 1,
              },
            ],
            {
              creditNotesAmount: 30,
              creditNotesCount: 2,
              deferredInvoicesAmount: 100,
              deferredInvoicesCount: 1,
            },
          ),
          documentsPlace: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                creditNotesAmount: 30,
                creditNotesCount: 2,
                deferredInvoicesAmount: 0,
                deferredInvoicesCount: 0,
              },
            ],
            {
              creditNotesAmount: 30,
              creditNotesCount: 2,
              deferredInvoicesAmount: 0,
              deferredInvoicesCount: 0,
            },
          ),
        }),
      ),
    );
    await settle();
    const time = section('STATS.SECTION.DOCUMENTS_TIME');
    expect(time.querySelector('.note')!.textContent).toBe('STATS.SECTION.DOCUMENTS_NOTE');
    // One chart with both amounts, the credit notes and the deferred invoices.
    expect(
      [...time.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim()),
    ).toEqual([
      'CHART.CATEGORY',
      'STATS.COLUMN.creditNotesAmount',
      'STATS.COLUMN.deferredInvoicesAmount',
    ]);
    expect(cells(time)).toEqual([['1 nov 2026', '30,00 €', '100%', '2', '100,00 €', '1']]);
    expect(cells(section('STATS.SECTION.DOCUMENTS_PLACE'))).toEqual([
      ['Bar Roma', '30,00 €', '100%', '2', '0,00 €', '0'],
    ]);
  });
});

describe('Payments: the simulator of the commissions of the POS terminals', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const TERMINALS = statsAnswer({
    terminals: statsResult(
      [
        { posTerminal: 't1', posTerminalLabel: 'Dojo banco', salesCount: 3, electronic: 200 },
        { posTerminal: null, salesCount: 50, electronic: 100.1 },
      ],
      { salesCount: 53, electronic: 300.1 },
    ),
    placeTerminal: statsResult([]),
  });

  async function openTerminals() {
    const page = await open(`${BASE}?tab=terminals`);
    await page.answer(TERMINALS);
    const card = page.root.querySelector('fc-stats-commission-simulator')!;
    const field = card.querySelector<HTMLInputElement>('input')!;
    return {
      ...page,
      card,
      field,
      async type(text: string) {
        field.value = text;
        field.dispatchEvent(new Event('input'));
        await page.settle();
      },
      table: () => cells(card),
      totals: () => cells(card, 'tfoot'),
      error: () => card.querySelector('.error span')?.textContent ?? null,
    };
  }

  it('shows only the field and the note until a percentage is typed', async () => {
    const { card, field, table, error } = await openTerminals();
    expect(card.querySelector('h2')!.textContent).toBe('STATS.SECTION.COMMISSION_SIMULATOR');
    expect(card.querySelectorAll('fc-stats-guide')).toHaveLength(1);
    expect(card.querySelector('.note')!.textContent).toBe('STATS.COMMISSION.NOTE');
    expect(card.querySelector('label')!.textContent).toBe('STATS.COMMISSION.FIELD');
    expect(field.getAttribute('inputmode')).toBe('decimal');
    expect(field.value).toBe('');
    expect(card.querySelector('fc-stats-table')).toBeNull();
    expect(table()).toEqual([]);
    expect(error()).toBeNull();
  });

  it('estimates the commission and the net of each terminal and of the whole, with a comma or a point', async () => {
    const { type, table, totals, error, field } = await openTerminals();
    await type('1,5');
    expect(table()).toEqual([
      ['Dojo banco', '200,00 €', '3,00 €', '197,00 €'],
      ['STATS.POS_TERMINAL.NONE', '100,10 €', '1,50 €', '98,60 €'],
    ]);
    // The lines add up to the totals, cent by cent.
    expect(totals()).toEqual([['STATS.TOTAL', '300,10 €', '4,50 €', '295,60 €']]);
    expect(error()).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBeNull();
    await type(' 1.5 ');
    expect(totals()).toEqual([['STATS.TOTAL', '300,10 €', '4,50 €', '295,60 €']]);
    await type('0');
    expect(totals()).toEqual([['STATS.TOTAL', '300,10 €', '0,00 €', '300,10 €']]);
    await type('10,00');
    expect(totals()).toEqual([['STATS.TOTAL', '300,10 €', '30,01 €', '270,09 €']]);
    await type('');
    expect(table()).toEqual([]);
  });

  it.each(['10,01', '11', '-1', '1,234', 'abc', '1,5%', '100'])(
    'says %s is not a percentage from 0 to 10 with two decimals and draws no table',
    async (text) => {
      const { type, table, error, field } = await openTerminals();
      await type(text);
      expect(error()).toBe('STATS.COMMISSION.INVALID');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(table()).toEqual([]);
    },
  );

  it('keeps the percentage nowhere: not in the URL, not in the storage, not sent to the server', async () => {
    const { type, root, settle } = await openTerminals();
    const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    const before = stored();
    await type('1,5');
    expect(TestBed.inject(Router).url).not.toMatch(/1[,.]5|commission/i);
    expect(stored()).toBe(before);
    // Leaving the tab and coming back starts from an empty field (the afterEach checks nothing else was sent).
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(root.querySelector('fc-stats-commission-simulator')).toBeNull();
    backend().expectOne(STATS_QUERY_URL).flush(statsStreamText(statsAnswer({})));
  });

  it('is not there without terminals, nor in the other tabs', async () => {
    const none = await open(`${BASE}?tab=terminals`);
    await none.answer(statsAnswer({}));
    expect(none.root.querySelector('fc-stats-commission-simulator fc-widget-card')).toBeNull();
    expect(none.root.querySelector('fc-stats-commission-simulator input')).toBeNull();
    TestBed.resetTestingModule();
    const empty = await open(`${BASE}?tab=terminals`);
    await empty.answer(statsAnswer({ terminals: statsResult([]) }));
    expect(empty.root.querySelector('fc-stats-commission-simulator fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const invoices = await open(`${BASE}?tab=invoices`);
    expect(invoices.root.querySelector('fc-stats-commission-simulator')).toBeNull();
    invoices.request().flush(statsStreamText(statsAnswer({})));
  });

  it('shows the extraction of the page while it runs', async () => {
    const page = await open(`${BASE}?tab=terminals`);
    expect(
      page.root.querySelectorAll('fc-stats-commission-simulator fc-stats-extraction-status'),
    ).toHaveLength(1);
    await page.answer(TERMINALS);
  });
});
