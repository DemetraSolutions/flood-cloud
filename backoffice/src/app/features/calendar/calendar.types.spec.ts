import { CALENDAR_VIEWS, DEFAULT_VIEW, parseDay, parseView, viewStorageKey } from './calendar.types';

describe('calendar types helpers', () => {
  it('parses a known view and rejects the rest', () => {
    for (const view of CALENDAR_VIEWS) {
      expect(parseView(view)).toBe(view);
    }
    expect(parseView('decade')).toBeNull();
    expect(parseView(null)).toBeNull();
    expect(parseView(undefined)).toBeNull();
    expect(parseView(3)).toBeNull();
    expect(CALENDAR_VIEWS).toContain(DEFAULT_VIEW);
  });

  it('parses a real day and rejects the rest', () => {
    expect(parseDay('2027-03-15')).toBe('2027-03-15');
    expect(parseDay('2027-02-30')).toBeNull();
    expect(parseDay('tomorrow')).toBeNull();
    expect(parseDay(null)).toBeNull();
  });

  it('keys the stored view by user', () => {
    expect(viewStorageKey('u1')).toBe('fc.calendarView.u1');
    expect(viewStorageKey(undefined)).toBe('fc.calendarView.anonymous');
  });
});
