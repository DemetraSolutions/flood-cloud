import { formatBirthday, formatDay, formatMonth } from './crm-format';

describe('CRM formats', () => {
  it('shows a day of the server as a medium date, never moved by a time zone', () => {
    expect(formatDay('2026-11-05', 'it')).toBe('5 nov 2026');
    expect(formatDay('2026-01-01', 'it')).toBe('1 gen 2026');
    expect(formatDay('2026-12-31', 'it')).toBe('31 dic 2026');
  });

  it('shows a month of the server as a short month and the year', () => {
    expect(formatMonth('2026-11', 'it')).toBe('nov 2026');
    expect(formatMonth('2026-01', 'it')).toBe('gen 2026');
  });

  it('shows a birthday as day and month, without a year, 29 February included', () => {
    expect(formatBirthday(3, 12, 'it')).toBe('12 marzo');
    expect(formatBirthday(1, 1, 'it')).toBe('1 gennaio');
    expect(formatBirthday(2, 29, 'it')).toBe('29 febbraio');
  });
});
