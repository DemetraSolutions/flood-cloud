import { addSerials, isValidSerial, MAX_SERIAL_LENGTH, normalizeSerial, splitSerials } from './serials';

describe('normalizeSerial', () => {
  it('trims the ends and composes to NFC, keeping the capitals', () => {
    expect(normalizeSerial('  AbC-1  ')).toBe('AbC-1');
    expect(normalizeSerial('é')).toBe('é');
  });
});

describe('isValidSerial', () => {
  it('accepts 1 to 64 characters without control characters', () => {
    expect(isValidSerial('A')).toBe(true);
    expect(isValidSerial('x'.repeat(MAX_SERIAL_LENGTH))).toBe(true);
  });

  it('rejects empty, too long and control characters', () => {
    expect(isValidSerial('')).toBe(false);
    expect(isValidSerial('x'.repeat(MAX_SERIAL_LENGTH + 1))).toBe(false);
    expect(isValidSerial('a\tb')).toBe(false);
  });

  it.each([
    ['C0 control', '\u0001'],
    ['DEL', '\u007F'],
    ['C1 control', '\u0085'],
    ['zero-width space', '\u200B'],
    ['zero-width joiner', '\u200D'],
    ['word joiner', '\u2060'],
    ['line separator', '\u2028'],
    ['paragraph separator', '\u2029'],
    ['bidi embedding', '\u202A'],
    ['bidi override', '\u202E'],
    ['bidi isolate', '\u2066'],
    ['bidi isolate end', '\u2069'],
    ['byte order mark', '\uFEFF'],
  ])('rejects a %s inside the number', (_, character) => {
    expect(isValidSerial(`A${character}B`)).toBe(false);
  });

  it('accepts the characters next to the forbidden ranges', () => {
    expect(isValidSerial('\u0020\u00A0\u200A\u202F\u2065\u206A')).toBe(true);
  });
});

describe('splitSerials', () => {
  it('cuts by line (LF and CRLF) and drops blank lines', () => {
    expect(splitSerials('a\r\nb\n \n\nc')).toEqual(['a', 'b', 'c']);
    expect(splitSerials('')).toEqual([]);
  });
});

describe('addSerials', () => {
  it('adds normalized numbers', () => {
    expect(addSerials(['a'], [' b ', 'c'])).toEqual({ serials: ['a', 'b', 'c'], added: 2, rejected: [] });
  });

  it('leaves out invalid and duplicate numbers, each reason once', () => {
    const result = addSerials(['a'], ['', ' ', 'a', 'b', 'b', 'x\ty']);
    expect(result.serials).toEqual(['a', 'b']);
    expect(result.added).toBe(1);
    expect(result.rejected).toEqual(['invalid', 'duplicate']);
  });

  it('stops at the limit', () => {
    const result = addSerials(['a'], ['b', 'c', 'd'], 2);
    expect(result).toEqual({ serials: ['a', 'b'], added: 1, rejected: ['limit'] });
  });

  it('uses the default limit of 300', () => {
    const full = Array.from({ length: 300 }, (_, i) => `s${i}`);
    expect(addSerials(full, ['new']).rejected).toEqual(['limit']);
  });
});
