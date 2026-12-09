import { DayRange, daysIn, Grain, grainOf, periodMaxDays } from './stats-period';
import { StatsSection, StatsViewSpec } from './stats-spec';
import { StatsFilterBody, StatsQuery } from './stats.types';

/**
 * Whether a page reads its series by day: the granularity the user chose, or the automatic one
 * for the period (by day up to the longest daily period). While the filters are not valid (no
 * body) the page is read by day.
 *
 * @param body The filters of the page, `null` while they are not valid.
 * @param choice The granularity the user chose, `null` for the automatic one.
 */
export function isDailyGrain(body: StatsFilterBody | null, choice: Grain | null): boolean {
  return body === null || grainOf(choice, periodMaxDays(body)) === 'day';
}

/**
 * Whether a page has a series by day (a query that breaks the answer down by `day`): the ones the
 * granularity (day, week, month) applies to.
 *
 * @param view What the page asks and shows.
 */
export function hasDailySeries(view: StatsViewSpec): boolean {
  return view.queries.some((query) => query.dimensions?.includes('day'));
}

function queryWith(query: StatsQuery, grain: Exclude<Grain, 'day'>): StatsQuery {
  return query.dimensions?.includes('day')
    ? { ...query, dimensions: query.dimensions.map((one) => (one === 'day' ? grain : one)) }
    : query;
}

function sectionWith(section: StatsSection, grain: Exclude<Grain, 'day'>): StatsSection {
  if (section.kind === 'shareSeries') {
    return { ...section, time: grain };
  }
  return section.kind === 'table' && section.columns.includes('day')
    ? { ...section, columns: section.columns.map((key) => (key === 'day' ? grain : key)) }
    : section;
}

/** Fewest days a period needs for the calendar of its days (four weeks) to be worth drawing. */
export const MIN_CALENDAR_DAYS = 28;

/**
 * The blocks to show for the period the answer says it read: the calendar of the days only for a
 * period of at least {@link MIN_CALENDAR_DAYS} days (and not before the period is known).
 *
 * @param sections The blocks of the page.
 * @param period First and last day of the period of the answer, `null` until there is one.
 */
export function sectionsFor(
  sections: readonly StatsSection[],
  period: DayRange | null,
): readonly StatsSection[] {
  const fits = period !== null && daysIn(period) >= MIN_CALENDAR_DAYS;
  return fits ? sections : sections.filter((section) => section.kind !== 'dayCalendar');
}

/**
 * The page with its series by day broken down at another granularity: the `day` dimension of its
 * queries and the `day` column of its tables become `week` or `month`. By day (and for a page
 * without a series by day) it is the page itself, the same object.
 *
 * @param view What the page asks and shows (by day).
 * @param grain The granularity to read it at.
 */
export function viewWithGrain(view: StatsViewSpec, grain: Grain): StatsViewSpec {
  if (grain === 'day' || !hasDailySeries(view)) {
    return view;
  }
  return {
    ...view,
    queries: view.queries.map((query) => queryWith(query, grain)),
    // The calendar of the days has no week or month: it is left out.
    sections: view.sections
      .filter((section) => section.kind !== 'dayCalendar')
      .map((section) => sectionWith(section, grain)),
  };
}
