import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeAvailability, intersectIntervals, normalizeIntervals, roundUp } from '../../src/modules/calendar/calendar.availability.ts';
import type { AvailabilityInput, BookedAppointment, RequestedService } from '../../src/modules/calendar/calendar.availability.ts';

const H = (hours: number, minutes = 0): number => hours * 60 + minutes;
const OPEN = [{ start: H(9), end: H(18) }];

function service(overrides: Partial<RequestedService> = {}): RequestedService {
  return { productId: 'cut', staffId: null, durationMinutes: 30, max: null, windows: OPEN, ...overrides };
}

function input(overrides: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return { stepMinutes: 30, type: 'single', maxContemporary: null, maxDaily: null, opening: OPEN, services: [service()], booked: [], extraStarts: [], stackable: false, skipped: null, notBefore: null, ...overrides };
}

function booking(start: number, end: number, overrides: Partial<BookedAppointment> = {}, productId = 'cut', staffId: string | null = null): BookedAppointment {
  return { samePlace: true, stackable: false, start, end, services: [{ productId, staffId, start, end }], ...overrides };
}

const slotsOf = (value: AvailabilityInput): number[] => [...computeAvailability(value).slots];
const times = (...pairs: Array<[number, number?]>): number[] => pairs.map(([hours, minutes]) => H(hours, minutes ?? 0));

describe('calendar availability: intervals', () => {
  it('normalizes: clips, drops the empty, sorts and merges', () => {
    assert.deepEqual(normalizeIntervals([{ start: 600, end: 700 }, { start: -30, end: 60 }, { start: 650, end: 800 }, { start: 5, end: 5 }, { start: 900, end: 1500 }, { start: 100, end: 50 }]), [
      { start: 0, end: 60 },
      { start: 600, end: 800 },
      { start: 900, end: 1440 },
    ]);
    assert.deepEqual(normalizeIntervals([{ start: 0, end: 60 }, { start: 60, end: 120 }]), [{ start: 0, end: 120 }]);
    assert.deepEqual(normalizeIntervals([{ start: 100, end: 300 }, { start: 100, end: 200 }]), [{ start: 100, end: 300 }]);
  });

  it('intersects by intervals', () => {
    assert.deepEqual(intersectIntervals([{ start: 540, end: 780 }, { start: 840, end: 1080 }], [{ start: 540, end: 1080 }]), [{ start: 540, end: 780 }, { start: 840, end: 1080 }]);
    assert.deepEqual(intersectIntervals([{ start: 540, end: 780 }, { start: 840, end: 1080 }], [{ start: 700, end: 900 }]), [{ start: 700, end: 780 }, { start: 840, end: 900 }]);
    assert.deepEqual(intersectIntervals([{ start: 0, end: 60 }], [{ start: 60, end: 120 }]), []);
    assert.deepEqual(intersectIntervals([], [{ start: 60, end: 120 }]), []);
    assert.deepEqual(intersectIntervals([{ start: 0, end: 600 }, { start: 700, end: 800 }], [{ start: 100, end: 200 }, { start: 750, end: 760 }]), [{ start: 100, end: 200 }, { start: 750, end: 760 }]);
  });

  it('rounds a duration up to the step', () => {
    assert.equal(roundUp(40, 30), 60);
    assert.equal(roundUp(60, 30), 60);
    assert.equal(roundUp(1, 15), 15);
  });
});

describe('calendar availability: configuration and hours', () => {
  it('has no slots, and says why, without a step', () => {
    const result = computeAvailability(input({ stepMinutes: null, services: [service({ durationMinutes: 20 }), service({ durationMinutes: 25 })] }));
    assert.deepEqual(result, { slots: [], stepMinutes: null, totalMinutes: 45, reason: 'stepMissing' });
    assert.equal(computeAvailability(input({ stepMinutes: 7 })).reason, 'stepMissing');
  });

  it('offers the multiples of the step from the opening, where the service fits', () => {
    assert.deepEqual(slotsOf(input()), times([9], [9, 30], [10], [10, 30], [11], [11, 30], [12], [12, 30], [13], [13, 30], [14], [14, 30], [15], [15, 30], [16], [16, 30], [17], [17, 30]));
    assert.deepEqual(slotsOf(input({ services: [service({ durationMinutes: 60 })] })).slice(-2), times([16, 30], [17]));
  });

  it('rounds a duration that is not a multiple of the step up', () => {
    const result = computeAvailability(input({ services: [service({ durationMinutes: 40 })] }));
    assert.equal(result.totalMinutes, 60);
    assert.equal(result.slots.at(-1), H(17));
  });

  it('handles steps of 90 and 120 minutes', () => {
    assert.deepEqual(slotsOf(input({ stepMinutes: 90, services: [service({ durationMinutes: 90 })] })), times([9], [10, 30], [12], [13, 30], [15], [16, 30]));
    assert.deepEqual(slotsOf(input({ stepMinutes: 120, services: [service({ durationMinutes: 100 })] })), times([9], [11], [13], [15]));
  });

  it('starts from each opening interval and does not cross the lunch break', () => {
    const opening = [{ start: H(9), end: H(13) }, { start: H(14, 15), end: H(18) }];
    const result = slotsOf(input({ stepMinutes: 30, opening, services: [service({ durationMinutes: 60, windows: opening })] }));
    assert.deepEqual(result, times([9], [9, 30], [10], [10, 30], [11], [11, 30], [12], [14, 15], [14, 45], [15, 15], [15, 45], [16, 15], [16, 45]));
    assert.equal(result.includes(H(12, 30)), false);
  });

  it('says closed when there are no opening hours', () => {
    assert.equal(computeAvailability(input({ opening: [] })).reason, 'closed');
  });

  it('intersects the shift with the opening: a single 9-18 shift on a day with a lunch break', () => {
    const opening = [{ start: H(9), end: H(13) }, { start: H(15), end: H(19) }];
    const shift = [{ start: H(9), end: H(18) }];
    const windows = intersectIntervals(opening, shift);
    assert.deepEqual(windows, [{ start: H(9), end: H(13) }, { start: H(15), end: H(18) }]);
    const result = slotsOf(input({ opening, services: [service({ staffId: 'ann', windows })] }));
    assert.equal(result.includes(H(13)), false);
    assert.equal(result.includes(H(14, 30)), false);
    assert.equal(result.includes(H(15)), true);
    assert.equal(result.includes(H(18)), false);
    assert.equal(result.at(-1), H(17, 30));
  });

  it('says staffOff when an operator has no window (day off)', () => {
    assert.equal(computeAvailability(input({ services: [service({ staffId: 'ann', windows: [] })] })).reason, 'staffOff');
  });

  it('keeps only the services inside their own windows when the operators differ', () => {
    const result = slotsOf(input({ services: [service({ productId: 'a', staffId: 'ann', windows: [{ start: H(9), end: H(12) }] }), service({ productId: 'b', staffId: 'bob', windows: [{ start: H(10), end: H(18) }] })] }));
    assert.deepEqual(result, times([9, 30], [10], [10, 30], [11], [11, 30]));
  });

  it('works in the day that goes up to midnight', () => {
    const night = [{ start: H(20), end: 1440 }];
    assert.deepEqual(slotsOf(input({ opening: night, services: [service({ windows: night, durationMinutes: 60 })] })), times([20], [20, 30], [21], [21, 30], [22], [22, 30], [23]));
  });
});

describe('calendar availability: occupancy', () => {
  it('without limits, bookings do not block anything', () => {
    const base = slotsOf(input());
    assert.deepEqual(slotsOf(input({ booked: [booking(H(10), H(11)), booking(H(10), H(11))] })), base);
  });

  it('with maxContemporary, a full lane blocks the overlapping slots only', () => {
    const result = slotsOf(input({ maxContemporary: 1, booked: [booking(H(10), H(11))] }));
    assert.equal(result.includes(H(10)), false);
  });

  it('a slot that ends where the other begins is free (true overlap, not touching)', () => {
    const result = slotsOf(input({ maxContemporary: 1, booked: [booking(H(10), H(11))] }));
    assert.equal(result.includes(H(9, 30)), true);
    assert.equal(result.includes(H(10)), false);
    assert.equal(result.includes(H(10, 30)), false);
    assert.equal(result.includes(H(11)), true);
  });

  it('two lanes allow one booking in the same minute and refuse the second', () => {
    const one = slotsOf(input({ maxContemporary: 2, booked: [booking(H(10), H(11))] }));
    assert.equal(one.includes(H(10)), true);
    const two = slotsOf(input({ maxContemporary: 2, booked: [booking(H(10), H(11)), booking(H(10, 30), H(11, 30))] }));
    assert.equal(two.includes(H(10)), true);
    assert.equal(two.includes(H(10, 30)), false);
  });

  it('single: each service of an existing booking takes a lane in its own interval', () => {
    const existing: BookedAppointment = { samePlace: true, stackable: false, start: H(10), end: H(11, 30), services: [{ productId: 'cut', staffId: null, start: H(10), end: H(10, 30) }, { productId: 'dye', staffId: null, start: H(11), end: H(11, 30) }] };
    const result = slotsOf(input({ maxContemporary: 1, booked: [existing] }));
    assert.equal(result.includes(H(10, 30)), true, 'the gap between the two services is free');
    assert.equal(result.includes(H(10)), false);
    assert.equal(result.includes(H(11)), false);
  });

  it('multiple: the whole booking takes one lane from its start to its end', () => {
    const existing: BookedAppointment = { samePlace: true, stackable: false, start: H(10), end: H(11, 30), services: [{ productId: 'cut', staffId: null, start: H(10), end: H(10, 30) }, { productId: 'dye', staffId: null, start: H(11), end: H(11, 30) }] };
    const result = slotsOf(input({ type: 'multiple', maxContemporary: 1, booked: [existing] }));
    assert.equal(result.includes(H(10, 30)), false);
    assert.equal(result.includes(H(11)), false);
    assert.equal(result.includes(H(11, 30)), true);
    assert.equal(result.includes(H(9, 30)), true);
  });

  it('multiple: the new booking is one block too, so its whole length must be free', () => {
    const result = slotsOf(input({ type: 'multiple', maxContemporary: 1, services: [service({ durationMinutes: 30 }), service({ productId: 'dye', durationMinutes: 30 })], booked: [booking(H(10), H(10, 30))] }));
    assert.equal(result.includes(H(9)), true, 'the block 9-10 ends where the other starts');
    assert.equal(result.includes(H(9, 30)), false, 'the block 9:30-10:30 overlaps');
    assert.equal(result.includes(H(10, 30)), true);
  });

  it('single: a request of two services needs a lane at each of its intervals', () => {
    const result = slotsOf(input({ maxContemporary: 1, services: [service({ durationMinutes: 30 }), service({ productId: 'dye', durationMinutes: 30 })], booked: [booking(H(10), H(10, 30))] }));
    assert.equal(result.includes(H(9)), true);
    assert.equal(result.includes(H(9, 30)), false);
    assert.equal(result.includes(H(10)), false);
    assert.equal(result.includes(H(10, 30)), true);
  });

  it('the bookings of other places take no lane and no use of a service', () => {
    const result = slotsOf(input({ maxContemporary: 1, services: [service({ max: 1 })], booked: [booking(H(10), H(11), { samePlace: false })] }));
    assert.equal(result.includes(H(10)), true);
  });

  it('a service with max 1 cannot be used twice in the same minute', () => {
    const base = input({ services: [service({ max: 1 })], booked: [booking(H(10), H(11))] });
    const result = slotsOf(base);
    assert.equal(result.includes(H(10)), false);
    assert.equal(result.includes(H(11)), true);
    // Another service in the same minutes is not affected.
    assert.equal(slotsOf({ ...base, services: [service({ productId: 'dye', max: 1 })] }).includes(H(10)), true);
    // With max 2, one use leaves room.
    assert.equal(slotsOf({ ...base, services: [service({ max: 2 })] }).includes(H(10)), true);
    // max 0 means unlimited.
    assert.equal(slotsOf({ ...base, services: [service({ max: 0 })] }).includes(H(10)), true);
  });

  it('multiple: a service of an existing booking is in use for the whole booking', () => {
    const existing: BookedAppointment = { samePlace: true, stackable: false, start: H(10), end: H(12), services: [{ productId: 'dye', staffId: null, start: H(10), end: H(10, 30) }, { productId: 'cut', staffId: null, start: H(11, 30), end: H(12) }] };
    const result = slotsOf(input({ type: 'multiple', services: [service({ max: 1 })], booked: [existing] }));
    assert.equal(result.includes(H(10, 30)), false);
    assert.equal(result.includes(H(11, 30)), false);
    assert.equal(result.includes(H(12)), true);
  });

  it('an operator busy in any place is not offered, a free one is', () => {
    const elsewhere = booking(H(10), H(11), { samePlace: false }, 'cut', 'ann');
    const result = slotsOf(input({ services: [service({ staffId: 'ann' })], booked: [elsewhere] }));
    assert.equal(result.includes(H(10)), false);
    assert.equal(result.includes(H(10, 30)), false);
    assert.equal(result.includes(H(11)), true);
    assert.equal(slotsOf(input({ services: [service({ staffId: 'bob' })], booked: [elsewhere] })).includes(H(10)), true);
    assert.equal(slotsOf(input({ services: [service({ staffId: null })], booked: [elsewhere] })).includes(H(10)), true);
  });

  it('multiple: an operator of one service of an existing booking is busy for the whole booking', () => {
    const existing: BookedAppointment = { samePlace: true, stackable: false, start: H(10), end: H(11, 30), services: [{ productId: 'cut', staffId: 'ann', start: H(10), end: H(10, 30) }, { productId: 'dye', staffId: 'bob', start: H(11), end: H(11, 30) }] };
    const result = slotsOf(input({ type: 'multiple', services: [service({ staffId: 'ann' })], booked: [existing] }));
    assert.equal(result.includes(H(11)), false);
    assert.equal(result.includes(H(11, 30)), true);
  });

  it('a booking that started the day before and ends after midnight counts', () => {
    const night = [{ start: 0, end: H(3) }];
    const existing = booking(-60, H(1), {}, 'cut');
    const result = slotsOf(input({ opening: night, maxContemporary: 1, services: [service({ windows: night })], booked: [existing] }));
    assert.equal(result.includes(0), false);
    assert.equal(result.includes(H(1)), true);
    // One that ends after the day paints only until midnight.
    const late = [{ start: H(22), end: 1440 }];
    const spanning = booking(H(23), 1440 + 60);
    assert.equal(slotsOf(input({ opening: late, maxContemporary: 1, services: [service({ windows: late })], booked: [spanning] })).includes(H(23)), false);
  });

  it('stackable bookings do not count, and a stackable request ignores the occupancy but keeps the hours', () => {
    const full = input({ maxContemporary: 1, booked: [booking(H(10), H(11), { stackable: true })] });
    assert.equal(slotsOf(full).includes(H(10)), true);
    const taken = input({ maxContemporary: 1, services: [service({ staffId: 'ann', max: 1 })], booked: [booking(H(10), H(11), {}, 'cut', 'ann')], stackable: true });
    assert.equal(slotsOf(taken).includes(H(10)), true);
    assert.equal(slotsOf({ ...taken, services: [service({ windows: [{ start: H(12), end: H(13) }] })] }).includes(H(10)), false);
  });
});

describe('calendar availability: daily cap, past and the skipped hour', () => {
  it('maxDaily stops the day when the bookings that start in it reach the cap', () => {
    const booked = [booking(H(9), H(10)), booking(H(11), H(12)), booking(H(10), H(10, 30), { stackable: true }), booking(H(13), H(14), { samePlace: false }), { samePlace: true, stackable: false, start: H(15), end: H(16), services: [] }];
    assert.equal(computeAvailability(input({ maxDaily: 2, booked })).reason, 'maxDailyReached');
    assert.equal(computeAvailability(input({ maxDaily: 3, booked })).slots.length > 0, true);
    assert.equal(computeAvailability(input({ maxDaily: 0, booked })).slots.length > 0, true);
    assert.equal(computeAvailability(input({ maxDaily: null, booked })).slots.length > 0, true);
    assert.equal(computeAvailability(input({ maxDaily: 2, booked, stackable: true })).slots.length > 0, true);
    // A booking that started the day before does not count for this day.
    assert.equal(computeAvailability(input({ maxDaily: 1, booked: [booking(-120, H(1))] })).slots.length > 0, true);
  });

  it('drops the starts before now, and says past when nothing else is left', () => {
    const result = slotsOf(input({ notBefore: H(16) }));
    assert.deepEqual(result, times([16], [16, 30], [17], [17, 30]));
    assert.equal(computeAvailability(input({ notBefore: 1440 })).reason, 'past');
    assert.equal(computeAvailability(input({ maxContemporary: 1, booked: [booking(H(9), H(18))] })).reason, 'full');
  });

  it('never offers a start in the hour the clock skips, nor a service that starts in it', () => {
    const open = [{ start: 0, end: 1440 }];
    const skipped = { start: H(2), end: H(3) };
    const result = slotsOf(input({ opening: open, services: [service({ windows: open })], skipped, stepMinutes: 30 }));
    assert.equal(result.includes(H(1, 30)), true);
    assert.equal(result.includes(H(2)), false);
    assert.equal(result.includes(H(2, 30)), false);
    assert.equal(result.includes(H(3)), true);
    // The second service of a sequence would start at 02:00.
    const two = slotsOf(input({ opening: open, skipped, services: [service({ windows: open }), service({ productId: 'dye', windows: open })] }));
    assert.equal(two.includes(H(1, 30)), false);
    assert.equal(two.includes(H(1)), true);
    // A start at 01:30 of a 60 minute service ends at 02:30, not a start: allowed.
    assert.equal(slotsOf(input({ opening: open, skipped, services: [service({ windows: open, durationMinutes: 60 })] })).includes(H(1, 30)), true);
  });

  it('a day of 25 hours has the same wall slots (the repeated hour is read once)', () => {
    const open = [{ start: 0, end: 1440 }];
    assert.equal(slotsOf(input({ opening: open, services: [service({ windows: open })] })).length, 48);
  });
});
