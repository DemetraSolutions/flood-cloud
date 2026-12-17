import { LotLabelKind, planLotLabel, PrintLot } from './lot-label';

const GTIN = '4006381333931';

function lot(overrides: Partial<PrintLot> = {}): PrintLot {
  return { id: 'l1', code: 'L-2026-001', expiry: '2026-12-31', barcode: 'LT7K3M9Q0ZXA', ...overrides };
}

describe('planLotLabel: the internal label', () => {
  const plan = (found: PrintLot | undefined) => planLotLabel('lot-code', [], found);

  it('prints the barcode of the lot on the 62 mm paper', () => {
    expect(plan(lot())).toEqual({
      ok: true,
      lot: lot(),
      code: 'LT7K3M9Q0ZXA',
      elements: null,
      width: 62,
    });
  });

  it('says a lot barcode must be generated first when the lot has none', () => {
    expect(plan(lot({ barcode: null }))).toEqual({ ok: false, issue: 'noLotBarcode' });
    expect(plan(lot({ barcode: '' }))).toEqual({ ok: false, issue: 'noLotBarcode' });
  });
});

describe('planLotLabel: the GS1-128 label', () => {
  const plan = (found: PrintLot | undefined, barcodes: string[] = [GTIN]) =>
    planLotLabel('lot-gs1', barcodes, found);

  it('prints (01)(17)(10) on the 100 mm paper', () => {
    const result = plan(lot({ code: 'L-2026-001' }));
    expect(result).toMatchObject({
      ok: true,
      code: '(01)04006381333931(17)261231(10)L-2026-001',
      width: 100,
      elements: [
        { ai: '01', value: '04006381333931' },
        { ai: '17', value: '261231' },
        { ai: '10', value: 'L-2026-001' },
      ],
    });
  });

  it('uses the 62 mm paper when the symbol fits', () => {
    // No expiry and a lot of one character: start, FNC1, 8 pairs, "10", switch, 1 character,
    // checksum and stop are 15 characters, 187 modules with the quiet zones, 46.75 mm.
    expect(plan(lot({ code: 'A', expiry: null }))).toMatchObject({ ok: true, width: 62 });
  });

  it('refuses a lot with a code longer than the symbol allows on the widest paper', () => {
    expect(plan(lot({ code: 'a1'.repeat(10) }))).toEqual({ ok: false, issue: 'tooWide' });
  });

  it('accepts a lot code of 20 digits, that set C packs in half the characters', () => {
    expect(plan(lot({ code: '1'.repeat(20) }))).toMatchObject({ ok: true, width: 100 });
  });

  it.each([
    ['a product without GTIN', lot(), ['PLU-1'], 'noGtin'],
    ['a lot code with a space', lot({ code: 'L 1' }), [GTIN], 'lotCharset'],
    ['a lot code of 21 characters', lot({ code: 'A'.repeat(21) }), [GTIN], 'lotLength'],
    ['an expiry that is not a date', lot({ expiry: '2026-02-30' }), [GTIN], 'expiry'],
  ])('refuses %s', (_, found, barcodes, issue) => {
    expect(plan(found, barcodes)).toEqual({ ok: false, issue });
  });
});

describe('planLotLabel: a lot that is not there', () => {
  it.each<LotLabelKind>(['lot-code', 'lot-gs1'])('is lotMissing for %s', (kind) => {
    expect(planLotLabel(kind, [GTIN], undefined)).toEqual({ ok: false, issue: 'lotMissing' });
  });
});
