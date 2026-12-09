import { CompareRow, statsRowOf } from './compare/compare-views';
import { csvMeasure, CsvNumber, csvPercent, CsvTable } from './stats-export-csv';
import { StatsFormat } from './stats-format';
import { AbcMeasure, DayCalendarSection, ShareSeriesSection } from './stats-spec';
import {
  ABC_CLASSES,
  AbcResult,
  AttentionResult,
  DailyCalendar,
  GrowthResult,
  MarginPoint,
  MarginsResult,
  ShareSeries,
} from './stats-views';
import { StatsDimension, StatsRow } from './stats.types';

/** How a table of a CSV names things: a translator of dictionary keys and the texts of the statistics. */
export interface CsvTexts {
  readonly t: (key: string, params?: Record<string, string | number>) => string;
  readonly format: StatsFormat;
}

/** The parts of the ABC analysis that have a table of their own. */
export type AbcCsvPart = 'figures' | 'pareto' | 'ranking';

/** A count as a cell. */
function count(value: number): CsvNumber {
  return { kind: 'count', value };
}

/** The code of a product of a row (empty for none). */
function codeOf(row: StatsRow): string {
  return String(row['productCode'] ?? '');
}

/**
 * The table of one card of the ABC analysis: the figures of the classes, the points of the Pareto
 * chart (the ranked products with their cumulative share) or the ranking (no rows with nothing
 * to class).
 *
 * @param part The card.
 * @param title The title of the table.
 * @param measure What the analysis classes by.
 * @param model The result of the view `abc`, `null` when there is nothing to class.
 * @param texts Translator and formats.
 */
export function abcTableOf(
  part: AbcCsvPart,
  title: string,
  measure: AbcMeasure,
  model: AbcResult | null,
  texts: CsvTexts,
): CsvTable {
  const lines = model?.lines ?? [];
  const name = texts.t(`STATS.ABC.MEASURE.${measure}`);
  const product = (row: StatsRow) => texts.format.dimension('product', row);
  switch (part) {
    case 'figures':
      return {
        title,
        columns: [
          texts.t('STATS.ABC.CLASS_HEADER'),
          texts.t('STATS.ABC.CSV.PRODUCTS'),
          texts.t('STATS.ABC.CSV.PRODUCTS_SHARE'),
          texts.t('STATS.ABC.CSV.MEASURE_SHARE', { name }),
        ],
        rows: ABC_CLASSES.flatMap((id) => {
          const figures = model?.classes[id];
          if (figures === undefined) {
            return [];
          }
          return [
            [
              id,
              count(figures.count),
              csvPercent(figures.countShare),
              csvPercent(figures.valueShare),
            ],
          ];
        }),
      };
    case 'pareto':
      return {
        title,
        columns: [texts.t('STATS.COLUMN.product'), name, texts.t('STATS.ABC.CUMULATIVE')],
        rows: lines
          .filter((line) => line.class !== null)
          .map((line) => [
            product(line.key),
            csvMeasure(model!.valueMeasure, line.value),
            csvPercent(line.cumulative),
          ]),
      };
    case 'ranking':
      return {
        title,
        columns: [
          texts.t('STATS.COLUMN.productCode'),
          texts.t('STATS.COLUMN.product'),
          name,
          texts.t('STATS.ABC.SHARE'),
          texts.t('STATS.ABC.CUMULATIVE'),
          texts.t('STATS.ABC.CLASS_HEADER'),
        ],
        rows: lines.map((line) => [
          line.others ? '' : codeOf(line.key),
          product(line.key),
          csvMeasure(model!.valueMeasure, line.value),
          csvPercent(line.share),
          csvPercent(line.cumulative),
          line.class ?? '',
        ]),
      };
  }
}

/** The parts of the margins that have a table of their own. */
export type MarginsCsvPart = 'scatter' | 'review' | 'ranking';

/**
 * The table of one card of the margins: every product of the scatter, the ones to review or the
 * ranking by margin.
 *
 * @param part The card.
 * @param title The title of the table.
 * @param model The result of the view `margins`, `null` when there is none (no rows).
 * @param texts Translator and formats.
 */
export function marginsTableOf(
  part: MarginsCsvPart,
  title: string,
  model: MarginsResult | null,
  texts: CsvTexts,
): CsvTable {
  const all = model?.points ?? [];
  const placed = (positions: readonly number[] | undefined): readonly MarginPoint[] =>
    (positions ?? []).map((position) => all[position]!);
  const points: Readonly<Record<MarginsCsvPart, readonly MarginPoint[]>> = {
    scatter: all,
    review: placed(model?.toReview),
    ranking: placed(model?.byMargin),
  };
  return {
    title,
    columns: [
      ...(['productCode', 'product', 'lineRevenue', 'marginAverage'] as const).map((key) =>
        texts.t(`STATS.COLUMN.${key}`),
      ),
      texts.t('STATS.MARGINS.MARGINALITY'),
    ],
    rows: points[part].map((point) => [
      codeOf(point.key),
      texts.format.dimension('product', point.key),
      csvMeasure('lineRevenue', point.revenue),
      csvMeasure('marginAverage', point.margin),
      csvPercent(point.marginality),
    ]),
  };
}

/** The parts of the growth that have a table of their own. */
export type GrowthCsvPart = 'chart' | 'up' | 'down';

/**
 * The table of one card of the growth: the difference of each product of the chart, or the
 * products that grew or declined with both values, the difference and the change in percent.
 *
 * @param part The card.
 * @param title The title of the table.
 * @param model The result of the view `growth`, `null` when there is none.
 * @param texts Translator and formats.
 */
export function growthTableOf(
  part: GrowthCsvPart,
  title: string,
  model: GrowthResult | null,
  texts: CsvTexts,
): CsvTable {
  const growth = model?.growth ?? [];
  const decline = model?.decline ?? [];
  const product = (row: CompareRow) => texts.format.dimension('product', statsRowOf(row));
  if (part === 'chart') {
    return {
      title,
      columns: [texts.t('STATS.COLUMN.product'), texts.t('STATS.GROWTH.DIFFERENCE')],
      rows: [...growth, ...decline].map((row) => [
        product(row),
        csvMeasure('lineRevenue', row.values['lineRevenue']!.diff),
      ]),
    };
  }
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.product'),
      texts.t('STATS.GROWTH.REFERENCE'),
      texts.t('STATS.GROWTH.CURRENT'),
      texts.t('STATS.GROWTH.DIFFERENCE'),
      texts.t('STATS.GROWTH.CSV_CHANGE'),
    ],
    rows: (part === 'up' ? growth : decline).map((row) => {
      const values = row.values['lineRevenue']!;
      return [
        product(row),
        csvMeasure('lineRevenue', values.a),
        csvMeasure('lineRevenue', values.b),
        csvMeasure('lineRevenue', values.diff),
        { kind: 'amount', value: values.pct },
      ];
    }),
  };
}

/** The parts of the attention that have a table of their own. */
export type AttentionCsvPart = 'figures' | 'table';

/**
 * The table of one card of the operators worth a look: the two big numbers, or a row per operator
 * and store with each ratio, the one of the store and how many indicators are flagged.
 *
 * @param part The card.
 * @param title The title of the table.
 * @param model The result of the view `operatorAttention`, `null` before there is an answer.
 * @param texts Translator and formats.
 */
export function attentionTableOf(
  part: AttentionCsvPart,
  title: string,
  model: AttentionResult | null,
  texts: CsvTexts,
): CsvTable {
  if (part === 'figures') {
    return {
      title,
      columns: [texts.t('STATS.SUMMARY.ITEM'), texts.t('STATS.SUMMARY.COUNT')],
      rows: [
        [texts.t('STATS.ATTENTION.ANALYSED'), count(model?.analysed ?? 0)],
        [texts.t('STATS.ATTENTION.FLAGGED'), count(model?.flagged ?? 0)],
      ],
    };
  }
  const average = (name: string) => texts.t('STATS.ATTENTION.CSV.PLACE', { name });
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.operator'),
      texts.t('STATS.COLUMN.place'),
      texts.t('STATS.COLUMN.salesCount'),
      texts.t('STATS.COLUMN.revenue'),
      ...(model?.signals ?? []).flatMap((id) => {
        const name = texts.t(`STATS.ATTENTION.SIGNAL.${id}`);
        return [name, average(name)];
      }),
      texts.t('STATS.COLUMN.averageTicket'),
      average(texts.t('STATS.COLUMN.averageTicket')),
      texts.t('STATS.ATTENTION.CSV.FLAGS'),
    ],
    rows: (model?.rows ?? []).map((row) => [
      texts.format.dimension('operator', row.operator),
      texts.format.dimension('place', row.place),
      count(row.salesCount),
      csvMeasure('revenue', row.revenue),
      ...row.signals.flatMap((cell) => [csvPercent(cell.ratio), csvPercent(cell.placeRatio)]),
      csvMeasure('averageTicket', row.ticket.value),
      csvMeasure('averageTicket', row.ticket.place),
      count(row.flags),
    ]),
  };
}

/**
 * The table of a mix over time: a row per period and part, with the amount and its share of the
 * period (no rows with no answer).
 *
 * @param title The title of the table.
 * @param section The block (at the granularity in use).
 * @param model The series of the block of the result of the view `shareSeries`, `null` without rows to share.
 * @param texts Translator and formats.
 */
export function shareSeriesTableOf(
  title: string,
  section: ShareSeriesSection,
  model: ShareSeries | null,
  texts: CsvTexts,
): CsvTable {
  const time = section.time as StatsDimension;
  return {
    title,
    columns: [
      texts.t(`STATS.COLUMN.${time}`),
      texts.t(`STATS.COLUMN.${section.dimension}`),
      texts.t(`STATS.COLUMN.${section.measure}`),
      texts.t('STATS.ABC.SHARE'),
    ],
    rows: (model?.times ?? []).flatMap((value, index) =>
      model!.lines.map((line) => [
        texts.format.dimension(time, { [time]: value }),
        texts.format.dimension(section.dimension, line.key),
        csvMeasure(section.measure, line.amounts[index]!),
        csvPercent(line.shares[index]!),
      ]),
    ),
  };
}

/**
 * The table of the calendar of the days: a row per day of the period with its value (no rows
 * before the period is known, or with no answer).
 *
 * @param title The title of the table.
 * @param section The block.
 * @param model The calendar of the result of the view `salesByDay`, `null` before there is an answer.
 * @param texts Translator and formats.
 */
export function calendarTableOf(
  title: string,
  section: DayCalendarSection,
  model: DailyCalendar | null,
  texts: CsvTexts,
): CsvTable {
  const days = (model?.weeks ?? [])
    .flatMap((_, week) => model!.rows.map((cells) => cells[week]))
    .filter((cell) => cell != null)
    .sort((x, y) => x.day.localeCompare(y.day));
  return {
    title,
    columns: [texts.t('STATS.COLUMN.day'), texts.t(`STATS.COLUMN.${section.measure}`)],
    rows: days.map((cell) => [
      texts.format.dimension('day', { day: cell.day }),
      csvMeasure(section.measure, cell.value),
    ]),
  };
}
