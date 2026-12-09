import { TestBed } from '@angular/core/testing';
import { block, day, place, sampleDay } from '../../../testing/receipts-invoices';
import { I18nService } from '../../core/i18n/i18n.service';
import { DASH } from '../documents/documents-format';
import {
  ANOMALY_SUFFIX,
  cellsOf,
  columnGroups,
  compareVat,
  dayText,
  invoiceTypeKey,
  money,
  numberingCheck,
  vatColumnsOf,
  vatKey,
  vatLabel,
} from './receipts-invoices-support';
import { ANOMALY_KINDS } from './receipts-invoices.types';

const plain = (text: string) => text.replace(/[  ]/g, ' ');

function i18n(): I18nService {
  const service = TestBed.inject(I18nService);
  vi.spyOn(service, 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  return service;
}

afterEach(() => vi.restoreAllMocks());

describe('receipts and invoices support', () => {
  it('has a dictionary suffix for every kind of anomaly', () => {
    expect(Object.keys(ANOMALY_SUFFIX).sort()).toEqual([...ANOMALY_KINDS].sort());
  });

  it('keys the VAT lines by nature, rate or the unknown rate', () => {
    expect(vatKey({ rate: 22, nature: null })).toBe('rate:22');
    expect(vatKey({ rate: null, nature: 'N6' })).toBe('nature:N6');
    expect(vatKey({ rate: null, nature: null })).toBe('rate:?');
  });

  it('orders the rates from the highest, then the natures by name, then the unknown rate', () => {
    const lines = [
      { rate: null, nature: null },
      { rate: null, nature: 'N7' },
      { rate: 4, nature: null },
      { rate: null, nature: 'N6' },
      { rate: 22, nature: null },
      { rate: null, nature: 'N6' },
      { rate: 10, nature: null },
    ];
    expect([...lines].sort(compareVat).map(vatKey)).toEqual(['rate:22', 'rate:10', 'rate:4', 'nature:N6', 'nature:N6', 'nature:N7', 'rate:?']);
    expect(compareVat({ rate: null, nature: 'N7' }, { rate: null, nature: 'N6' })).toBe(1);
    expect(compareVat({ rate: null, nature: null }, { rate: null, nature: null })).toBe(0);
  });

  it('finds the VAT columns of a place in its days and its totals', () => {
    const rate = (value: number) => ({ rate: value, nature: null, taxableCents: 1, taxCents: 1 });
    const found = vatColumnsOf(
      place({
        days: [day('2026-11-01', { rt: { vat: [rate(10)] } }), day('2026-11-02', { rt: { vat: [rate(22), { rate: null, nature: 'N6', taxableCents: 1, taxCents: 0 }] } })],
        totals: block({ rt: { vat: [rate(22), rate(4)] } }),
      }),
    );
    expect(found.map(vatKey)).toEqual(['rate:22', 'rate:10', 'rate:4', 'nature:N6']);
  });

  it('labels a rate, a nature and a missing rate', () => {
    const service = i18n();
    expect(vatLabel(service, { rate: 22, nature: null })).toBe('22%');
    expect(vatLabel(service, { rate: null, nature: 'N7' })).toBe('N7');
    expect(vatLabel(service, { rate: null, nature: null })).toBe('RECEIPTS_INVOICES.NO_RATE');
  });

  it('formats cents as euros, with a dash for a zero where asked', () => {
    const service = i18n();
    expect(plain(money(service, 12345, 'EUR'))).toContain('123,45');
    expect(money(service, 0, 'EUR', true)).toBe(DASH);
    expect(plain(money(service, 0, 'EUR'))).toContain('0,00');
    expect(plain(money(service, -500, 'EUR', true))).toContain('5,00');
  });

  it('writes a day as the same calendar day in any time zone', () => {
    const service = i18n();
    expect(dayText(service, '2026-11-10')).toContain('10');
    expect(dayText(service, '2026-11-10').toLowerCase()).toContain('mar');
  });

  it('keys the label of a type of invoice', () => {
    expect(invoiceTypeKey('TD24-ddt')).toBe('RECEIPTS_INVOICES.TYPE.TD24_DDT');
    expect(invoiceTypeKey('TD01')).toBe('RECEIPTS_INVOICES.TYPE.TD01');
    expect(invoiceTypeKey('other')).toBe('RECEIPTS_INVOICES.TYPE.OTHER');
  });

  it('builds the groups of columns, the VAT ones from the data', () => {
    const service = i18n();
    const vat = [
      { rate: 22, nature: null, taxableCents: 0, taxCents: 0 },
      { rate: null, nature: 'N6', taxableCents: 0, taxCents: 0 },
    ];
    const groups = columnGroups(service, vat);
    expect(groups.map((group) => group.key)).toEqual(['rt', 'vat', 'other', 'invoices', 'combined']);
    expect(groups.find((group) => group.key === 'vat')?.columns.map((column) => column.key)).toEqual(['rate:22:taxable', 'rate:22:tax', 'nature:N6:taxable', 'nature:N6:tax']);
    expect(groups.find((group) => group.key === 'invoices')?.columns).toHaveLength(11);
    expect(columnGroups(service, []).find((group) => group.key === 'vat')?.columns).toEqual([]);
  });

  it('has as many cells as columns', () => {
    const service = i18n();
    const vat = [
      { rate: 22, nature: null, taxableCents: 0, taxCents: 0 },
      { rate: 10, nature: null, taxableCents: 0, taxCents: 0 },
    ];
    const columns = columnGroups(service, vat).flatMap((group) => group.columns);
    expect(cellsOf(service, sampleDay(), vat, 'EUR')).toHaveLength(columns.length);
    expect(cellsOf(service, block(), [], 'EUR')).toHaveLength(columnGroups(service, []).flatMap((group) => group.columns).length);
  });

  it('formats the figures of a day: the details with a dash at zero, the invoices with their count', () => {
    const service = i18n();
    const vat = [
      { rate: 22, nature: null, taxableCents: 0, taxCents: 0 },
      { rate: 10, nature: null, taxableCents: 0, taxCents: 0 },
    ];
    const cells = cellsOf(service, sampleDay(), vat, 'EUR').map((cell) => ({ text: plain(cell.text), note: cell.note }));
    const [gross, canceled, refunded, net, receipts, taxable22, tax22, taxable10, tax10, unallocated, invoiced, td01] = cells;
    expect(gross.text).toContain('122,00');
    expect(canceled.text).toContain('12,20');
    expect(refunded.text).toBe(DASH);
    expect(net.text).toContain('109,80');
    expect(receipts).toEqual({ text: '5', note: 'RECEIPTS_INVOICES.CANCELED_RECEIPTS {"count":1}' });
    expect(taxable22.text).toContain('90,00');
    expect(tax22.text).toContain('19,80');
    expect([taxable10.text, tax10.text, unallocated.text]).toEqual([DASH, DASH, DASH]);
    expect(invoiced.text).toContain('20,00');
    expect(td01.text).toContain('50,00');
    expect(td01.note).toBe('RECEIPTS_INVOICES.DOCUMENTS_COUNT {"count":1}');
    const last = cells.slice(-3);
    expect(last[0].text).toContain('70,00');
    expect(last[1].text).toContain('10,00');
    expect(last[1].note).toBe('RECEIPTS_INVOICES.DOCUMENTS_COUNT {"count":1}');
    expect(last[2].text).toContain('149,80');
    const empty = cellsOf(service, block(), [], 'EUR');
    expect(empty[4].note).toBeNull();
    expect(empty[11].text).toBe(DASH);
    expect(empty[11].note).toBeNull();
  });

  it('judges the numbering of a sectional', () => {
    const range = (first: number, last: number, count: number) => ({ sectional: 'A', credit: false, first, last, count });
    expect(numberingCheck(range(1, 10, 10))).toBe('ok');
    expect(numberingCheck(range(1, 10, 11))).toBe('duplicates');
    expect(numberingCheck(range(1, 10, 9))).toBe('gaps');
  });

  it('builds a place of the fixtures with no day, whose totals are an empty block', () => {
    expect(place({ days: [] }).totals).toEqual(block());
  });
});
