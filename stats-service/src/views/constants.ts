/**
 * The constants the views share with the pages of the backoffice. Each one is also written in the backoffice (the file named in its comment): the two must stay
 * equal, and a test of the service reads the backoffice sources, when they are next to it, and checks them.
 */

/** The value of the operator of the row that sums up the operators hidden from the statistics (`HIDDEN_OPERATORS` of `stats-format.ts`). */
export const HIDDEN_OPERATORS = '__hidden__';

/** The value of the product of the unallocated amount of a sale without a line to put it on (`UNALLOCATED_PRODUCT` of `stats-format.ts`). */
export const UNALLOCATED_PRODUCT = 'code:000-unallocated';

/** The key of the line of the winnings that name no game (`NO_GAME` of `tgm/wins-balance.ts`). */
export const NO_GAME = '__none__';

/** Sales an operator needs in a store for the attention to flag anything (`ATTENTION_MIN_SALES` of `operators/attention.ts`). */
export const ATTENTION_MIN_SALES = 20;

/** How many times the ratio of the store a ratio of an operator must exceed to be flagged (`ATTENTION_FACTOR` of `operators/attention.ts`). */
export const ATTENTION_FACTOR = 2;

/** Most stores the sold by hour draws (`MAX_PLACES` of `time-slots/place-hours.ts`). */
export const HOURS_MAX_PLACES = 12;

/** Days of the moving average of the daily sold (`movingAverage` of `sales/sales-views.ts`). */
export const MOVING_AVERAGE_WINDOW = 7;

/** How far from the average of its weekday a day must sell, as a fraction of that average, to be an anomaly (decided with the user: 30%; the backoffice shows it from the result). */
export const ANOMALY_THRESHOLD = 0.3;

/** Days of a weekday with sales a period needs for the average of that weekday to be worth comparing a day with. */
export const ANOMALY_MIN_DAYS = 4;

/** Most anomalies the daily view lists (the ones that deviate the most). */
export const MAX_ANOMALIES = 50;

/** Most stores the profile of the places draws (`MAX_LIMIT` of the query by place). */
export const PROFILE_MAX_PLACES = 1000;

/** The measures of the heat map, in the order of the page (`HEAT_MEASURES` of `time-slots/time-slots-views.ts`). */
export const HEAT_MEASURES = ['revenue', 'salesCount', 'averageTicket', 'covers', 'averagePerCover'] as const;

/** Days of the week, Monday first (ISO numbering, the way the server answers). */
export const HEAT_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The kinds of the tobaccos, games and monopoly, in the order the trend draws them (`TGM_KINDS` of `tgm/trend.ts`). */
export const TGM_KINDS = ['tobacco', 'games', 'monopoly'] as const;

/** The product type whose sales are the games (`GAMES_TYPE` of `tgm/trend.ts`). */
export const GAMES_TYPE = 'games';

/** The calendar dimensions a series is cut by, in the order the page looks for them (`CALENDAR_DIMENSIONS` of `stats.types.ts`). */
export const CALENDAR_DIMENSIONS = ['day', 'week', 'month'] as const;

/** A calendar dimension. */
export type CalendarDimension = (typeof CALENDAR_DIMENSIONS)[number];

/** What a `YYYY-MM-DD` day looks like: the value of `day` and of `week` (the Monday), the only text of a period the views copy from a row. */
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** What a `YYYY-MM` month looks like: the value of `month`. */
export const MONTH_PATTERN = /^\d{4}-\d{2}$/;

/** What a kind of the tobaccos, games and monopoly looks like: a short code of letters, digits, `_` and `-` (the kinds are configured by the groups, so the view copies only what is plain). */
export const TGM_KIND_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * Whether a value is a real period of a calendar dimension (a day, the Monday of a week or a month) and so may be copied into an answer: anything else
 * (`__others__`, `null`, a text that is not a date) is not.
 *
 * @param dimension The calendar dimension of the series.
 * @param value The value of a row.
 */
export function isPeriodValue(dimension: string, value: unknown): value is string {
  return typeof value === 'string' && (dimension === 'month' ? MONTH_PATTERN : DAY_PATTERN).test(value);
}

/** How many products the views of the products by store and of the price trend show: the ones that sold the most (decided with the user). */
export const TOP_PRODUCTS = 20;

/** Most stores the matrix of the products by store has as columns: the ones that sold the most of those products. */
export const MATRIX_MAX_PLACES = 50;

/** The most rows a query of a read that depends on another may ask for (the server builds it, narrowed to a few products): twenty products by a thousand points. */
export const FOLLOW_UP_MAX_LIMIT = 20_000;

/** The most product values a read that depends on another may be narrowed to (the products shown are at most {@link TOP_PRODUCTS}): a defensive cap on what the server embeds in a query. */
export const FOLLOW_UP_MAX_PRODUCTS = 200;
