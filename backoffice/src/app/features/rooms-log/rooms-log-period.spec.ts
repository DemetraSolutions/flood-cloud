import {
  defaultPeriod,
  fromLocalInput,
  parseInstant,
  periodProblem,
  toLocalInput,
} from './rooms-log-period';

describe('rooms log period', () => {
  describe('parseInstant', () => {
    it.each([
      ['2026-12-09T10:00:00.000Z', '2026-12-09T10:00:00.000Z'],
      ['2026-12-09T10:00Z', '2026-12-09T10:00:00.000Z'],
      ['2026-12-09T10:00:30Z', '2026-12-09T10:00:30.000Z'],
    ])('reads %s', (value, expected) => {
      expect(parseInstant(value)).toBe(expected);
    });

    it.each([undefined, '', 'tomorrow', '2026-12-09', '2026-12-09T10:00', '2026-13-45T10:00:00Z'])(
      'refuses %s',
      (value) => {
        expect(parseInstant(value)).toBeNull();
      },
    );
  });

  describe('local fields', () => {
    it('writes an instant as the text of a datetime-local field and reads it back', () => {
      const text = toLocalInput('2026-12-09T10:05:00.000Z');
      expect(text).toMatch(/^2026-12-\d{2}T\d{2}:\d{2}$/);
      expect(fromLocalInput(text)).toBe('2026-12-09T10:05:00.000Z');
    });

    it('reads the text in the time zone of the browser', () => {
      expect(fromLocalInput('2026-12-09T00:00')).toBe(new Date(2026, 11, 9).toISOString());
    });

    it.each(['', '2026-12-09', '2026-12-09T10', 'ab', '2026-99-99T10:00'])(
      'does not read %j (the user is still typing)',
      (text) => {
        expect(fromLocalInput(text)).toBeNull();
      },
    );
  });

  it('starts from today 00:00 to tomorrow 00:00 of the browser', () => {
    const period = defaultPeriod(new Date(2026, 11, 9, 15, 30));
    expect(period).toEqual({
      from: new Date(2026, 11, 9).toISOString(),
      to: new Date(2026, 11, 10).toISOString(),
    });
    expect(defaultPeriod(new Date(2026, 11, 31, 23, 59)).to).toBe(
      new Date(2027, 0, 1).toISOString(),
    );
  });

  describe('periodProblem', () => {
    const from = '2026-12-01T00:00:00.000Z';

    it('accepts a period of up to 31 days', () => {
      expect(periodProblem(from, '2026-12-02T00:00:00.000Z')).toBeNull();
      expect(periodProblem(from, '2027-01-01T00:00:00.000Z')).toBeNull();
    });

    it('refuses an end that is not after the start', () => {
      expect(periodProblem(from, from)).toBe('ORDER');
      expect(periodProblem(from, '2026-11-30T00:00:00.000Z')).toBe('ORDER');
    });

    it('refuses more than 31 days', () => {
      expect(periodProblem(from, '2027-01-01T00:00:01.000Z')).toBe('TOO_LONG');
    });
  });
});
