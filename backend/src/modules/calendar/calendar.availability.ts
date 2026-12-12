import { DAY_MINUTES } from './calendar.time.ts';
import type { Interval } from './calendar.time.ts';

/**
 * The availability algorithm of the calendar: a **pure** function (no clock, no database, no time zone) that works in wall minutes from the start of the place's day (0 to 1440). Everything it needs is in {@link AvailabilityInput}; what
 * turns a stored document into that input (configuration, opening hours, shifts, time zone, existing bookings) is in the other files of the module.
 *
 * What it decides, in order:
 * 1. **Step.** Without a valid step there are no slots (`stepMissing`). The duration of each service is rounded **up** to a multiple of the step.
 * 2. **Windows.** A service can only be placed inside one of its windows: the opening hours of the day, intersected (by intervals) with the shift of the chosen operator.
 * 3. **Candidate starts.** The multiples of the step counted from the start of each opening interval. A start that falls in the hour the clock skips (summer time) is never offered.
 * 4. **Sequence.** The services of one booking follow each other without gaps, in the order requested; each must fit one window of its own.
 * 5. **Occupancy** by the bookings that exist (those that are `stackable`, and the one being moved, do not count). With the type `single` each service of an existing booking takes a lane in its own interval; with `multiple` the whole booking takes one lane,
 *    one operator and one place of each of its services from its start to its end. A slot is free when the lanes in use are fewer than `maxContemporary` (none means unlimited), the concurrent uses of each service are fewer than its `max` (none means unlimited)
 *    and the chosen operator is busy nowhere (the bookings of every place of the group are passed for the operators).
 * 6. **Daily cap.** `maxDaily` limits the bookings (not stackable, with services) that start in the day; once reached there are no slots (`maxDailyReached`).
 * 7. A request that is `stackable` ignores the occupancy and the daily cap but keeps the opening hours and the shifts.
 * 8. Starts before `notBefore` (the present, for today) are dropped.
 */

/** A service of an existing booking, with its operator, in wall minutes from the start of the day being computed (they may be negative or beyond 1440). */
export interface BookedService {
  readonly productId: string;
  readonly staffId: string | null;
  readonly start: number;
  readonly end: number;
}

/** An existing booking, in wall minutes from the start of the day being computed. */
export interface BookedAppointment {
  /** Whether it is a booking of the place being computed (the bookings of other places only matter for the operators). */
  readonly samePlace: boolean;
  /** A stackable booking never takes a lane, a service or an operator. */
  readonly stackable: boolean;
  readonly start: number;
  readonly end: number;
  readonly services: readonly BookedService[];
}

/** A service being asked for, with the windows it can be placed in. */
export interface RequestedService {
  readonly productId: string;
  readonly staffId: string | null;
  /** The duration, in minutes, before it is rounded up to the step; at least 1. */
  readonly durationMinutes: number;
  /** The most uses of the service at the same time in a place (`null` or 0: unlimited). */
  readonly max: number | null;
  /** Where the service can be placed: opening hours intersected with the shift of the operator. */
  readonly windows: readonly Interval[];
}

/** Everything the algorithm needs. */
export interface AvailabilityInput {
  /** The step of the slots in minutes, `null` when the place has none (or a value that is not allowed). */
  readonly stepMinutes: number | null;
  /** How the bookings occupy the place. */
  readonly type: 'single' | 'multiple';
  /** The most bookings in the same minute, `null` or 0 for unlimited. */
  readonly maxContemporary: number | null;
  /** The most bookings that start in the day, `null` or 0 for unlimited. */
  readonly maxDaily: number | null;
  /** The opening intervals of the day (the candidate starts come from here). */
  readonly opening: readonly Interval[];
  /** The services of the booking, in order. */
  readonly services: readonly RequestedService[];
  /** The bookings that overlap the day (without the one being moved). */
  readonly booked: readonly BookedAppointment[];
  /** Starts that are judged although they are not on the grid of the step (the time of a booking that stays where it is). */
  readonly extraStarts: readonly number[];
  /** Whether the booking asked for is stackable. */
  readonly stackable: boolean;
  /** The wall minutes the clock skips on this day, if any. */
  readonly skipped: Interval | null;
  /** The first minute a booking may start at (the present, for today), `null` for no limit. */
  readonly notBefore: number | null;
}

/** Why there are no slots. */
export type NoSlotsReason = 'stepMissing' | 'closed' | 'staffOff' | 'maxDailyReached' | 'past' | 'full';

/** The answer of {@link computeAvailability}. */
export interface Availability {
  /** The start minutes that can be booked, ascending. */
  readonly slots: readonly number[];
  /** The step used, `null` when there is none. */
  readonly stepMinutes: number | null;
  /** The minutes the whole booking takes (each service rounded up to the step). */
  readonly totalMinutes: number;
  /** Why `slots` is empty (absent when it is not). */
  readonly reason?: NoSlotsReason;
}

/** The steps a place may have, in minutes. */
export const ALLOWED_STEPS: readonly number[] = Object.freeze([5, 10, 15, 30, 60, 90, 120]);

/**
 * Sorts, clips to the day and merges intervals; empty or reversed ones are dropped.
 *
 * @param intervals Any intervals of wall minutes.
 * @returns Disjoint intervals in ascending order, all inside 0 to 1440.
 */
export function normalizeIntervals(intervals: readonly Interval[]): Interval[] {
  const clipped = intervals.map((interval) => ({ start: Math.max(0, interval.start), end: Math.min(DAY_MINUTES, interval.end) })).filter((interval) => interval.end > interval.start);
  clipped.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Interval[] = [];
  for (const interval of clipped) {
    const last = merged[merged.length - 1];
    if (last !== undefined && interval.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, interval.end) };
    } else {
      merged.push(interval);
    }
  }
  return merged;
}

/**
 * The intersection of two sets of intervals, by intervals.
 *
 * @param left Any intervals.
 * @param right Any intervals.
 * @returns Disjoint intervals in ascending order.
 */
export function intersectIntervals(left: readonly Interval[], right: readonly Interval[]): Interval[] {
  const a = normalizeIntervals(left);
  const b = normalizeIntervals(right);
  const result: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i]!.start, b[j]!.start);
    const end = Math.min(a[i]!.end, b[j]!.end);
    if (end > start) {
      result.push({ start, end });
    }
    if (a[i]!.end < b[j]!.end) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return result;
}

/** Rounds a duration up to the next multiple of the step. */
export function roundUp(minutes: number, step: number): number {
  return Math.ceil(minutes / step) * step;
}

/** Adds one to every minute of `[start, end)` inside the day. */
function paint(counts: Uint16Array, start: number, end: number): void {
  for (let minute = Math.max(0, start); minute < Math.min(DAY_MINUTES, end); minute += 1) {
    counts[minute] = counts[minute]! + 1;
  }
}

/** The highest count in `[start, end)`. */
function peak(counts: Uint16Array, start: number, end: number): number {
  let highest = 0;
  for (let minute = start; minute < end; minute += 1) {
    highest = Math.max(highest, counts[minute]!);
  }
  return highest;
}

/** Whether `[start, end)` lies inside one of the windows. */
function inside(windows: readonly Interval[], start: number, end: number): boolean {
  return windows.some((window) => start >= window.start && end <= window.end);
}

/**
 * Computes the start minutes of a booking that can be taken in a day.
 *
 * @param input The configuration, the hours, the shifts and the bookings of the day.
 * @returns The slots (ascending), the step, the length of the booking and, when there are none, why.
 */
export function computeAvailability(input: AvailabilityInput): Availability {
  const step = input.stepMinutes;
  const raw = input.services.reduce((sum, service) => sum + service.durationMinutes, 0);
  if (step === null || !ALLOWED_STEPS.includes(step)) {
    return { slots: [], stepMinutes: null, totalMinutes: raw, reason: 'stepMissing' };
  }
  const durations = input.services.map((service) => roundUp(service.durationMinutes, step));
  const total = durations.reduce((sum, duration) => sum + duration, 0);
  const none = (reason: NoSlotsReason): Availability => ({ slots: [], stepMinutes: step, totalMinutes: total, reason });
  const opening = normalizeIntervals(input.opening);
  if (opening.length === 0) {
    return none('closed');
  }
  const windows = input.services.map((service) => normalizeIntervals(service.windows));
  if (windows.some((own) => own.length === 0)) {
    return none('staffOff');
  }
  const counted = input.stackable ? [] : input.booked.filter((booking) => !booking.stackable);
  if (!input.stackable && input.maxDaily !== null && input.maxDaily > 0) {
    const today = input.booked.filter((booking) => booking.samePlace && !booking.stackable && booking.services.length > 0 && booking.start >= 0 && booking.start < DAY_MINUTES).length;
    if (today >= input.maxDaily) {
      return none('maxDailyReached');
    }
  }
  const multiple = input.type === 'multiple';
  const lanes = new Uint16Array(DAY_MINUTES);
  const uses = new Map<string, Uint16Array>(input.services.map((service) => [service.productId, new Uint16Array(DAY_MINUTES)]));
  const busy = new Map<string, Uint16Array>(input.services.flatMap((service) => (service.staffId === null ? [] : [[service.staffId, new Uint16Array(DAY_MINUTES)] as const])));
  for (const booking of counted) {
    if (booking.samePlace) {
      if (multiple) {
        paint(lanes, booking.start, booking.end);
      } else {
        for (const service of booking.services) {
          paint(lanes, service.start, service.end);
        }
      }
    }
    for (const service of booking.services) {
      const from = multiple ? booking.start : service.start;
      const to = multiple ? booking.end : service.end;
      const product = booking.samePlace ? uses.get(service.productId) : undefined;
      if (product !== undefined) {
        paint(product, from, to);
      }
      const operator = service.staffId === null ? undefined : busy.get(service.staffId);
      if (operator !== undefined) {
        paint(operator, from, to);
      }
    }
  }
  const limit = input.maxContemporary !== null && input.maxContemporary > 0 ? input.maxContemporary : Infinity;

  /** Whether a booking that starts at `start` fits everywhere. */
  const fits = (start: number): boolean => {
    if (input.skipped !== null && start >= input.skipped.start && start < input.skipped.end) {
      return false;
    }
    let offset = start;
    for (const [index] of input.services.entries()) {
      const end = offset + durations[index]!;
      if (!inside(windows[index]!, offset, end) || (input.skipped !== null && offset >= input.skipped.start && offset < input.skipped.end)) {
        return false;
      }
      offset = end;
    }
    if (input.stackable) {
      return true;
    }
    if (multiple && peak(lanes, start, offset) >= limit) {
      return false;
    }
    offset = start;
    for (const [index, service] of input.services.entries()) {
      const end = offset + durations[index]!;
      const from = multiple ? start : offset;
      const to = multiple ? start + total : end;
      if (!multiple && peak(lanes, from, to) >= limit) {
        return false;
      }
      const cap = service.max !== null && service.max > 0 ? service.max : Infinity;
      if (peak(uses.get(service.productId)!, from, to) >= cap) {
        return false;
      }
      if (service.staffId !== null && peak(busy.get(service.staffId)!, from, to) > 0) {
        return false;
      }
      offset = end;
    }
    return true;
  };

  const starts = new Set<number>();
  for (const interval of opening) {
    for (let start = interval.start; start < interval.end; start += step) {
      starts.add(start);
    }
  }
  for (const start of input.extraStarts) {
    starts.add(start);
  }
  const free = [...starts].sort((a, b) => a - b).filter(fits);
  const slots = free.filter((start) => input.notBefore === null || start >= input.notBefore);
  if (slots.length > 0) {
    return { slots, stepMinutes: step, totalMinutes: total };
  }
  return none(free.length > 0 ? 'past' : 'full');
}
