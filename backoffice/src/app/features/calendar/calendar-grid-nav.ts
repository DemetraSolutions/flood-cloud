import { addDays, DateString, weekdayOf } from './calendar-time';

/**
 * Keyboard movement over a grid of days (the month grid and the mini months of the year view).
 * @module
 */

/**
 * The day a key moves to: the arrows go one day or one week, Home and End to the start and the end
 * of the week (Monday and Sunday).
 *
 * @param key The `KeyboardEvent.key`.
 * @param from The day that has the focus.
 * @param exists Whether a day is a cell of the grid (a move outside it is ignored).
 * @returns The day to move to, `null` when the key is not a movement or the target is not in the grid.
 */
export function moveOnDays(
  key: string,
  from: DateString,
  exists: (date: DateString) => boolean,
): DateString | null {
  const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  let target: DateString;
  if (Object.hasOwn(steps, key)) {
    target = addDays(from, steps[key] as number);
  } else if (key === 'Home' || key === 'End') {
    const weekday = weekdayOf(from);
    target = addDays(from, key === 'Home' ? -weekday : 6 - weekday);
  } else {
    return null;
  }
  return exists(target) ? target : null;
}
