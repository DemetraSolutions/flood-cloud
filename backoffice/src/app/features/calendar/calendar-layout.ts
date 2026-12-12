import { CalendarEvent, CalendarService, CalendarStaff } from './calendar.types';
import { clipToDay, DateString } from './calendar-time';

/**
 * Pure layout of the events of the calendar: which block goes where in a day column, side by side
 * when they overlap, and which events a day of the month grid lists.
 * @module
 */

/** The shortest block drawn (minutes): a very short event stays visible and clickable. */
export const MIN_BLOCK_MINUTES = 15;

/** What the layout needs of a block. */
export interface Span {
  /** Minutes since the midnight of the column. */
  readonly startMin: number;
  /** Minutes since the midnight of the column, after the start. */
  readonly endMin: number;
}

/** A block with the column it takes among the ones it overlaps. */
export type Placed<T extends Span> = T & {
  /** Index of the lane, from 0. */
  readonly lane: number;
  /** How many lanes the group of overlapping blocks has. */
  readonly lanes: number;
};

/**
 * Puts the blocks of a day column side by side when they overlap: each group of blocks that
 * overlap (directly or through another) shares the width in as many lanes as it needs, and a
 * block takes the first lane that is free for its whole duration. Blocks shorter than
 * {@link MIN_BLOCK_MINUTES} count as that long, because that is how they are drawn.
 *
 * @param blocks The blocks of a column, in any order.
 * @returns The same blocks with their lane, by start time.
 */
export function placeOverlaps<T extends Span>(blocks: readonly T[]): Placed<T>[] {
  const sorted = [...blocks].sort(
    (a, b) => a.startMin - b.startMin || b.endMin - a.endMin,
  );
  const shownEnd = (block: Span): number =>
    Math.max(block.endMin, block.startMin + MIN_BLOCK_MINUTES);
  const result: Placed<T>[] = [];
  let group: { block: T; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -1;
  const close = (): void => {
    for (const member of group) {
      result.push({ ...member.block, lane: member.lane, lanes: laneEnds.length });
    }
    group = [];
    laneEnds = [];
  };
  for (const block of sorted) {
    if (block.startMin >= groupEnd) {
      close();
      groupEnd = -1;
    }
    let lane = laneEnds.findIndex((end) => end <= block.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = shownEnd(block);
    groupEnd = Math.max(groupEnd, shownEnd(block));
    group.push({ block, lane });
  }
  close();
  return result;
}

/** A block of a day column: an item of the calendar, or one service of an appointment. */
export interface GridBlock extends Span {
  /** Unique among the blocks of a column. */
  readonly key: string;
  readonly event: CalendarEvent;
  /** The service the block shows (the staff view), `null` when it shows the whole item. */
  readonly service: CalendarService | null;
}

/**
 * The blocks of a local day: every item that touches it, clipped to the day.
 *
 * @param events Items of the calendar.
 * @param date The day.
 * @param timeZone Zone of the point of sale.
 */
export function dayBlocks(
  events: readonly CalendarEvent[],
  date: DateString,
  timeZone: string,
): Placed<GridBlock>[] {
  const blocks: GridBlock[] = [];
  for (const event of events) {
    const span = clipToDay(Date.parse(event.start), Date.parse(event.end), date, timeZone);
    if (span !== null) {
      blocks.push({ key: event.id, event, service: null, ...span });
    }
  }
  return placeOverlaps(blocks);
}

/** A column of the staff view: an operator, or the services nobody was assigned to. */
export interface StaffColumn {
  /** The operator, `null` for the services without one. */
  readonly staff: CalendarStaff | null;
  readonly blocks: readonly Placed<GridBlock>[];
}

/**
 * The columns of the staff view of a day: one per operator (the ones of the point of sale first,
 * then any other that appears in an appointment) with the services assigned to them, and a last
 * one for the services without an operator when there are any (also when there is no operator at
 * all, so the day always has a column). Generic events have no services and are not part of this
 * view.
 *
 * @param events Items of the calendar.
 * @param date The day.
 * @param timeZone Zone of the point of sale.
 * @param staff The operators of the point of sale.
 */
export function staffColumns(
  events: readonly CalendarEvent[],
  date: DateString,
  timeZone: string,
  staff: readonly CalendarStaff[],
): StaffColumn[] {
  const known = new Map<string, CalendarStaff>(staff.map((person) => [person.id, person]));
  const byStaff = new Map<string | null, GridBlock[]>();
  for (const event of events) {
    event.services.forEach((service, index) => {
      const span = clipToDay(Date.parse(service.start), Date.parse(service.end), date, timeZone);
      if (span === null) {
        return;
      }
      const person = service.staff;
      if (person !== null && !known.has(person.id)) {
        known.set(person.id, person);
      }
      const key = person?.id ?? null;
      const list = byStaff.get(key) ?? [];
      list.push({ key: `${event.id}:${index}`, event, service, ...span });
      byStaff.set(key, list);
    });
  }
  const columns: StaffColumn[] = [...known.values()].map((person) => ({
    staff: person,
    blocks: placeOverlaps(byStaff.get(person.id) ?? []),
  }));
  const unassigned = byStaff.get(null);
  // Without operators and without services the grid still needs one column to draw the day.
  if (unassigned !== undefined || columns.length === 0) {
    columns.push({ staff: null, blocks: placeOverlaps(unassigned ?? []) });
  }
  return columns;
}

/**
 * The items each day of a list of days touches, by start time (an item that spans several days is
 * in each of them).
 *
 * @param events Items of the calendar.
 * @param dates The days.
 * @param timeZone Zone of the point of sale.
 */
export function eventsByDay(
  events: readonly CalendarEvent[],
  dates: readonly DateString[],
  timeZone: string,
): Map<DateString, CalendarEvent[]> {
  const days = new Map<DateString, CalendarEvent[]>();
  for (const date of dates) {
    const list = events.filter(
      (event) => clipToDay(Date.parse(event.start), Date.parse(event.end), date, timeZone) !== null,
    );
    days.set(
      date,
      list.sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
    );
  }
  return days;
}
