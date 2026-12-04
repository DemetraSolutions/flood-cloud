import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ReadOnlyDb } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { accountingInterval, currentAccountingDay, formatClock, localToUtc, resolveDayStart, resolvePeriod, resolveTimeZone } from './accounting-day.ts';
import type { AccountingRange, DayStartSource, Interval, PeriodName } from './accounting-day.ts';
import { cutOfDay, referenceDays } from './reference-period.ts';
import type { ReferenceName } from './reference-period.ts';
import { cleanLabel, pickName } from './reference.ts';

/** Most places a request may cover (the same limit as the token scope). */
export const MAX_PLACES = 1000;

/** How a read of reference data is bounded and cancelled. */
export interface ReadOptions {
  /** `maxTimeMS` of every read. */
  readonly maxTimeMs: number;
  /** Aborts the read when the client leaves. */
  readonly signal: AbortSignal;
}

/** A time slot of the group: whole hours, `end` is the hour that closes the slot (`{ start: 9, end: 12 }` is 09:00 to 13:00). */
export interface TimeSlot {
  readonly start: number;
  readonly end: number;
}

/**
 * The slots a group without its own uses: four of six hours (`00:00-06:00`, `06:00-12:00`, `12:00-18:00`, `18:00-24:00`).
 * The group stores a slot as `{ start, end }` in whole hours with `end` INCLUSIVE (`{ start: 9, end: 12 }` is 09:00 to 13:00).
 */
export const DEFAULT_TIME_SLOTS: readonly TimeSlot[] = Object.freeze([
  { start: 0, end: 5 },
  { start: 6, end: 11 },
  { start: 12, end: 17 },
  { start: 18, end: 23 },
]);

/** The statistics settings of the group the layer reads. */
export interface GroupStatsSettings {
  /** `settings.stats.openingTime`, as stored (validated when used). */
  readonly openingTime: unknown;
  readonly timeSlots: readonly TimeSlot[];
}

/** A place of the perimeter, with the calendar of its accounting days. */
export interface PlaceCalendar {
  /** 24 lowercase hex characters. */
  readonly id: string;
  readonly name: string | null;
  /** The company id as text, `null` when the place has none. */
  readonly companyId: string | null;
  readonly timezone: string;
  /** Start of the accounting day, `HH:MM`. */
  readonly dayStart: string;
  readonly dayStartMinutes: number;
  readonly dayStartSource: DayStartSource;
  /** The accounting days of the request in this place (the relative period resolved with its time zone and opening). */
  readonly days: { readonly from: string; readonly to: string };
  /** The instants of the request in this place, `null` when the times leave nothing. */
  readonly interval: Interval | null;
  /** Side A of a comparison by reference, while the last day of side B is the day in progress: the instant the last day of A is read up to (already applied to `interval`). */
  readonly cut?: Date;
  /** The payment types currently configured in the place, `{ id, name }` (a type without a text id or a name is left out). */
  readonly paymentTypes: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/** A stored id (`ObjectId` or text) as text, `null` for anything else. */
function idText(value: unknown): string | null {
  if (value instanceof ObjectId) {
    return value.toHexString();
  }
  return typeof value === 'string' ? value : null;
}

/**
 * The payment types of a place as stored (`paymentTypes`): only the entries that are objects with a text id (an `ObjectId` or a text) and a name
 * (a text, or a localized object read in the language asked for). Anything else is left out.
 *
 * @param raw The stored value.
 * @param lang Two-letter language of the names.
 * @returns `{ id, name }` of every valid entry, in the stored order.
 */
export function paymentTypesOf(raw: unknown, lang: string): Array<{ id: string; name: string }> {
  const types: Array<{ id: string; name: string }> = [];
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const { id, name } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const shown = pickName(name, lang);
    const text = idText(id);
    if (text !== null && shown !== null) {
      types.push({ id: text, name: shown });
    }
  }
  return types;
}

/**
 * The rooms of a place as stored (`rooms`): only the entries that are objects with an id (an `ObjectId` or a text) and a name (a text). Anything else is left out;
 * nothing else of a room (its tables, its layout) is read.
 *
 * @param raw The stored value.
 * @returns `{ id, name }` of every valid entry, in the stored order.
 */
export function roomsOf(raw: unknown): Array<{ id: string; name: string }> {
  const rooms: Array<{ id: string; name: string }> = [];
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const { id, name } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const shown = typeof name === 'string' ? cleanLabel(name) : null;
    const text = idText(id);
    if (text !== null && shown !== null) {
      rooms.push({ id: text, name: shown });
    }
  }
  return rooms;
}

/** A terminal id or name as text: a non-empty text (trimmed) or a finite number; anything else is `null`. */
function terminalText(value: unknown): string | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : null;
  }
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed === '' ? null : trimmed;
}

/** The fields of a device the layer reads: the terminal ids and names, nothing else. */
export const DEVICE_TERMINAL_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  'devices.posProtocol17terminalId': 1,
  'devices.posProtocol17name': 1,
  'devices.posDojoTerminalId': 1,
  'devices.posDojoName': 1,
  'devices.posProtocol17Configs.terminalId': 1,
  'devices.posProtocol17Configs.name': 1,
  'devices.multisafepayTerminals.terminalId': 1,
  'devices.multisafepayTerminals.name': 1,
});

/**
 * The POS terminals of a place from its stored `devices`: the id and the name of the terminal of each device (Protocol 17 and Dojo) and of the
 * entries of `posProtocol17Configs` and `multisafepayTerminals`. An id that is empty (or not a text or a number) is not an id, and a terminal with no name has nothing to show, so both are left out.
 * Nothing else of a device is read (the projection of {@link loadPlaces} never returns it).
 *
 * @param raw The stored `devices`.
 * @returns `{ id, name }` of every named terminal, in the stored order.
 */
export function terminalsOf(raw: unknown): Array<{ id: string; name: string }> {
  const terminals: Array<{ id: string; name: string }> = [];
  const add = (id: unknown, name: unknown): void => {
    const terminalId = terminalText(id);
    const terminalName = typeof name === 'string' ? cleanLabel(name) : terminalText(name);
    if (terminalId !== null && terminalName !== null) {
      terminals.push({ id: terminalId, name: terminalName });
    }
  };
  const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const device = asRecord(entry);
    add(device['posProtocol17terminalId'], device['posProtocol17name']);
    add(device['posDojoTerminalId'], device['posDojoName']);
    for (const key of ['posProtocol17Configs', 'multisafepayTerminals']) {
      for (const terminal of Array.isArray(device[key]) ? (device[key] as unknown[]) : []) {
        const { terminalId, name } = asRecord(terminal);
        add(terminalId, name);
      }
    }
  }
  return terminals;
}

/**
 * Reads the time slots the group configured: whole hours from 0 to 23; an entry that is not valid is ignored.
 *
 * @param raw `settings.stats.timeSlots`.
 * @returns The valid slots, in the stored order.
 */
export function parseTimeSlots(raw: unknown): TimeSlot[] {
  const hour = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 23;
  const slots: TimeSlot[] = [];
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const { start, end } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    if (hour(start) && hour(end)) {
      slots.push({ start, end });
    }
  }
  return slots;
}

/**
 * Reads the statistics settings of the group from the common database (only `settings.stats.openingTime` and `settings.stats.timeSlots`).
 *
 * @param common The common database.
 * @param groupId The group id from the token.
 * @param options Time limit and cancellation.
 * @returns The settings.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` when the group does not exist.
 */
export async function loadGroupSettings(common: ReadOnlyDb, groupId: string, options: ReadOptions): Promise<GroupStatsSettings> {
  const [group] = await common
    .collection('groups')
    .find({ _id: ObjectId.createFromHexString(groupId) }, { projection: { 'settings.stats.openingTime': 1, 'settings.stats.timeSlots': 1 }, limit: 1, maxTimeMS: options.maxTimeMs, signal: options.signal })
    .toArray();
  if (group === undefined) {
    throw new HttpError(404, 'GROUP_NOT_FOUND', 'Group not found');
  }
  const stats = ((group['settings'] as Document | undefined)?.['stats'] ?? {}) as Document;
  return { openingTime: stats['openingTime'], timeSlots: parseTimeSlots(stats['timeSlots']) };
}

/** The fields of a place the layer reads. */
export interface PlaceRecord {
  readonly id: string;
  readonly name: string | null;
  readonly companyId: string | null;
  /** A valid time zone (the default when the stored one is missing or invalid). */
  readonly timezone: string;
  /** `general.operatingTime` as stored (validated when used). */
  readonly operatingTime: unknown;
  /** The current payment types of the place (`paymentTypes`, only `id` and `name`). */
  readonly paymentTypes: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** The POS terminals configured on the devices of the place, `{ id, name }` (only what has both), in the stored order. Never any other field of a device. */
  readonly terminals: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** The rooms of the place, `{ id, name }` (only `rooms.id` and `rooms.name`), in the stored order. */
  readonly rooms: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/**
 * Reads the places of the perimeter from the database of the group, only `_id`, `name`, `companyId`, `timezone`,
 * `general.operatingTime`, `paymentTypes.id`, `paymentTypes.name`, `rooms.id`, `rooms.name`, the terminal ids and names of the devices ({@link DEVICE_TERMINAL_PROJECTION}) and `trash`. The perimeter is the scope of the token (`'all'`: every place that is not in the trash,
 * at most {@link MAX_PLACES}), narrowed by the places of the request, which must all be inside the scope.
 *
 * @param db The database of the group.
 * @param scope The scope of the token.
 * @param requested The places of the request, if any.
 * @param lang Two-letter language of the payment type names.
 * @param options Time limit and cancellation.
 * @param excludeTrashed Leave out the places in the trash whatever the scope (the CRM: a trashed place's history is never read, not even for an explicit list); a requested trashed place is then `404`.
 * @returns The places, ordered by id.
 * @throws {HttpError} `404 PLACE_NOT_FOUND` when a requested place is outside the scope or does not exist.
 */
export async function loadPlaces(db: ReadOnlyDb, scope: 'all' | readonly string[], requested: readonly string[] | undefined, lang: string, options: ReadOptions, excludeTrashed = false): Promise<PlaceRecord[]> {
  const notFound = (): HttpError => new HttpError(404, 'PLACE_NOT_FOUND', 'Place not found');
  if (requested !== undefined && scope !== 'all' && requested.some((id) => !scope.includes(id))) {
    throw notFound();
  }
  const ids = requested ?? (scope === 'all' ? undefined : scope);
  const filter: Document = { ...(ids === undefined ? {} : { _id: { $in: ids.map((id) => ObjectId.createFromHexString(id)) } }), ...(scope === 'all' || excludeTrashed ? { trash: { $ne: true } } : {}) };
  const found = await db
    .collection('places')
    .find(filter, { projection: { name: 1, companyId: 1, timezone: 1, 'general.operatingTime': 1, 'paymentTypes.id': 1, 'paymentTypes.name': 1, 'rooms.id': 1, 'rooms.name': 1, ...DEVICE_TERMINAL_PROJECTION, trash: 1 }, sort: { _id: 1 }, limit: MAX_PLACES, maxTimeMS: options.maxTimeMs, signal: options.signal })
    .toArray();
  if (requested !== undefined && found.length !== requested.length) {
    throw notFound();
  }
  return found.map((place) => ({
    id: (place['_id'] as ObjectId).toHexString(),
    name: typeof place['name'] === 'string' ? cleanLabel(place['name']) : null,
    companyId: idText(place['companyId']),
    timezone: resolveTimeZone(place['timezone']),
    operatingTime: ((place['general'] as Document | undefined) ?? {})['operatingTime'],
    paymentTypes: paymentTypesOf(place['paymentTypes'], lang),
    terminals: terminalsOf(place['devices']),
    rooms: roomsOf(place['rooms']),
  }));
}

/** What says which accounting days a request covers: either explicit days or a relative period the server resolves. */
export interface RequestedDays {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly period?: PeriodName | undefined;
  readonly fromTime?: string | undefined;
  readonly toTime?: string | undefined;
}

/** Side A of a comparison by reference: what it refers to and the days of side B it derives its own from. */
export interface ReferenceRequest {
  readonly name: ReferenceName;
  /** The days side B reads (explicit or relative: they are resolved in each place, as B does). */
  readonly base: RequestedDays;
  /** Internal (never accepted from a client): with `previous` and a relative period, how many weeks back the days move (1 to 4); 1 when absent. */
  readonly weeksBack?: number;
  /** Internal (never accepted from a client): the days of A are read whole, without the `cut` of the day in progress. */
  readonly whole?: boolean;
}

/**
 * The days side B counts for a reference in a place: its days up to the accounting day the place is in at `nowMs` (the days still to come have nothing to compare to), or all of them
 * when B begins after that day. B itself is read whole.
 *
 * @param base The request of side B.
 * @param dayStart Start of the accounting day of the place, minutes since midnight.
 * @param timeZone Time zone of the place.
 * @param nowMs Current time in milliseconds.
 * @returns The effective days of B and whether its last effective day is the day in progress.
 */
function effectiveBase(base: RequestedDays, dayStart: number, timeZone: string, nowMs: number): { days: { from: string; to: string }; inProgress: boolean } {
  const days = resolveDays(base, dayStart, timeZone, nowMs);
  const current = currentAccountingDay(nowMs, dayStart, timeZone);
  if (days.from > current) {
    return { days, inProgress: false };
  }
  return { days: { from: days.from, to: days.to < current ? days.to : current }, inProgress: days.to >= current };
}

/**
 * The accounting days of a request in a place: the days given, or the relative period around the accounting day the place is in at `nowMs`
 * (its time zone and its start of the day). With a `reference` the days are derived from the days side B has reached in the same place (B up to the day in progress) and the request's own days are ignored.
 *
 * @param request The days of the request.
 * @param dayStart Start of the accounting day of the place, minutes since midnight.
 * @param timeZone Time zone of the place.
 * @param nowMs Current time in milliseconds.
 * @param reference Side A of a comparison by reference: what it refers to and the request of side B.
 * @returns The first and the last day, both included.
 */
export function resolveDays(request: RequestedDays, dayStart: number, timeZone: string, nowMs: number, reference?: ReferenceRequest): { from: string; to: string } {
  if (reference !== undefined) {
    return referenceDays(reference.name, reference.base.period, effectiveBase(reference.base, dayStart, timeZone, nowMs).days, reference.weeksBack);
  }
  return request.period === undefined ? { from: request.from as string, to: request.to as string } : resolvePeriod(request.period, currentAccountingDay(nowMs, dayStart, timeZone));
}

/**
 * Builds the calendar of every place for a request: the start of its accounting day (its own operating time, else the one of the group, else midnight),
 * its time zone, the accounting days of a relative period resolved for it and the instants to read.
 *
 * With a `reference` (side A of a comparison) the days of each place derive from those side B has reached in that place (up to the accounting day in progress), and when B's range reaches that day
 * the last day of A is read only for as long as B's has lasted (the `cut`, applied to the interval together with `fromTime` and `toTime`).
 *
 * @param places The places of the perimeter.
 * @param settings The settings of the group.
 * @param request The accounting days asked for (days or a relative period) and the times that narrow them.
 * @param nowMs Current time in milliseconds.
 * @param reference Side A of a comparison by reference.
 * @returns One calendar per place, in the same order.
 */
export function buildCalendars(places: readonly PlaceRecord[], settings: GroupStatsSettings, request: RequestedDays, nowMs: number, reference?: ReferenceRequest): PlaceCalendar[] {
  return places.map((place) => {
    const dayStart = resolveDayStart(place.operatingTime, settings.openingTime);
    const days = resolveDays(request, dayStart.minutes, place.timezone, nowMs, reference);
    const range: AccountingRange = { ...days, fromTime: request.fromTime, toTime: request.toTime };
    let interval = accountingInterval(range, dayStart.minutes, place.timezone);
    let cut: Date | undefined;
    if (reference !== undefined) {
      const base = effectiveBase(reference.base, dayStart.minutes, place.timezone, nowMs);
      if (base.inProgress && reference.whole !== true) {
        cut = new Date(cutOfDay(localToUtc(base.days.to, dayStart.minutes, place.timezone).getTime(), localToUtc(days.to, dayStart.minutes, place.timezone).getTime(), nowMs));
        if (interval !== null) {
          const end = new Date(Math.min(interval.end.getTime(), cut.getTime()));
          interval = end.getTime() > interval.start.getTime() ? { start: interval.start, end } : null;
        }
      }
    }
    return {
      id: place.id,
      name: place.name,
      companyId: place.companyId,
      timezone: place.timezone,
      dayStart: formatClock(dayStart.minutes),
      dayStartMinutes: dayStart.minutes,
      dayStartSource: dayStart.source,
      days,
      interval,
      ...(cut === undefined ? {} : { cut }),
      paymentTypes: place.paymentTypes,
    };
  });
}
