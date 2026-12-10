import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { CLOSURE_REPORT_PROJECTION, DUPLICATE_WINDOW_MS, classifyClosure, deviceKey, markDuplicates, netLines, parseClosure } from '../../src/modules/receipts-invoices/receipts-invoices.closures.ts';
import type { ClassifiedClosure } from '../../src/modules/receipts-invoices/receipts-invoices.closures.ts';
import { DEFAULT_TIME_ZONE, dayOf, daysOfMonth, monthWindow, timeZoneOf } from '../../src/modules/receipts-invoices/receipts-invoices.days.ts';
import { addToBucket, emptyBucket, numberRanges, parseDocument, receiptReferences } from '../../src/modules/receipts-invoices/receipts-invoices.documents.ts';
import type { ParsedDocument } from '../../src/modules/receipts-invoices/receipts-invoices.documents.ts';
import { addSaleReceipt, addSaleRefunds, allocateGross, assignZ, closureLocator, reportOf, reportKey, zTime } from '../../src/modules/receipts-invoices/receipts-invoices.sales.ts';
import type { ZStore } from '../../src/modules/receipts-invoices/receipts-invoices.sales.ts';
import { UNKNOWN_VAT_KEY, addGross, addVat, compareVat, netVat, splitGross, sumVat, vatKey, vatTotal } from '../../src/modules/receipts-invoices/receipts-invoices.vat.ts';
import type { VatMap } from '../../src/modules/receipts-invoices/receipts-invoices.vat.ts';

const oid = (n: number): ObjectId => ObjectId.createFromHexString(n.toString(16).padStart(24, '0'));
const hex = (n: number): string => oid(n).toHexString();

describe('vat', () => {
  it('keys by nature, then rate, then unknown', () => {
    assert.equal(vatKey(22, null), 'rate:22');
    assert.equal(vatKey(null, null), UNKNOWN_VAT_KEY);
    assert.equal(vatKey(0, 'N6'), 'nature:N6');
    assert.notEqual(vatKey(null, 'N6'), vatKey(null, 'N7'));
  });
  it('splits a gross into taxable and tax that add up', () => {
    assert.deepEqual(splitGross(122, 22), { taxableCents: 100, taxCents: 22 });
    assert.deepEqual(splitGross(100, null), { taxableCents: 100, taxCents: 0 });
    assert.deepEqual(splitGross(100, 0), { taxableCents: 100, taxCents: 0 });
    const odd = splitGross(333, 10);
    assert.equal(odd.taxableCents + odd.taxCents, 333);
  });
  it('adds, nets and sums lines', () => {
    const sold: VatMap = new Map();
    addGross(sold, 22, null, 122);
    addGross(sold, 22, null, 122);
    addVat(sold, { rate: null, nature: 'N6', taxableCents: 50, taxCents: 0 });
    assert.equal(vatTotal(sold), 294);
    const canceled: VatMap = new Map();
    addGross(canceled, 22, null, 122);
    const refunded: VatMap = new Map();
    addGross(refunded, 10, null, 110);
    addVat(refunded, { rate: null, nature: 'N6', taxableCents: 50, taxCents: 0 });
    const net = netVat(sold, canceled, refunded);
    assert.deepEqual(net.map((line) => [line.rate, line.nature, line.taxableCents + line.taxCents]), [[22, null, 122], [10, null, -110]]);
    const sum = sumVat([net, net, [{ rate: null, nature: null, taxableCents: 5, taxCents: 0 }]]);
    assert.equal(sum.length, 3);
    assert.equal(sumVat([[{ rate: 4, nature: null, taxableCents: 1, taxCents: 0 }], [{ rate: 4, nature: null, taxableCents: -1, taxCents: 0 }]]).length, 0);
  });
  it('orders rates high to low, then natures, then the unknown rate', () => {
    const lines = [{ rate: null, nature: null }, { rate: null, nature: 'N7' }, { rate: 4, nature: null }, { rate: 22, nature: null }, { rate: null, nature: 'N6' }, { rate: 0, nature: 'N6' }];
    lines.sort(compareVat);
    assert.deepEqual(lines.map((line) => line.nature ?? line.rate), [22, 4, 'N6', 'N6', 'N7', null]);
    assert.equal(compareVat({ rate: 0, nature: 'N6' }, { rate: 1, nature: 'N6' }), 0);
    assert.deepEqual([compareVat({ rate: null, nature: 'N7' }, { rate: null, nature: 'N6' }), compareVat({ rate: null, nature: 'N6' }, { rate: null, nature: 'N7' })], [1, -1]);
    assert.equal(compareVat({ rate: null, nature: null }, { rate: null, nature: null }), 0);
  });
});

describe('days', () => {
  it('knows the zone of a place and falls back to the default', () => {
    assert.equal(timeZoneOf('America/New_York'), 'America/New_York');
    assert.equal(timeZoneOf('Not/AZone'), DEFAULT_TIME_ZONE);
    assert.equal(timeZoneOf(''), DEFAULT_TIME_ZONE);
    assert.equal(timeZoneOf(undefined), DEFAULT_TIME_ZONE);
    assert.equal(timeZoneOf('Not/AZone'), DEFAULT_TIME_ZONE);
  });
  it('gives the day in the zone of the place', () => {
    const instant = new Date('2026-11-30T23:30:00.000Z');
    assert.equal(dayOf(instant, 'Europe/Rome'), '2026-12-01');
    assert.equal(dayOf(instant, 'America/New_York'), '2026-11-30');
  });
  it('windows and lists the days of a month', () => {
    const window = monthWindow('2026-02');
    assert.ok(window.from.getTime() < Date.UTC(2026, 1, 1) && window.to.getTime() > Date.UTC(2026, 2, 1));
    assert.equal(daysOfMonth('2026-02').length, 28);
    assert.equal(daysOfMonth('2024-02').length, 29);
    assert.equal(daysOfMonth('2026-12')[30], '2026-12-31');
  });
});

const tax = (value: number | null, taxable: number, taxAmount: number, natura = '') => ({ value, taxable, tax: taxAmount, natura });
const stored = (over: Record<string, unknown> = {}) => ({ _id: oid(1), placeId: oid(2), companyId: oid(3), date: new Date('2026-11-10T20:00:00Z'), settings: { serialNumber: 'S1', driver: 'epson' }, amount: 122, receiptsNumber: 3, canceledReceiptsNumber: 1, canceledReceiptsTotal: 0, refoundedReceiptsTotal: 0, taxDetails: [tax(22, 100, 22)], ...over });

describe('closures', () => {
  it('reads a stored closure and refuses one with no date or place', () => {
    const closure = parseClosure(stored())!;
    assert.equal(closure.amountCents, 12200);
    assert.equal(closure.serial, 'S1');
    assert.equal(closure.driver, 'epson');
    assert.equal(closure.reliable, true);
    assert.equal(closure.receipts, 3);
    assert.equal(parseClosure(stored({ date: 'x' })), null);
    assert.equal(parseClosure(stored({ date: new Date('x') })), null);
    assert.equal(parseClosure(stored({ placeId: null })), null);
    assert.equal(parseClosure(stored({ _id: null })), null);
    const bare = parseClosure({ _id: oid(1), placeId: oid(2), date: new Date(), amount: 'abc', receiptsNumber: -4 })!;
    assert.equal(bare.amountCents, null);
    assert.equal(bare.serial, '');
    assert.equal(bare.receipts, 0);
    assert.equal(bare.companyId, null);
    assert.ok(CLOSURE_REPORT_PROJECTION['amount'] === 1 && Object.isFrozen(CLOSURE_REPORT_PROJECTION));
  });
  it('marks unreliable details', () => {
    for (const taxDetails of ['junk', [tax(22, NaN as number, 1)], [tax(22, -1, 0)], [tax(22, 100, 50)], [tax(0, 100, 5, 'N4')], [tax(22, 1e9, 1)], [null]]) {
      assert.equal(parseClosure(stored({ taxDetails }))!.reliable, false, JSON.stringify(taxDetails));
    }
    assert.equal(parseClosure(stored({ taxDetails: [tax(null, 100, 0)] }))!.reliable, true);
    assert.equal(parseClosure(stored({ taxDetails: [tax(0, 100, 0, 'N6')] }))!.reliable, true);
    assert.equal(parseClosure(stored({ taxDetails: undefined }))!.reliable, true);
    assert.equal(parseClosure(stored({ taxDetails: Array.from({ length: 80 }, () => tax(22, 100, 22)) }))!.sold.get('rate:22')!.taxableCents, 50 * 10000);
  });
  it('classifies full closures and their corrections', () => {
    const full = classifyClosure(parseClosure(stored())!);
    assert.equal(full.state, 'full');
    assert.equal(full.grossCents, 12200);
    assert.equal(full.correction, null);
    assert.equal(full.excluded, null);
    assert.deepEqual(netLines(full).map((line) => line.taxableCents), [10000]);
    const totals = classifyClosure(parseClosure(stored({ canceledReceiptsTotal: 5, canceledTaxDetails: [tax(22, 100, 22)], refoundedReceiptsTotal: 1, refoundedTaxDetails: [] }))!);
    assert.equal(totals.correction, 'totalsFromDetails');
    assert.equal(totals.canceledCents, 12200);
    assert.equal(totals.refundedCents, 0);
    const agree = classifyClosure(parseClosure(stored({ canceledReceiptsTotal: 122, canceledTaxDetails: [tax(22, 100, 22)] }))!);
    assert.equal(agree.correction, null);
    assert.equal(agree.canceledCents, 12200);
    const fromDetails = classifyClosure(parseClosure(stored({ amount: 99999999999 }))!);
    assert.equal(fromDetails.correction, 'amountFromDetails');
    assert.equal(fromDetails.grossCents, 12200);
    assert.equal(classifyClosure(parseClosure(stored({ amount: null }))!).correction, 'amountFromDetails');
    const bad = classifyClosure(parseClosure(stored({ amount: 5, taxDetails: [tax(22, 100, 50)] }))!);
    assert.equal(bad.state, 'unreliable');
    assert.equal(bad.excluded, 'unreliable');
    assert.equal(bad.grossCents, 0);
  });
  it('classifies closures with no details', () => {
    const none = { taxDetails: [] };
    assert.equal(classifyClosure(parseClosure(stored({ ...none, amount: 50, canceledReceiptsTotal: 1, refoundedReceiptsTotal: 2 }))!).state, 'amountOnly');
    assert.equal(classifyClosure(parseClosure(stored({ ...none, amount: 0 }))!).state, 'empty');
    assert.equal(classifyClosure(parseClosure(stored({ ...none, amount: 'x' }))!).state, 'empty');
    assert.equal(classifyClosure(parseClosure(stored({ ...none, amount: -3 }))!).state, 'unreliable');
    assert.equal(classifyClosure(parseClosure(stored({ ...none, amount: 2000000 }))!).state, 'unreliable');
    const only = classifyClosure(parseClosure(stored({ ...none, amount: 50, canceledReceiptsTotal: 1, refoundedReceiptsTotal: 2 }))!);
    assert.equal(only.canceledCents, 100);
    assert.equal(only.refundedCents, 200);
  });
  it('marks a repeat of the same printer, amount and time as a duplicate', () => {
    const make = (id: number, minutes: number, amount: number, serial = 'S1', place = 2): ClassifiedClosure => classifyClosure(parseClosure(stored({ _id: oid(id), placeId: oid(place), settings: { serialNumber: serial }, date: new Date(Date.UTC(2026, 10, 10, 20, minutes)), amount, taxDetails: [tax(22, amount * 100 / 1.22 / 100, amount - amount / 1.22)] }))!);
    const empty = classifyClosure(parseClosure(stored({ _id: oid(9), amount: 0, taxDetails: [] }))!);
    const marked = markDuplicates([make(3, 5, 50), make(1, 0, 50), make(2, 2, 50), make(4, 0, 50, 'S2'), make(5, 0, 50, 'S1', 7), make(6, 30, 50), make(7, 4, 60), empty]);
    const byId = new Map(marked.map((closure) => [closure.id, closure]));
    assert.equal(byId.get(hex(1))!.excluded, null);
    assert.equal(byId.get(hex(2))!.excluded, 'duplicate');
    assert.equal(byId.get(hex(2))!.duplicateOf, hex(1));
    assert.equal(byId.get(hex(3))!.excluded, 'duplicate');
    assert.equal(byId.get(hex(4))!.excluded, null);
    assert.equal(byId.get(hex(5))!.excluded, null);
    assert.equal(byId.get(hex(6))!.excluded, null);
    assert.equal(byId.get(hex(7))!.excluded, null);
    assert.equal(byId.get(hex(9))!.excluded, null);
    assert.equal(DUPLICATE_WINDOW_MS, 600000);
    assert.equal(deviceKey('a', 'b'), 'a|b');
  });
});

describe('documents', () => {
  const doc = (over: Record<string, unknown> = {}) => ({ _id: oid(1), type: 'invoice', tipo: 'TD01', number: 4, ps: 'A', date: new Date('2026-11-10T10:00:00Z'), placeId: oid(2), total: 122, taxable: 100, tax: 22, receipts: false, ...over });
  it('reads documents into columns', () => {
    const invoice = parseDocument(doc())!;
    assert.equal(invoice.key, 'TD01');
    assert.equal(invoice.totalCents, 12200);
    assert.equal(invoice.credit, false);
    assert.equal(invoice.sectional, 'A');
    assert.equal(parseDocument(doc({ tipo: 'TD24', receipts: true }))!.key, 'TD24-receipts'); // gitleaks:allow (document type key, not a secret)
    assert.equal(parseDocument(doc({ tipo: 'TD24' }))!.key, 'TD24-ddt');
    assert.equal(parseDocument(doc({ tipo: 'TD99' }))!.key, 'other');
    assert.equal(parseDocument(doc({ tipo: null, placeId: null }))!.key, 'other');
    assert.equal(parseDocument(doc({ tipo: null, placeId: null }))!.placeId, null);
    assert.equal(parseDocument(doc({ type: 'credit-note', tipo: null }))!.credit, true);
    assert.equal(parseDocument(doc({ tipo: 'TD04' }))!.credit, true);
    assert.equal(parseDocument(doc({ date: 'x' })), null);
    assert.equal(parseDocument(doc({ date: new Date('x') })), null);
    assert.equal(parseDocument(doc({ _id: null })), null);
    assert.equal(parseDocument(doc({ total: 'x', number: 'x' }))!.totalCents, 0);
  });
  it('adds to a bucket and finds the ranges of numbers', () => {
    const bucket = emptyBucket();
    addToBucket(bucket, { taxableCents: 1, taxCents: 2, totalCents: 3 });
    assert.deepEqual(bucket, { count: 1, taxableCents: 1, taxCents: 2, totalCents: 3 });
    const mk = (number: number | null, sectional: string | null, credit = false): ParsedDocument => parseDocument(doc({ number, ps: sectional, type: credit ? 'credit-note' : 'invoice', tipo: null }))!;
    const ranges = numberRanges([mk(3, 'B'), mk(1, 'B'), mk(2, 'B'), mk(7, null), mk(null, 'B'), mk(5, 'B', true), mk(9, 'A')]);
    assert.deepEqual(ranges.map((range) => [range.sectional, range.credit, range.first, range.last, range.count]), [[null, false, 7, 7, 1], ['A', false, 9, 9, 1], ['B', false, 1, 3, 3], ['B', true, 5, 5, 1]]);
  });
  it('reads the receipts an invoice gathers', () => {
    const refs = (day: unknown, type = 'SCONTRINO') => [{ TipoDato: type, RiferimentoData: day }];
    const references = receiptReferences({ placeId: oid(2), lines: [{ q: 2, t: 10.5, refs: refs('2026-11-03') }, { q: 1, t: 1, refs: refs('2026-11-03', 'DDT') }, { q: 1, t: 1, refs: refs('03/11/2026') }, { q: 1, t: 1, refs: [null] }, { q: 1, t: 1, refs: 'x' }, null, { refs: refs('2026-11-04') }, { q: 1, t: 1, refs: [{ TipoDato: 'SCONTRINO', RiferimentoData: 5 }] }] });
    assert.deepEqual(references, [{ placeId: hex(2), day: '2026-11-03', cents: 2100 }, { placeId: hex(2), day: '2026-11-04', cents: 0 }]);
    assert.deepEqual(receiptReferences({ lines: 'x' }), []);
    assert.equal(receiptReferences({ lines: [{ q: 1, t: 1, refs: refs('2026-11-03') }] })[0]!.placeId, null);
  });
});

describe('sales', () => {
  const sum = (map: VatMap) => vatTotal(map);
  it('allocates a gross over the lines by rate, exactly', () => {
    const map: VatMap = new Map();
    allocateGross(map, 1000, [{ q: 1, t: 10, v: 22 }, { q: 1, t: 5, v: 22 }, { q: 1, t: 10, v: 10 }, { q: 1, t: 10, v: 4 }, { q: 1, t: 10, v: 0, n: 'N4' }, null, { q: 'x', t: 1, v: 22 }, { q: 0, t: 5, v: 22 }]);
    assert.equal(sum(map), 1000);
    assert.equal(map.size, 4);
    const negative: VatMap = new Map();
    allocateGross(negative, -999, [{ q: 3, t: 1, v: 22 }, { q: 3, t: 1, v: 10 }, { q: 3, t: 1, v: 4 }]);
    assert.equal(sum(negative), -999);
    const unknown: VatMap = new Map();
    allocateGross(unknown, 500, 'junk');
    assert.deepEqual([...unknown.keys()], [UNKNOWN_VAT_KEY]);
    allocateGross(unknown, 5, [{ q: 1, t: 1, v: 22 }, { q: 1, t: 1, v: 10 }]);
    assert.equal(sum(unknown), 505);
    assert.equal(reportOf(4), '4');
    assert.equal(reportOf('x'), null);
  });
  const sale = (over: Record<string, unknown> = {}) => ({ p: hex(2), s: 'S1', d: new Date('2026-11-10T10:00:00Z'), num: 1, r: 5, a: 12.2, lines: [{ q: 1, t: 12.2, v: 22 }], refunds: [], ...over }) as never;
  const period = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z') };
  it('adds receipts to the group of their report', () => {
    const store: ZStore = new Map();
    addSaleReceipt(store, sale(), period.from);
    addSaleReceipt(store, sale({ a: 'x' }), period.from);
    addSaleReceipt(store, sale({ r: null }), period.from);
    addSaleReceipt(store, sale({ num: null }), period.from);
    addSaleReceipt(store, sale({ d: new Date('2026-01-01') }), period.from);
    const z = store.get(reportKey(hex(2), 'S1', '5'))!;
    assert.equal(z.receipts, 2);
    assert.equal(z.grossCents, 1220);
    assert.equal(zTime(z), new Date('2026-11-10T10:00:00Z').getTime());
  });
  it('adds refunds and cancellations', () => {
    const store: ZStore = new Map();
    const refund = (over: Record<string, unknown> = {}) => ({ num: 2, r: 5, d: new Date('2026-11-10T11:00:00Z'), a: 5, lines: [{ q: 1, t: 5, v: 22 }], ...over });
    addSaleRefunds(store, sale({ refunds: [refund(), refund({ c: true, a: null, pv: 3 }), refund({ a: null, pv: null }), refund({ d: 'x' }), refund({ d: '2026-11-10T12:00:00Z' }), refund({ r: null }), refund({ num: null }), refund({ d: new Date('2025-01-01') }), refund({ d: new Date('2027-01-01') }), null] }), period);
    addSaleRefunds(store, sale({ fs: 'canceled', refunds: [refund({ num: 3 }), refund({ num: 4 })] }), period);
    addSaleRefunds(store, sale({ refunds: 'x' }), period);
    const z = store.get(reportKey(hex(2), 'S1', '5'))!;
    assert.equal(z.refundCount, 5 - 0);
    assert.equal(z.voidCount, 2);
    assert.equal(z.voidCents, 800);
    assert.equal(z.refundCents, 500 + 0 + 500 + 500 + 500);
  });
  it('dates a refund that has no date of its own, or one that is no date, with the date of its sale', () => {
    for (const d of [null, undefined, 42, 'x']) {
      const store: ZStore = new Map();
      addSaleRefunds(store, sale({ d: new Date('2026-11-10T10:00:00Z'), refunds: [{ num: 2, r: 5, d, a: 5, lines: [{ q: 1, t: 5, v: 22 }] }] }), period);
      const z = store.get(reportKey(hex(2), 'S1', '5'))!;
      assert.deepEqual([z.refundCount, z.refundCents, zTime(z)], [1, 500, new Date('2026-11-10T10:00:00Z').getTime()], String(d));
    }
    // A sale outside the period takes such a refund out with it.
    const outside: ZStore = new Map();
    addSaleRefunds(outside, sale({ d: new Date('2025-01-01T10:00:00Z'), refunds: [{ num: 2, r: 5, d: null, a: 5, lines: [] }] }), period);
    assert.equal(outside.size, 0);
  });
  const closureAt = (id: number, iso: string, serial = 'S1', place = 2): ClassifiedClosure => classifyClosure(parseClosure(stored({ _id: oid(id), placeId: oid(place), settings: { serialNumber: serial }, date: new Date(iso), amount: 0, taxDetails: [] }))!);
  it('finds the closure of a moment and assigns the highest report', () => {
    const closures = [closureAt(1, '2026-11-10T22:00:00Z'), closureAt(2, '2026-11-11T22:00:00Z'), closureAt(3, '2026-11-10T22:00:00Z', ''), closureAt(4, '2026-11-10T22:00:00Z', 'S9', 7), closureAt(5, '2026-11-11T22:00:00Z', 'S8', 7), closureAt(6, '2026-11-12T22:00:00Z', 'S7', 7), closureAt(7, '2026-11-12T23:00:00Z', 'S6', 7)];
    const locate = closureLocator(closures);
    const at = (iso: string) => new Date(iso).getTime();
    assert.equal(locate(hex(2), 'S1', at('2026-11-10T10:00:00Z'))!.id, hex(1));
    assert.equal(locate(hex(2), 'S1', at('2026-11-11T10:00:00Z'))!.id, hex(2));
    assert.equal(locate(hex(2), 'S1', at('2026-11-20T10:00:00Z')), undefined);
    assert.equal(locate(hex(2), 'S1', at('2026-11-08T10:00:00Z')), undefined);
    assert.equal(locate(hex(2), 'S5', at('2026-11-10T10:00:00Z'))!.id, hex(3));
    assert.equal(locate(hex(7), '', at('2026-11-10T10:00:00Z')), undefined);
    assert.equal(locate(hex(9), 'S1', at('2026-11-10T10:00:00Z')), undefined);
    assert.equal(locate(hex(9), '', at('2026-11-10T10:00:00Z')), undefined, 'a place with no closure at all, and a receipt with no printer');
    const empty = closureLocator([closureAt(1, '2026-11-10T22:00:00Z')]);
    assert.equal(empty(hex(2), '', at('2026-11-10T10:00:00Z'))!.id, hex(1));
    const store: ZStore = new Map();
    for (const report of [5, 6]) {
      addSaleReceipt(store, sale({ r: report }), period.from);
    }
    addSaleReceipt(store, sale({ r: 4, s: 'S2' }), period.from);
    addSaleReceipt(store, sale({ p: hex(8), r: 2 }), period.from);
    const assigned = assignZ(locate, store);
    assert.equal(assigned.get(hex(1))!.report, '6');
    assert.equal(assigned.size, 2);
    assert.equal(assigned.get(hex(3))!.report, '4');
  });
});
