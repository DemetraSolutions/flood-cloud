import { emptyEntry, entryIssue, entryIssues, lineOfField, NEW_LOT, passiveStockLines, StockLine, stockLinesBody } from './line-stock.model';

const LOT_LINE: StockLine = { index: 0, name: 'Latte', quantity: 4, tracking: { tracking: 'lot', lots: [{ id: 'l1', code: 'A', expiry: null }] } };
const EXPIRY_LINE: StockLine = { ...LOT_LINE, index: 1, tracking: { tracking: 'lotExpiry', lots: [] } };
const SERIAL_LINE: StockLine = { index: 2, name: 'Telefono', quantity: 2, tracking: { tracking: 'serial', lots: [] } };

describe('line stock model', () => {
  it('starts a line without a lot and with the whole quantity', () => {
    expect(emptyEntry(LOT_LINE)).toEqual({ choice: '', quantity: '4', code: '', expiry: '', serials: [] });
  });

  describe('entryIssue', () => {
    const entry = (change: object) => ({ ...emptyEntry(LOT_LINE), ...change });

    it('asks for a lot unless the goods leave the warehouse', () => {
      expect(entryIssue(LOT_LINE, entry({}))).toBe('lotRequired');
      expect(entryIssue({ ...LOT_LINE, unload: true }, entry({}))).toBeUndefined();
    });

    it('checks the quantity of an existing lot', () => {
      expect(entryIssue(LOT_LINE, entry({ choice: 'l1' }))).toBeUndefined();
      expect(entryIssue(LOT_LINE, entry({ choice: 'l1', quantity: 'x' }))).toBe('incorrect');
      expect(entryIssue(LOT_LINE, entry({ choice: 'l1', quantity: '0' }))).toBe('incorrect');
    });

    it('checks the code and the expiry of a new lot', () => {
      expect(entryIssue(LOT_LINE, entry({ choice: NEW_LOT }))).toBe('required');
      expect(entryIssue(LOT_LINE, entry({ choice: NEW_LOT, code: 'x'.repeat(51) }))).toBe('maxLength');
      expect(entryIssue(LOT_LINE, entry({ choice: NEW_LOT, code: 'N1' }))).toBeUndefined();
      expect(entryIssue(EXPIRY_LINE, entry({ choice: NEW_LOT, code: 'N1' }))).toBe('expiryRequired');
      expect(entryIssue(EXPIRY_LINE, entry({ choice: NEW_LOT, code: 'N1', expiry: '2027-02-30' }))).toBe('format');
      expect(entryIssue(EXPIRY_LINE, entry({ choice: NEW_LOT, code: 'N1', expiry: '2027-03-01' }))).toBeUndefined();
    });

    it('asks for as many serial numbers as the quantity, without repeating them', () => {
      const serials = (list: string[]) => ({ ...emptyEntry(SERIAL_LINE), serials: list });
      expect(entryIssue(SERIAL_LINE, serials([]))).toBe('serialsRequired');
      expect(entryIssue(SERIAL_LINE, serials(['A']))).toBe('serialQuantity');
      expect(entryIssue(SERIAL_LINE, serials(['A', 'A']))).toBe('incorrect');
      expect(entryIssue(SERIAL_LINE, serials(['A', 'x'.repeat(65)]))).toBe('maxLength');
      expect(entryIssue(SERIAL_LINE, serials(['A', 'B']))).toBeUndefined();
      expect(entryIssue(SERIAL_LINE, serials(['A', 'B\u0007']))).toBe('format');
      expect(entryIssue({ ...SERIAL_LINE, quantity: 400 }, serials(Array.from({ length: 301 }, (_, at) => `S${at}`)))).toBe('tooMany');
    });
  });

  it('lists the lines that cannot be sent', () => {
    expect(entryIssues([LOT_LINE, SERIAL_LINE], { 2: { ...emptyEntry(SERIAL_LINE), serials: ['A', 'B'] } })).toEqual({ 0: 'lotRequired' });
  });

  it('builds the lines of the body: a lot, a new lot or the serial numbers; a free choice of an unload is left out', () => {
    const entries = {
      0: { ...emptyEntry(LOT_LINE), choice: 'l1', quantity: '3,5' },
      1: { ...emptyEntry(EXPIRY_LINE), choice: NEW_LOT, code: ' N1 ', expiry: '2027-03-01' },
      2: { ...emptyEntry(SERIAL_LINE), serials: ['A', ' B '] },
    };
    expect(stockLinesBody([LOT_LINE, EXPIRY_LINE, SERIAL_LINE], entries)).toEqual([
      { index: 0, lots: [{ lotId: 'l1', quantity: 3.5 }] },
      { index: 1, newLot: { code: 'N1', expiry: '2027-03-01' } },
      { index: 2, serials: ['A', 'B'] },
    ]);
    expect(stockLinesBody([LOT_LINE, EXPIRY_LINE], { 1: { ...emptyEntry(EXPIRY_LINE), choice: NEW_LOT, code: 'N2' } })).toEqual([{ index: 1, newLot: { code: 'N2' } }]);
    expect(stockLinesBody([{ ...LOT_LINE, unload: true }], {})).toEqual([]);
  });

  it('finds the line a refusal names by its position in the lines sent', () => {
    const sent = [{ index: 4 }, { index: 7 }];
    expect(lineOfField('lines.1.lots', sent)).toBe(7);
    expect(lineOfField('data.lines.0.serials', sent)).toBe(4);
    expect(lineOfField('lines.5.lots', sent)).toBeNull();
    expect(lineOfField('storageId', sent)).toBeNull();
  });

  it('keeps the lines of a passive invoice whose matched product is tracked', () => {
    const lines = [
      { index: 0, description: 'Latte', quantity: 4 },
      { index: 1, description: '', quantity: 1 },
      { index: 2, description: 'Pane', quantity: 1 },
      { index: 3, description: 'Libero', quantity: 1 },
    ];
    const choices = { 0: { productId: 'p1' }, 1: { productId: 'p2' }, 2: { productId: 'p3' } };
    const read = new Map([
      ['p1', LOT_LINE.tracking],
      ['p2', SERIAL_LINE.tracking],
      ['p3', { tracking: 'none' as const, lots: [] }],
    ]);
    const found = passiveStockLines(lines, choices, read, true);
    expect(found.map((line) => [line.index, line.name, line.unload])).toEqual([[0, 'Latte', true], [1, '—', true]]);
    expect(passiveStockLines(lines, choices, undefined, false)).toEqual([]);
  });
});
