import {
  canceledByKey,
  dayInstants,
  dayOf,
  effectiveDays,
  isKnownProvider,
  isKnownStatus,
  isReservationOrigin,
  isReservationSort,
  preview,
  RESERVATION_STATUSES,
  statusKey,
  STATUS_TONES,
  statusTone,
  validDay,
} from './table-reservation.types';

describe('table reservation types', () => {
  it('knows the eleven states and gives each a tone', () => {
    expect(RESERVATION_STATUSES).toHaveLength(11);
    expect(Object.keys(STATUS_TONES).sort()).toEqual([...RESERVATION_STATUSES].sort());
    expect(RESERVATION_STATUSES.every(isKnownStatus)).toBe(true);
    expect(isKnownStatus('refused')).toBe(false);
    expect(isKnownStatus(null)).toBe(false);
  });

  it('keys and tones a state, neutral for a state it does not know', () => {
    expect(statusKey('arrived')).toBe('TABLE_RESERVATIONS.STATUS.arrived');
    expect(statusTone('confirmed')).toBe('success');
    expect(statusTone('rejected')).toBe('danger');
    expect(statusTone('something-new')).toBe('neutral');
    expect(statusTone(null)).toBe('neutral');
  });

  it('checks the origins and keys who canceled a reservation', () => {
    expect(isReservationOrigin('public')).toBe(true);
    expect(['other', '', null, undefined].some(isReservationOrigin)).toBe(false);
    expect(canceledByKey('store')).toBe('TABLE_RESERVATIONS.CANCELED_BY.store');
  });

  it('checks the orders and the sources', () => {
    expect(['date', '-date', 'seats', '-seats'].every(isReservationSort)).toBe(true);
    expect(isReservationSort('placeName')).toBe(false);
    expect(isReservationSort(undefined)).toBe(false);
    expect(isKnownProvider('plateform')).toBe(true);
    expect(isKnownProvider('other')).toBe(false);
  });

  it('cuts a long text with an ellipsis and leaves a short one alone', () => {
    expect(preview(null, 5)).toBeNull();
    expect(preview('abc', 5)).toBe('abc');
    expect(preview('abcde', 5)).toBe('abcde');
    expect(preview('abcdef ghi', 6)).toBe('abcdef…');
    expect(preview('abc   def', 6)).toBe('abc…');
  });

  it('reads the days of the URL, only the real ones', () => {
    expect(validDay('2026-12-09')).toBe('2026-12-09');
    expect(validDay('2026-02-30')).toBe('');
    expect(validDay('09/12/2026')).toBe('');
    expect(validDay(undefined)).toBe('');
    expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  describe('effectiveDays', () => {
    const now = new Date(2026, 11, 9, 15, 30);

    it('opens on today when the URL has no valid day', () => {
      expect(effectiveDays(undefined, undefined, now)).toEqual({
        from: '2026-12-09',
        to: '2026-12-09',
      });
      expect(effectiveDays('nope', '2026-13-01', now)).toEqual({
        from: '2026-12-09',
        to: '2026-12-09',
      });
    });

    it('uses today as the default when no time is given', () => {
      expect(effectiveDays(undefined, undefined).from).toBe(dayOf(new Date()));
    });

    it('keeps the days of the URL, one end open when only one is set', () => {
      expect(effectiveDays('2026-12-01', '2026-12-05', now)).toEqual({
        from: '2026-12-01',
        to: '2026-12-05',
      });
      expect(effectiveDays('2026-12-01', undefined, now)).toEqual({ from: '2026-12-01', to: '' });
      expect(effectiveDays('x', '2026-12-05', now)).toEqual({ from: '', to: '2026-12-05' });
    });
  });

  describe('dayInstants', () => {
    it('sends the start of the first day and the last millisecond of the last one', () => {
      const instants = dayInstants({ from: '2026-12-09', to: '2026-12-09' });
      expect(instants.from).toBe(new Date(2026, 11, 9).toISOString());
      expect(instants.to).toBe(new Date(new Date(2026, 11, 10).getTime() - 1).toISOString());
    });

    it('leaves an end open when its day is not set', () => {
      expect(dayInstants({ from: '', to: '2026-12-09' })).toEqual({
        to: new Date(new Date(2026, 11, 10).getTime() - 1).toISOString(),
      });
      expect(dayInstants({ from: '2026-12-09', to: '' })).toEqual({
        from: new Date(2026, 11, 9).toISOString(),
      });
      expect(dayInstants({ from: '', to: '' })).toEqual({});
    });

    it('follows the length of a day that changes with daylight saving time', () => {
      // 2026-03-29 has 23 hours in Italy: the last millisecond is still before the next midnight.
      const { from, to } = dayInstants({ from: '2026-03-29', to: '2026-03-29' });
      expect(Date.parse(to!)).toBe(new Date(2026, 2, 30).getTime() - 1);
      expect(Date.parse(from!)).toBe(new Date(2026, 2, 29).getTime());
    });
  });
});
