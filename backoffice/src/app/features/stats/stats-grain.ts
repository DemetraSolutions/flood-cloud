import { Grain } from './stats-period';
import { StatsSection, StatsViewSpec } from './stats-spec';
import { StatsQuery } from './stats.types';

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
  return section.kind === 'table' && section.columns.includes('day')
    ? { ...section, columns: section.columns.map((key) => (key === 'day' ? grain : key)) }
    : section;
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
    sections: view.sections.map((section) => sectionWith(section, grain)),
  };
}
