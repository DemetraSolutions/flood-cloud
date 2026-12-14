import type { Document } from 'mongodb';
import { isRecord, valueAt } from '../groups/catalogs/kit.ts';
import { addDays, dayKey, formatMinutes, isValidTimeZone, parseDay, parseMinutes, wallOf, weekdayOf } from '../calendar/calendar.time.ts';
import type { WallDay } from '../calendar/calendar.time.ts';
import { DEFAULT_TIMEZONE } from '../../shared/legacy-write/defaults.ts';

/**
 * The rules of the reservations of a place, read from its settings (`doc/Tasks.md` §9-duovicies.8). They are the ONE reading: the description a reader gets (`GET /places/{placeId}/reservation-settings`) and the checks of a reservation (the creation, and the new date of a
 * change) use the same result, so a time the description offers is a time a reservation is accepted at.
 */

/** The most time blocks the rules keep (the settings of a place hold at most as many). */
export const RESERVATION_MAX_BLOCKS = 50;

/** The most closed dates the description lists. */
export const RESERVATION_MAX_CLOSED_DATES = 400;

/** How far ahead a reservation may be made: 365 days. */
export const RESERVATION_MAX_AHEAD_MS = 365 * 24 * 60 * 60_000;

/** The step between two start times when the settings have none that is usable: 15 minutes. */
export const DEFAULT_STEP_MINUTES = 15;

/** The duration of a reservation when the settings have none that is usable: 30 minutes. */
export const DEFAULT_DURATION_MINUTES = 30;

const MINUTE_MS = 60_000;
const DAY_MINUTES = 1440;
const DAY_MS = 86_400_000;
const WEEK = Object.freeze([0, 1, 2, 3, 4, 5, 6]);

/** A block of the times a reservation may start at: some weekdays (0 is Sunday), from a start to an end, both included. An end before the start crosses midnight. */
export interface ReservationBlock {
  /** The weekdays the block starts on, 0 (Sunday) to 6, ascending. */
  readonly weekDays: readonly number[];
  /** The first start time, in minutes from midnight. */
  readonly startMinutes: number;
  /** The last start time, in minutes from midnight: before the start it is a time of the next day. */
  readonly endMinutes: number;
}

/** What the settings of a place say of its reservations, normalized. */
export interface ReservationRules {
  readonly timezone: string;
  /** The place takes reservations: the group has the function `rooms` and the place switched them on. */
  readonly enabled: boolean;
  readonly suspendedToday: boolean;
  /** The time of the day up to which a reservation for the same day is taken, in minutes from midnight; `null` for no limit. */
  readonly untilMinutes: number | null;
  readonly stepMinutes: number;
  readonly defaultDurationMinutes: number;
  /** The valid blocks, at most {@link RESERVATION_MAX_BLOCKS}: the malformed ones are dropped. */
  readonly blocks: readonly ReservationBlock[];
  /** The stored opening hours, only to know which days are closed; `null` when the place has none (every day is open). */
  readonly openingTime: Document | null;
}

/** A duration of the settings in milliseconds as minutes: a whole number of minutes from one to 1440, else the default. */
function minutesOf(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= MINUTE_MS && raw <= DAY_MS && raw % MINUTE_MS === 0 ? raw / MINUTE_MS : fallback;
}

/**
 * The weekdays of a stored block: none or an empty list is every day; otherwise the valid days (whole numbers from 0 to 6) of the list, `null` when it has none (the block is malformed) or is not a list.
 */
function weekDaysOf(raw: unknown): readonly number[] | null {
  if (raw === undefined || raw === null) {
    return WEEK;
  }
  if (!Array.isArray(raw)) {
    return null;
  }
  if (raw.length === 0) {
    return WEEK;
  }
  const days = [...new Set((raw as unknown[]).filter((day): day is number => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b);
  return days.length === 0 ? null : days;
}

/** A block of the settings, `null` when it is malformed: not an object, a start or an end that is not `HH:mm`, or weekdays that name no day. */
function blockOf(raw: unknown): ReservationBlock | null {
  if (!isRecord(raw) || typeof raw['start'] !== 'string' || typeof raw['end'] !== 'string') {
    return null;
  }
  const startMinutes = parseMinutes(raw['start']);
  const endMinutes = parseMinutes(raw['end']);
  const weekDays = weekDaysOf(raw['weekDays']);
  return startMinutes === null || endMinutes === null || weekDays === null ? null : { weekDays, startMinutes, endMinutes };
}

/**
 * The rules of the reservations of a place, from its stored document (read with the projection of the reservations) and the functions of its group.
 *
 * - `enabled` is the function `rooms` and `roomsSettings.reservation.status === true`;
 * - the step and the duration are whole minutes of the settings (stored in milliseconds), 15 and 30 minutes when they are not usable;
 * - the blocks are the valid ones of `timeBlocks`; with none, no time is a slot.
 *
 * @param place The place read with `readReservationPlace`.
 * @param roomsFeature Whether the group has the function `rooms`.
 */
export function reservationRulesOf(place: Document, roomsFeature: boolean): ReservationRules {
  const blocks = valueAt(place, 'roomsSettings.reservation.timeBlocks');
  const until = valueAt(place, 'roomsSettings.reservation.untilHours');
  return {
    timezone: isValidTimeZone(place['timezone']) ? place['timezone'] : DEFAULT_TIMEZONE,
    enabled: roomsFeature && valueAt(place, 'roomsSettings.reservation.status') === true,
    suspendedToday: valueAt(place, 'roomsSettings.reservation.suspendedToday') === true,
    untilMinutes: typeof until === 'string' ? parseMinutes(until) : null,
    stepMinutes: minutesOf(valueAt(place, 'roomsSettings.reservation.step'), DEFAULT_STEP_MINUTES),
    defaultDurationMinutes: minutesOf(valueAt(place, 'roomsSettings.reservation.duration'), DEFAULT_DURATION_MINUTES),
    blocks: (Array.isArray(blocks) ? (blocks as unknown[]) : []).slice(0, RESERVATION_MAX_BLOCKS).flatMap((entry) => blockOf(entry) ?? []),
    openingTime: isRecord(place['openingTime']) ? place['openingTime'] : null,
  };
}

/** The entries of the weekdays of the stored hours, by weekday: the list of the legacy or a map by number. */
function weekEntriesOf(openingTime: Document | null): Readonly<Record<string, unknown>> {
  const week = openingTime?.['weekGeneric'];
  return Array.isArray(week) ? Object.fromEntries((week as unknown[]).map((entry, index) => [String(index), entry])) : isRecord(week) ? week : {};
}

/** Whether a weekday is closed by the stored hours: its entry says it is not active (a day with no entry is open). */
const weekdayClosed = (openingTime: Document | null, weekday: number): boolean => {
  const entry = weekEntriesOf(openingTime)[String(weekday)];
  return isRecord(entry) && entry['active'] === false;
};

/** Whether a day is closed: its special day says so, else (with no special day) its weekday is not active. A place with no hours is never closed. */
function dayClosed(rules: ReservationRules, day: WallDay): boolean {
  const specials = rules.openingTime?.['daySpecial'];
  const special = isRecord(specials) ? specials[dayKey(day)] : undefined;
  return isRecord(special) ? special['closed'] === true : weekdayClosed(rules.openingTime, weekdayOf(day));
}

/** What a date of a reservation is judged: `ok`, or why it is not accepted. */
export type DateVerdict = 'ok' | 'minimum' | 'maximum' | 'closed' | 'suspended';

/**
 * The days a start time belongs to: the local day a block starts on, for every block that has the instant as a slot. A block that crosses midnight owns its slots after midnight, so the day it starts on (the day before) decides the weekday and the closure.
 */
function blockDaysOf(rules: ReservationRules, wall: { readonly day: WallDay; readonly minutes: number }): WallDay[] {
  const found: WallDay[] = [];
  for (const block of rules.blocks) {
    const span = (block.endMinutes >= block.startMinutes ? block.endMinutes : block.endMinutes + DAY_MINUTES) - block.startMinutes;
    // The block of the same day, and the one of the day before (its slots after midnight).
    for (const shift of [0, -1]) {
      const offset = wall.minutes - shift * DAY_MINUTES - block.startMinutes;
      const startDay = addDays(wall.day, shift);
      if (offset >= 0 && offset <= span && offset % rules.stepMinutes === 0 && block.weekDays.includes(weekdayOf(startDay)) && !dayClosed(rules, startDay)) {
        found.push(startDay);
      }
    }
  }
  return found;
}

/**
 * Judges the date of a reservation, the ONE check of the creation and of a change of the date: in the future (`minimum`) and at most 365 days ahead (`maximum`); at the wall time of the place, a slot of a block (`closed` otherwise: no block, a weekday the block does not
 * start on, a closed day, a time that is not on the step, a second that is not zero or a time the clock skipped); and, for a slot of the day of today (for a block that crosses midnight, the day it starts on), taken while the day is not suspended and the time of
 * `untilHours` has not passed (`suspended`); the slots after midnight of a block that started yesterday follow the same two rules, and the time of yesterday has passed. A time that exists twice when the clock goes back is a slot both times.
 *
 * @param rules The rules of the place.
 * @param dateMs The instant of the reservation.
 * @param nowMs The current instant.
 */
export function dateVerdictOf(rules: ReservationRules, dateMs: number, nowMs: number): DateVerdict {
  if (dateMs <= nowMs) {
    return 'minimum';
  }
  if (dateMs > nowMs + RESERVATION_MAX_AHEAD_MS) {
    return 'maximum';
  }
  const days = dateMs % MINUTE_MS === 0 ? blockDaysOf(rules, wallOf(rules.timezone, dateMs)) : [];
  if (days.length === 0) {
    return 'closed';
  }
  const today = wallOf(rules.timezone, nowMs);
  const todayKey = dayKey(today.day);
  // After midnight a block that started yesterday is still running: its day is over, so is the time up to which it was taken.
  const refused = (day: WallDay): boolean => dayKey(day) <= todayKey && (rules.suspendedToday || (rules.untilMinutes !== null && (dayKey(day) < todayKey || today.minutes > rules.untilMinutes)));
  return days.every(refused) ? 'suspended' : 'ok';
}

/** What `GET /places/{placeId}/reservation-settings` shows. */
export interface ReservationSettingsView {
  readonly placeId: string;
  readonly timezone: string;
  /** The place takes reservations (the function and the switch of the place). */
  readonly enabled: boolean;
  /** The place can receive a reservation now: enabled, and its server is operational and confirmed a position of the events. */
  readonly accepting: boolean;
  /** The server of the place was seen in the last 150 seconds (an offline server accepts all the same). */
  readonly online: boolean;
  /** The day of today is suspended: a reservation for it is refused. */
  readonly suspendedToday: boolean;
  /** The time (`HH:mm`, of the place) up to which a reservation for the same day is taken, `null` for no limit. */
  readonly sameDayUntil: string | null;
  readonly stepMinutes: number;
  readonly defaultDurationMinutes: number;
  readonly timeBlocks: readonly { readonly weekDays: readonly number[]; readonly start: string; readonly end: string }[];
  /** The weekdays (0 is Sunday) the hours of the place close. */
  readonly closedWeekDays: readonly number[];
  /** The dates (`YYYY-MM-DD`, of the place) from today on that the hours of the place close, at most {@link RESERVATION_MAX_CLOSED_DATES}. */
  readonly closedDates: readonly string[];
}

/**
 * The description of the reservations of a place: the same rules the checks use, in the words of the contract.
 *
 * @param placeId The place.
 * @param rules The rules of the place.
 * @param channel What the channel says of the place.
 * @param nowMs The current instant.
 */
export function reservationSettingsOf(placeId: string, rules: ReservationRules, channel: { readonly accepting: boolean; readonly online: boolean }, nowMs: number): ReservationSettingsView {
  const today = dayKey(wallOf(rules.timezone, nowMs).day);
  const specials = rules.openingTime?.['daySpecial'];
  const closedDates = isRecord(specials)
    ? Object.entries(specials)
        .flatMap(([date, special]) => (isRecord(special) && special['closed'] === true && parseDay(date) !== null && date >= today ? [date] : []))
        .sort()
        .slice(0, RESERVATION_MAX_CLOSED_DATES)
    : [];
  return {
    placeId,
    timezone: rules.timezone,
    enabled: rules.enabled,
    accepting: rules.enabled && channel.accepting,
    online: channel.online,
    suspendedToday: rules.suspendedToday,
    sameDayUntil: rules.untilMinutes === null ? null : formatMinutes(rules.untilMinutes),
    stepMinutes: rules.stepMinutes,
    defaultDurationMinutes: rules.defaultDurationMinutes,
    timeBlocks: rules.blocks.map((block) => ({ weekDays: block.weekDays, start: formatMinutes(block.startMinutes), end: formatMinutes(block.endMinutes) })),
    closedWeekDays: WEEK.filter((weekday) => weekdayClosed(rules.openingTime, weekday)),
    closedDates,
  };
}
