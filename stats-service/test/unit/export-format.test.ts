import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFormatting, dictionaryOf, generatedText, headerLines, measureKind } from '../../src/export/format.ts';
import type { QueryMeta } from '../../src/semantic/execute.ts';
import type { QueryRequest } from '../../src/semantic/query.schema.ts';

const meta = (overrides: Partial<QueryMeta> = {}): QueryMeta => ({
  source: 'raw',
  timezone: 'Europe/Rome',
  places: [{ id: '1'.repeat(24), name: 'Roma', timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' }],
  period: { from: '2026-05-04', to: '2026-05-05' },
  range: null,
  um: false,
  ...overrides,
});
const request = (overrides: Partial<QueryRequest> = {}): QueryRequest => ({ from: '2026-05-04', to: '2026-05-05', queries: [], ...overrides });

test('the dictionary: Italian and English, any other language falls back to English', () => {
  const it = dictionaryOf('it');
  const en = dictionaryOf('en');
  assert.deepEqual([it.total, it.others, it.none, it.period, it.hours, it.places, it.timezone], ['Totale', 'Altri', '(nessuno)', 'Periodo', 'Orario', 'Punti vendita', 'Fuso orario']);
  assert.deepEqual([en.total, en.others, en.none, en.period, en.hours, en.places, en.timezone], ['Total', 'Others', '(none)', 'Period', 'Hours', 'Places', 'Time zone']);
  assert.deepEqual([it.allPlaces(3), it.andMore(4), it.generated('x'), it.page(2, 5), it.truncatedNote], ['Tutti (3)', 'e altri 4', 'Generato il x', 'Pagina 2 di 5', 'Le righe oltre il limite sono sommate in «Altri».']);
  assert.deepEqual([en.allPlaces(3), en.andMore(4), en.generated('x'), en.page(2, 5), en.truncatedNote], ['All (3)', 'and 4 more', 'Generated on x', 'Page 2 of 5', 'The rows beyond the limit are summed in “Others”.']);
  assert.equal(dictionaryOf('de'), en);
});

test('measure kinds: counts, quantity, everything else is an amount', () => {
  for (const name of ['salesCount', 'tipsCount', 'refundCount', 'canceledCount', 'covers', 'paymentAnomalies', 'discountedSales', 'surchargeCount', 'creditNotesCount', 'deferredInvoicesCount', 'invoiceCount', 'invoicePaymentCount']) {
    assert.equal(measureKind(name), 'count', name);
  }
  assert.equal(measureKind('quantity'), 'quantity');
  for (const name of ['revenue', 'averageTicket', 'tax', 'marginAverage', 'coversAmount']) {
    assert.equal(measureKind(name), 'amount', name);
  }
});

test('numbers: amount 2 decimals, count none, quantity up to 3, in the language', () => {
  const it = createFormatting('it');
  const en = createFormatting('en');
  assert.deepEqual([it.number('amount', 12345.5), it.number('count', 12345), it.number('quantity', 1.23456), it.number('quantity', 2)], ['12.345,50', '12.345', '1,235', '2']);
  assert.deepEqual([en.number('amount', 12345.5), en.number('count', 12345.4), en.number('quantity', 0.5)], ['12,345.50', '12,345', '0.5']);
  assert.equal(it.decimalSeparator, ',');
  assert.equal(en.decimalSeparator, '.');
  assert.equal(createFormatting('de').dictionary, dictionaryOf('en'));
  assert.equal(createFormatting('de').number('amount', 1.5), '1,50');
});

test('dates: short date of the language, other text unchanged', () => {
  assert.equal(createFormatting('it').date('2026-05-04'), '04/05/26');
  assert.equal(createFormatting('en').date('2026-05-04'), '5/4/26');
  assert.equal(createFormatting('it').date('maybe'), 'maybe');
});

test('dimension cell text: values, label, rules by dimension, none, others', () => {
  const it = createFormatting('it');
  const en = createFormatting('en');
  const cell = (formatting: typeof it, dimension: string, row: Record<string, unknown>, values?: Record<string, string>, isOthers = false): string => formatting.dimension(dimension, row, values, isOthers);
  // the client's values win over the label of the row
  assert.equal(cell(it, 'documentType', { documentType: 'receipt', documentTypeLabel: 'Ricevuta' }, { receipt: 'Scontrino' }), 'Scontrino');
  assert.equal(cell(it, 'documentType', { documentType: 'invoice' }, { receipt: 'Scontrino' }), 'invoice');
  assert.equal(cell(it, 'documentType', { documentType: 'constructor' }, { receipt: 'x' }), 'constructor');
  // the label of the row wins over the raw value
  assert.equal(cell(it, 'place', { place: '1'.repeat(24), placeLabel: 'Roma' }), 'Roma');
  assert.equal(cell(it, 'place', { place: 'p1', placeLabel: 4 }), 'p1');
  // day, hour, weekday
  assert.equal(cell(it, 'day', { day: '2026-05-04' }), '04/05/26');
  assert.equal(cell(en, 'day', { day: '2026-05-04' }), '5/4/26');
  assert.equal(cell(it, 'hour', { hour: 5 }), '05:00');
  assert.equal(cell(it, 'hour', { hour: 23 }), '23:00');
  assert.equal(cell(it, 'weekday', { weekday: 1 }), 'lunedì');
  assert.equal(cell(it, 'weekday', { weekday: 7 }), 'domenica');
  assert.equal(cell(en, 'weekday', { weekday: 3 }), 'Wednesday');
  // anything else is the raw value as text
  assert.equal(cell(it, 'documentType', { documentType: 42 }), '42');
  // none and others
  assert.equal(cell(it, 'place', { place: null }), '(nessuno)');
  assert.equal(cell(en, 'place', {}), '(none)');
  // the text the client gave to a null value wins; a value that is there does not use it; the others row neither
  assert.equal(it.dimension('timeSlot', { timeSlot: null }, undefined, false, 'Fuori fascia'), 'Fuori fascia');
  assert.equal(it.dimension('timeSlot', { timeSlot: '00:00-06:00' }, undefined, false, 'Fuori fascia'), '00:00-06:00');
  assert.equal(it.dimension('timeSlot', { timeSlot: '__others__' }, undefined, true, 'Fuori fascia'), 'Altri');
  assert.equal(cell(it, 'place', { place: '__others__' }, undefined, true), 'Altri');
  assert.equal(cell(en, 'documentType', { documentType: null }, undefined, true), 'Others');
});

test('the generated line is written in the time zone of the report', () => {
  const at = Date.UTC(2026, 10, 30, 14, 4);
  assert.equal(generatedText(createFormatting('it'), at, 'Europe/Rome'), 'Generato il 30/11/26, 15:04');
  assert.match(generatedText(createFormatting('en'), at, 'America/New_York'), /^Generated on 11\/30\/26, 9:04\s(AM)$/);
});

test('the header period is the one the query resolved, also for a relative period', () => {
  const lines = headerLines(createFormatting('it'), request({ from: undefined, to: undefined, period: 'lastWeek' }), meta({ period: { from: '2026-04-27', to: '2026-05-03' } }));
  assert.deepEqual(lines[0], { label: 'Periodo', value: '27/04/26–03/05/26' });
});

test('header lines: period, hours, places, time zone, UM only when on', () => {
  const it = createFormatting('it');
  assert.deepEqual(headerLines(it, request(), meta()), [
    { label: 'Periodo', value: '04/05/26–05/05/26' },
    { label: 'Punti vendita', value: 'Tutti (1)' },
    { label: 'Fuso orario', value: 'Europe/Rome' },
  ]);
  assert.deepEqual(headerLines(createFormatting('en'), request({ fromTime: '05:00', toTime: '23:59', places: ['1'.repeat(24)] }), meta({ um: true })), [
    { label: 'Period', value: '5/4/26–5/5/26' },
    { label: 'Hours', value: '05:00–23:59' },
    { label: 'Places', value: 'Roma' },
    { label: 'Time zone', value: 'Europe/Rome' },
  ]);
  assert.equal(headerLines(it, request({ fromTime: '05:00' }), meta())[1]?.value, '05:00–…');
  assert.equal(headerLines(it, request({ toTime: '23:00' }), meta())[1]?.value, '…–23:00');
  const names = Array.from({ length: 12 }, (_, index) => ({ id: String(index).padStart(24, '0'), name: index === 0 ? null : `P${String(index)}`, timezone: 'Europe/Rome', dayStart: '00:00', dayStartSource: 'default' as const }));
  const long = headerLines(it, request({ places: ['x'] }), meta({ places: names }));
  assert.equal(long[1]?.value, `${'0'.repeat(24)}, P1, P2, P3, P4, P5, P6, P7, P8, P9, e altri 2`);
  assert.equal(headerLines(it, request({ places: ['x'] }), meta({ places: names.slice(0, 10) }))[1]?.value.endsWith('P9'), true);
  assert.equal(headerLines(it, request(), meta({ places: names }))[1]?.value, 'Tutti (12)');
});

test('header lines list the filters by name: the first 10 then "and N more", a deleted user in the dictionary, free-price products only/excluded', () => {
  const it = createFormatting('it');
  const categories = Array.from({ length: 12 }, (_, index) => `C${String(index)}`);
  const lines = headerLines(it, request(), meta({ filters: { categories, operators: ['Verdi Maria', null], sentBy: [null], freeProduct: 'only' } }));
  assert.deepEqual(lines.slice(3), [
    { label: 'Categorie', value: 'C0, C1, C2, C3, C4, C5, C6, C7, C8, C9, e altri 2' },
    { label: 'Operatori', value: 'Verdi Maria, Utente eliminato' },
    { label: 'Inviato da', value: 'Utente eliminato' },
    { label: 'Prodotti a prezzo libero', value: 'solo' },
  ]);
  const en = headerLines(createFormatting('en'), request(), meta({ filters: { sentBy: [null], freeProduct: 'exclude' } }));
  assert.deepEqual(en.slice(3), [
    { label: 'Sent by', value: 'Deleted user' },
    { label: 'Free-price products', value: 'excluded' },
  ]);
  assert.deepEqual(headerLines(it, request(), meta({ filters: { operators: ['A'] } })).slice(3), [{ label: 'Operatori', value: 'A' }]);
});
