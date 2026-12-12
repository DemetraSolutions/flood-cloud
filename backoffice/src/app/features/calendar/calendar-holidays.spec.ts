import { easterSunday, holidayOf, holidaysOf } from './calendar-holidays';

describe('calendar holidays', () => {
  it('computes Easter Sunday', () => {
    expect(easterSunday(2025)).toBe('2025-04-20');
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2038)).toBe('2038-04-25');
  });

  it('lists the movable and the fixed holidays of a year', () => {
    const holidays = holidaysOf(2027);
    expect(holidays.get('2027-03-26')).toBe('GOOD_FRIDAY');
    expect(holidays.get('2027-03-28')).toBe('EASTER');
    expect(holidays.get('2027-03-29')).toBe('EASTER_MONDAY');
    expect(holidays.get('2027-01-01')).toBe('NEW_YEAR');
    expect(holidays.get('2027-01-06')).toBe('EPIPHANY');
    expect(holidays.get('2027-04-25')).toBe('LIBERATION');
    expect(holidays.get('2027-05-01')).toBe('LABOUR');
    expect(holidays.get('2027-06-02')).toBe('REPUBLIC');
    expect(holidays.get('2027-08-15')).toBe('ASSUMPTION');
    expect(holidays.get('2027-11-01')).toBe('ALL_SAINTS');
    expect(holidays.get('2027-12-08')).toBe('IMMACULATE');
    expect(holidays.get('2027-12-25')).toBe('CHRISTMAS');
    expect(holidays.get('2027-12-26')).toBe('ST_STEPHEN');
    expect(holidays.get('2027-12-31')).toBe('NEW_YEARS_EVE');
    expect(holidays.size).toBe(14);
  });

  it('caches the holidays of a year', () => {
    expect(holidaysOf(2026)).toBe(holidaysOf(2026));
    expect(holidaysOf(2026).get('2026-04-06')).toBe('EASTER_MONDAY');
  });

  it('names the holiday of a day and gives null on an ordinary day', () => {
    expect(holidayOf('2025-04-21')).toBe('EASTER_MONDAY');
    expect(holidayOf('2026-12-25')).toBe('CHRISTMAS');
    expect(holidayOf('2026-12-24')).toBeNull();
  });
});
