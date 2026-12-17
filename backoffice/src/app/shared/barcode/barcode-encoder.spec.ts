import { encodeBarcode, encodeGs1, MAX_BARCODE_LENGTH } from './barcode-encoder';

describe('encodeBarcode', () => {
  it('encodes a valid EAN-13 as EAN-13 with the quiet zones', () => {
    const result = encodeBarcode('4006381333931');
    if (!result.ok) {
      throw new Error('expected a symbol');
    }
    expect(result.symbol.symbology).toBe('ean13');
    expect(result.symbol.text).toBe('4006381333931');
    expect(result.symbol.width).toBe(11 + 95 + 7);
    // The first bar is the guard, after the left quiet zone.
    expect(result.symbol.bars[0]).toEqual({ x: 11, width: 1 });
    expect(result.symbol.bars[1]).toEqual({ x: 13, width: 1 });
    const last = result.symbol.bars.at(-1)!;
    expect(last.x + last.width).toBe(11 + 95);
  });

  it('encodes a valid EAN-8 as EAN-8', () => {
    const result = encodeBarcode('96385074');
    expect(result.ok && result.symbol.symbology).toBe('ean8');
    expect(result.ok && result.symbol.width).toBe(11 + 67 + 7);
  });

  it('prints 13 or 8 digits with a wrong check digit as Code 128', () => {
    for (const value of ['4006381333932', '96385075']) {
      const result = encodeBarcode(value);
      expect(result.ok && result.symbol.symbology).toBe('code128');
    }
  });

  it('encodes any other text as Code 128 with ten modules of quiet zone on each side', () => {
    const result = encodeBarcode('Hi');
    if (!result.ok) {
      throw new Error('expected a symbol');
    }
    expect(result.symbol.symbology).toBe('code128');
    // START B + H + i + checksum: 4 * 11 modules, plus the stop of 13.
    expect(result.symbol.width).toBe(10 + 44 + 13 + 10);
    expect(result.symbol.bars[0].x).toBe(10);
    const last = result.symbol.bars.at(-1)!;
    expect(last.x + last.width).toBe(10 + 44 + 13);
  });

  it('makes bars that never overlap and stay inside the symbol', () => {
    for (const value of ['4006381333931', '96385074', 'Flood 2026', '123456']) {
      const result = encodeBarcode(value);
      if (!result.ok) {
        throw new Error('expected a symbol');
      }
      let end = 0;
      for (const bar of result.symbol.bars) {
        expect(bar.x).toBeGreaterThanOrEqual(end);
        expect(bar.width).toBeGreaterThan(0);
        end = bar.x + bar.width;
      }
      expect(end).toBeLessThanOrEqual(result.symbol.width);
    }
  });

  it('reports the empty value', () => {
    expect(encodeBarcode('')).toEqual({ ok: false, issue: 'empty' });
  });

  it('refuses a value longer than the longest code', () => {
    expect(encodeBarcode('A'.repeat(MAX_BARCODE_LENGTH)).ok).toBe(true);
    expect(encodeBarcode('A'.repeat(MAX_BARCODE_LENGTH + 1))).toEqual({ ok: false, issue: 'tooLong' });
  });

  it('reports the first character that cannot be encoded', () => {
    expect(encodeBarcode('caffè')).toEqual({ ok: false, issue: 'unsupported', character: 'è' });
    expect(encodeBarcode('a€b£')).toEqual({ ok: false, issue: 'unsupported', character: '€' });
  });
});

describe('encodeGs1', () => {
  it('draws the GS1-128 symbol of the elements, with the quiet zones and the readable line', () => {
    const result = encodeGs1([{ ai: '01', value: '09501101530003' }]);
    if (!result.ok) {
      throw new Error('expected a symbol');
    }
    expect(result.symbol.symbology).toBe('gs1128');
    expect(result.symbol.text).toBe('(01)09501101530003');
    // 12 characters: 11 modules each, 13 for the stop, 10 modules of quiet zone on each side.
    expect(result.symbol.width).toBe(10 + 11 * 11 + 13 + 10);
    expect(result.symbol.bars[0].x).toBe(10);
    const last = result.symbol.bars.at(-1)!;
    expect(last.x + last.width).toBe(result.symbol.width - 10);
  });

  it('is an error, never an empty symbol, when the elements break their rules', () => {
    expect(encodeGs1([])).toEqual({ ok: false, issue: 'gs1' });
    expect(encodeGs1([{ ai: '01', value: '09501101530004' }])).toEqual({ ok: false, issue: 'gs1' });
  });
});
