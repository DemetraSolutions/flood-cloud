import {
  daysIn,
  grainOf,
  isDay,
  isTime,
  MAX_DAILY_DAYS,
  PERIOD_PRESETS,
  periodMaxDays,
} from './stats-period';

describe('isDay', () => {
  it('accepts real calendar days', () => {
    expect(isDay('2026-11-18')).toBe(true);
    expect(isDay('2028-02-29')).toBe(true);
  });

  it('rejects days that do not exist', () => {
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('2026-00-10')).toBe(false);
    expect(isDay('2026-04-31')).toBe(false);
  });

  it('rejects other formats', () => {
    expect(isDay('')).toBe(false);
    expect(isDay('18/11/2026')).toBe(false);
    expect(isDay('2026-1-8')).toBe(false);
    expect(isDay('2026-11-18T10:00')).toBe(false);
  });
});

describe('isTime', () => {
  it('accepts 24 hour times', () => {
    expect(isTime('00:00')).toBe(true);
    expect(isTime('09:30')).toBe(true);
    expect(isTime('23:59')).toBe(true);
  });

  it('rejects the rest', () => {
    expect(isTime('24:00')).toBe(false);
    expect(isTime('12:60')).toBe(false);
    expect(isTime('9:30')).toBe(false);
    expect(isTime('')).toBe(false);
    expect(isTime('12:30:00')).toBe(false);
  });
});

describe('daysIn', () => {
  it('counts both ends', () => {
    expect(daysIn({ from: '2026-11-18', to: '2026-11-18' })).toBe(1);
    expect(daysIn({ from: '2026-11-01', to: '2026-11-30' })).toBe(30);
  });

  it('counts leap and common years', () => {
    expect(daysIn({ from: '2028-01-01', to: '2028-12-31' })).toBe(366);
    expect(daysIn({ from: '2027-01-01', to: '2027-12-31' })).toBe(365);
  });

  it('counts whole days across the daylight saving change', () => {
    expect(daysIn({ from: '2026-03-28', to: '2026-03-30' })).toBe(3);
    expect(daysIn({ from: '2026-10-24', to: '2026-10-26' })).toBe(3);
    expect(daysIn({ from: '2026-03-01', to: '2026-10-31' })).toBe(245);
  });
});

describe('PERIOD_PRESETS', () => {
  it('are the periods the server resolves, then a custom one', () => {
    expect(PERIOD_PRESETS).toEqual([
      'today',
      'yesterday',
      'thisWeek',
      'lastWeek',
      'thisMonth',
      'previousMonth',
      'thisYear',
      'custom',
    ]);
  });
});

describe('periodMaxDays', () => {
  it.each([
    ['today', 1],
    ['yesterday', 1],
    ['thisWeek', 7],
    ['lastWeek', 7],
    ['thisMonth', 31],
    ['previousMonth', 31],
    ['thisYear', 366],
  ] as const)('is the longest %s can be', (period, days) => {
    expect(periodMaxDays({ period })).toBe(days);
  });

  it('is the number of days of a custom range', () => {
    expect(periodMaxDays({ from: '2026-11-01', to: '2026-11-10' })).toBe(10);
  });
});

describe('grainOf', () => {
  it('is the choice of the user when there is one', () => {
    expect(grainOf('month', 1)).toBe('month');
    expect(grainOf('day', 366)).toBe('day');
  });

  it('is by day up to the limit and by week above it when the user chose nothing', () => {
    expect(grainOf(null, MAX_DAILY_DAYS)).toBe('day');
    expect(grainOf(null, MAX_DAILY_DAYS + 1)).toBe('week');
    expect(MAX_DAILY_DAYS).toBe(62);
  });
});
