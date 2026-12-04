import { parseExportRequest as parseExportRequestWith } from '../../src/export/report.schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseExportRequest = (body: Record<string, unknown>): ReturnType<typeof parseExportRequestWith> => parseExportRequestWith(body, 'full');
import type { ExportRequest } from '../../src/export/report.schema.ts';
import type { ReportDocument } from '../../src/export/model.ts';
import type { QueryResponse } from '../../src/semantic/execute.ts';

/** The query of the sample reports: by day, by day and document type, by place. */
export const SAMPLE_QUERY = {
  from: '2026-05-04',
  to: '2026-05-05',
  queries: [
    { id: 'byDay', measures: ['revenue', 'salesCount'], dimensions: ['day'] },
    { id: 'grid', measures: ['revenue'], dimensions: ['day', 'documentType'] },
    { id: 'byPlace', measures: ['revenue', 'salesCount'], dimensions: ['place'], limit: 2 },
  ],
};

/** Validates an export body built from the sample query. */
export function sampleRequest(overrides: Record<string, unknown> = {}, query: Record<string, unknown> = SAMPLE_QUERY): ExportRequest {
  return parseExportRequest({ format: 'csv', query, report: { title: 'Vendite', sections: [] }, ...overrides });
}

/** A hand-made answer for the sample query (three rows by day, a grid with a gap, places with an `__others__` row). */
export function sampleResponse(overrides: { truncated?: boolean; um?: boolean } = {}): QueryResponse {
  return {
    meta: {
      source: 'raw',
      timezone: 'Europe/Rome',
      places: [
        { id: '1'.repeat(24), name: 'Roma', timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' },
        { id: '2'.repeat(24), name: null, timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' },
      ],
      period: { from: '2026-05-04', to: '2026-05-05' },
      range: { start: '2026-05-04T03:00:00.000Z', end: '2026-05-06T03:00:00.000Z' },
      um: overrides.um ?? false,
    },
    results: {
      byDay: {
        rows: [
          { day: '2026-05-04', revenue: 1234.5, salesCount: 10 },
          { day: '2026-05-05', revenue: 0.5, salesCount: 1 },
        ],
        totals: { revenue: 1235, salesCount: 11 },
        truncated: false,
      },
      grid: {
        rows: [
          { day: '2026-05-04', documentType: 'receipt', revenue: 10 },
          { day: '2026-05-04', documentType: 'invoice', revenue: 20 },
          { day: '2026-05-05', documentType: 'receipt', revenue: 30 },
          { day: '__others__', documentType: null, revenue: 99 },
        ],
        totals: { revenue: 159 },
        truncated: false,
      },
      byPlace: {
        rows: [
          { place: '1'.repeat(24), placeLabel: 'Roma', revenue: 100, salesCount: 8 },
          { place: '2'.repeat(24), revenue: 50, salesCount: 2 },
          { place: '__others__', revenue: 5, salesCount: 1 },
        ],
        totals: { revenue: 155, salesCount: 11 },
        truncated: overrides.truncated ?? true,
      },
    },
  };
}

/** A small report in the Italian language with every kind of cell, for the writers. */
export function sampleDocument(overrides: Partial<ReportDocument> = {}): ReportDocument {
  const text = (value: string) => ({ text: value, value: null, kind: 'text' as const });
  const amount = (value: number | null, shown: string) => ({ text: shown, value, kind: 'amount' as const });
  return {
    lang: 'it',
    title: 'Vendite',
    header: [
      { label: 'Periodo', value: '04/05/26–05/05/26' },
      { label: 'Punti vendita', value: 'Roma; Milano' },
    ],
    generated: 'Generato il 30/11/26, 15:04',
    pageLabel: (page, pages) => `Pagina ${String(page)} di ${String(pages)}`,
    sections: [
      {
        title: 'Venduto',
        columns: [
          { label: 'Giorno', kind: 'text' },
          { label: 'Venduto', kind: 'amount' },
          { label: 'Scontrini', kind: 'count' },
          { label: 'Quantità', kind: 'quantity' },
        ],
        rows: [
          [text('04/05/26'), amount(1234.5, '1234,50'), { text: '10', value: 10, kind: 'count' }, { text: '2,5', value: 2.5, kind: 'quantity' }],
          [text('=cmd'), amount(-3, '-3,00'), { text: '', value: null, kind: 'count' }, { text: '1', value: 1, kind: 'quantity' }],
          [text('di "Mario"; figlio'), amount(0.5, '0,50'), { text: '1', value: 1, kind: 'count' }, { text: '0,333', value: 0.333, kind: 'quantity' }],
        ],
        totals: [text('Totale'), amount(1232, '1232,00'), { text: '11', value: 11, kind: 'count' }, { text: '3,833', value: 3.833, kind: 'quantity' }],
        note: 'Nota',
        chart: null,
      },
    ],
    ...overrides,
  };
}
