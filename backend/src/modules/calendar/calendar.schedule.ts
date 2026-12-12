import type { ShiftSlot, ShiftTime } from '../users/shift-time.ts';
import { DAY_MINUTES, daysBetween, dayKey, wallOf, weekdayOf } from './calendar.time.ts';
import type { Interval, WallDay } from './calendar.time.ts';
import { normalizeIntervals } from './calendar.availability.ts';

/**
 * The hours of a day, as intervals of wall minutes: the opening hours of a place and the shifts of an operator. Pure functions over what the database holds (read tolerantly: a missing or irregular part is "nothing").
 *
 * The rule of a time slot: `end` of `00:00` (or `24:00`) is the end of the day, and a slot whose end is not after its start is read as running to the end of the day (a legacy place may hold such a slot; the choice is the safe one:
 * the place is open from the start to midnight).
 */

const SLOT_TIME = /^(\d{1,2}):(\d{2})$/;

/** An object, whatever its prototype, or `null`. */
function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Minutes of an `H:mm` text, or `null` when it is not a time (`24:00` is 1440). */
function timeOf(text: unknown): number | null {
  const match = typeof text === 'string' ? SLOT_TIME.exec(text.trim()) : null;
  if (match === null) {
    return null;
  }
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return Number(match[2]) < 60 && minutes <= DAY_MINUTES ? minutes : null;
}

/**
 * The interval of a stored time slot.
 *
 * @param start The start text.
 * @param end The end text.
 * @returns The interval, or `null` for a placeholder (`''` and `''`) or a text that is not a time.
 */
export function slotInterval(start: unknown, end: unknown): Interval | null {
  const from = timeOf(start);
  const to = timeOf(end);
  if (from === null || to === null || from >= DAY_MINUTES) {
    return null;
  }
  return { start: from, end: to === 0 || to <= from ? DAY_MINUTES : to };
}

/** The intervals of a list of stored slots (a value that is not a list is no slot). */
function intervalsOf(values: unknown): Interval[] {
  return (Array.isArray(values) ? (values as unknown[]) : []).flatMap((slot) => {
    const own = recordOf(slot);
    const interval = own === null ? null : slotInterval(own['start'], own['end']);
    return interval === null ? [] : [interval];
  });
}

/**
 * The opening hours of a place in a day: a special day (`openingTime.daySpecial['YYYY-MM-DD']`) wins over the week; a special day that is closed, or has no slot, is closed all day; otherwise the slots of the weekday if it is active.
 *
 * @param openingTime The stored `openingTime` of the place (`weekGeneric` by weekday `0` Sunday to `6`, and `daySpecial`).
 * @param day The local day.
 * @returns The opening intervals (disjoint, ascending); empty when the place is closed.
 */
export function openingOf(openingTime: unknown, day: WallDay): Interval[] {
  const time = recordOf(openingTime);
  const specials = recordOf(time?.['daySpecial']);
  const special = recordOf(specials?.[dayKey(day)]);
  if (special !== null) {
    return special['closed'] === true ? [] : normalizeIntervals(intervalsOf(special['values']));
  }
  const week = time?.['weekGeneric'];
  const own = recordOf(Array.isArray(week) ? Object.fromEntries((week as unknown[]).map((entry, index) => [String(index), entry])) : week);
  const entry = recordOf(own?.[String(weekdayOf(day))]);
  return entry !== null && entry['active'] === true ? normalizeIntervals(intervalsOf(entry['values'])) : [];
}

/** The intervals of a list of shift slots (`HH:mm`). */
function shiftIntervals(slots: readonly ShiftSlot[]): Interval[] {
  return normalizeIntervals(slots.flatMap((slot) => {
    const interval = slotInterval(slot.start, slot.end);
    return interval === null ? [] : [interval];
  }));
}

/**
 * When an operator works in a day, by the rule of the shifts (`modules/users/shift-time.ts`): a **special day** wins (a day off, or one with no slot, is a day off); then the **week block with dates** that holds the day (it decides the day entirely:
 * an inactive weekday is a day off); then the **default block** (without dates); with none of them the operator does not work that day. The dates of a block are compared as days of the place's time zone.
 *
 * @param shift The shifts of the operator.
 * @param timeZone The IANA time zone of the place.
 * @param day The local day.
 * @returns `null` when the operator's shifts are not enabled (the opening hours then apply as they are); otherwise the working intervals, empty on a day off.
 */
export function shiftWindows(shift: ShiftTime, timeZone: string, day: WallDay): Interval[] | null {
  if (!shift.enabled) {
    return null;
  }
  const special = shift.specialDays.find((candidate) => candidate.date === dayKey(day));
  if (special !== undefined) {
    return special.dayOff ? [] : shiftIntervals(special.slots);
  }
  const wallDay = (date: Date): WallDay => wallOf(timeZone, date.getTime()).day;
  const dated = shift.weeks.find((week) => (week.from !== null || week.to !== null) && (week.from === null || daysBetween(wallDay(week.from), day) >= 0) && (week.to === null || daysBetween(day, wallDay(week.to)) >= 0));
  const block = dated ?? shift.weeks.find((week) => week.from === null && week.to === null);
  if (block === undefined) {
    return [];
  }
  const own = block.days[String(weekdayOf(day)) as keyof typeof block.days];
  return own.active ? shiftIntervals(own.slots) : [];
}
