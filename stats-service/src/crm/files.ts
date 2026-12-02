import { createFormatting, generatedText } from '../export/format.ts';
import type { Formatting } from '../export/format.ts';
import type { ReportCell, ReportColumn, ReportDocument, ReportHeaderLine, ReportSection } from '../export/model.ts';
import { MAX_HEADER_PLACES } from '../export/format.ts';
import type { Birthdays } from './birthdays.ts';
import type { DirectoryRow } from './directory.ts';
import type { MarginFacts } from './profile.ts';
import type { ScanMeta } from './scan.ts';
import type { OverviewAnswer } from './service.ts';
import { textsOf } from './texts.ts';
import type { CrmTexts } from './texts.ts';

/** Most rows of a personal list in a file: more than this is `503 STATS_TOO_HEAVY`, never cut. */
export const EXPORT_ROW_CAP = 50_000;

/** What builds a file: the language of the token, the clock and what the answer says about the read. */
export interface FileEnvironment {
  readonly lang: string;
  readonly now: () => number;
  readonly meta: ScanMeta;
}

type Kind = 'text' | 'count' | 'amount';

/** The cells of a file in a language. */
function cells(formatting: Formatting): {
  text: (value: string) => ReportCell;
  count: (value: number) => ReportCell;
  amount: (value: number | null) => ReportCell;
  percent: (value: number | null) => ReportCell;
  column: (label: string, kind: Kind) => ReportColumn;
} {
  const percent = new Intl.NumberFormat(formatting.lang, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return {
    text: (value) => ({ text: value, value: null, kind: 'text' }),
    count: (value) => ({ text: formatting.number('count', value), value, kind: 'count' }),
    amount: (value) => ({ text: value === null ? '' : formatting.number('amount', value), value, kind: 'amount' }),
    percent: (value) => ({ text: value === null ? '' : percent.format(value), value: null, kind: 'text' }),
    column: (label, kind) => ({ label, kind }),
  };
}

/** The header of a file: the period, the profiling window, the places and the time zone; never a filter value or a search term. */
function header(formatting: Formatting, texts: CrmTexts, meta: ScanMeta): ReportHeaderLine[] {
  const { dictionary } = formatting;
  const names = meta.places.map((place) => place.name ?? place.id);
  const shown = names.slice(0, MAX_HEADER_PLACES).join(', ');
  const rest = names.length - MAX_HEADER_PLACES;
  const lines: ReportHeaderLine[] = [
    { label: dictionary.period, value: `${formatting.date(meta.period.from)}–${formatting.date(meta.period.to)}` },
    { label: texts.windowLabel, value: texts.window(formatting.date(meta.window.from), formatting.date(meta.window.to), meta.window.months) },
    { label: dictionary.places, value: rest > 0 ? `${shown}, ${dictionary.andMore(rest)}` : shown },
    { label: dictionary.timezone, value: meta.timezone },
  ];
  return meta.dataSince === null ? lines : [...lines, { label: texts.since, value: formatting.date(meta.dataSince) }];
}

/** A report of sections. */
function report(title: string, env: FileEnvironment, formatting: Formatting, texts: CrmTexts, sections: ReportSection[]): ReportDocument {
  return { lang: env.lang, title, header: header(formatting, texts, env.meta), generated: generatedText(formatting, env.now(), env.meta.timezone), pageLabel: formatting.dictionary.page, sections };
}

const section = (title: string, columns: ReportColumn[], rows: ReportCell[][]): ReportSection => ({ title, columns, rows, totals: null, note: null, chart: null });

/**
 * The file of the directory: one row per customer that passed the filters, with the name, the status, the RFM segment, the facts of the window and the period and (with `stats:read`) the margin.
 * It never has an email, a phone number, a birth date or an id.
 *
 * @param rows The filtered rows.
 * @param env Language, clock and meta.
 * @returns The report.
 */
export function customersReport(rows: readonly DirectoryRow[], env: FileEnvironment): ReportDocument {
  const formatting = createFormatting(env.lang);
  const texts = textsOf(env.lang);
  const c = cells(formatting);
  // the rows of one answer all have a margin or none has
  const margin = rows[0]?.margin !== undefined;
  const columns = [
    ...(['name', 'status', 'segment'] as const).map((key) => c.column(texts.columns[key] as string, 'text')),
    ...(['visits', 'visitsInPeriod', 'sales'] as const).map((key) => c.column(texts.columns[key] as string, 'count')),
    ...(['revenue', 'revenueInPeriod', 'averageTicket', 'averagePerVisit'] as const).map((key) => c.column(texts.columns[key] as string, 'amount')),
    ...(['firstVisit', 'lastVisit'] as const).map((key) => c.column(texts.columns[key] as string, 'text')),
    c.column(texts.columns['daysSinceLastVisit'] as string, 'count'),
    ...(margin ? [c.column(texts.columns['margin'] as string, 'amount'), c.column(texts.columns['coverage'] as string, 'text')] : []),
  ];
  const body = rows.map((row) => [
    c.text(row.name ?? texts.noName),
    c.text(texts.status[row.status]),
    c.text(texts.segment[row.segment]),
    c.count(row.visits),
    c.count(row.visitsInPeriod),
    c.count(row.sales),
    c.amount(row.revenue),
    c.amount(row.revenueInPeriod),
    c.amount(row.averageTicket),
    c.amount(row.averagePerVisit),
    c.text(formatting.date(row.firstVisit)),
    c.text(formatting.date(row.lastVisit)),
    c.count(row.daysSinceLastVisit),
    ...(margin ? [c.amount((row.margin as MarginFacts).amount), c.percent((row.margin as MarginFacts).coverage)] : []),
  ]);
  return report(texts.customersTitle, env, formatting, texts, [section(texts.customersTitle, columns, body)]);
}

/**
 * The file of the birthdays: name, day and month (never the year) and the days to go.
 *
 * @param birthdays The list.
 * @param env Language, clock and meta.
 * @returns The report.
 */
export function birthdaysReport(birthdays: Birthdays, env: FileEnvironment): ReportDocument {
  const formatting = createFormatting(env.lang);
  const texts = textsOf(env.lang);
  const c = cells(formatting);
  const columns = [c.column(texts.columns['name'] as string, 'text'), c.column(texts.columns['day'] as string, 'text'), c.column(texts.columns['inDays'] as string, 'count')];
  const body = birthdays.items.map((item) => [c.text(item.name ?? texts.noName), c.text(`${String(item.day).padStart(2, '0')}/${String(item.month).padStart(2, '0')}`), c.count(item.inDays)]);
  return report(texts.birthdaysTitle, env, formatting, texts, [section(texts.birthdaysTitle, columns, body)]);
}

/**
 * The file of the overview: one sheet for each block (customers, frequency, concentration, RFM segments, cohorts, identification and, when present, loyalty).
 *
 * @param overview The answer.
 * @param env Language, clock and meta.
 * @returns The report.
 */
export function overviewReport(overview: OverviewAnswer, env: FileEnvironment): ReportDocument {
  const formatting = createFormatting(env.lang);
  const texts = textsOf(env.lang);
  const c = cells(formatting);
  const label = (key: string): string => texts.labels[key] as string;
  const col = (key: string): string => texts.columns[key] as string;
  const sections: ReportSection[] = [
    section(texts.sections['summary'] as string, [c.column(col('metric'), 'text'), c.column(col('customers'), 'count'), c.column(col('revenue'), 'amount')], [
      [c.text(label('active')), c.count(overview.customers.active), c.amount(null)],
      [c.text(label('new')), c.count(overview.customers.new.customers), c.amount(overview.customers.new.revenue)],
      [c.text(label('returning')), c.count(overview.customers.returning.customers), c.amount(overview.customers.returning.revenue)],
      [c.text(label('dormant')), c.count(overview.customers.dormant.customers), c.amount(null)],
      ...(overview.birthdays === null ? [] : [[c.text(label('birthdays')), c.count(overview.birthdays.count), c.amount(null)]]),
    ]),
    section(texts.sections['frequency'] as string, [c.column(col('bucket'), 'text'), c.column(col('customers'), 'count'), c.column(col('revenue'), 'amount'), c.column(col('share'), 'text')], overview.frequency.map((row) => [c.text(row.bucket), c.count(row.customers), c.amount(row.revenue), c.percent(row.share)])),
    section(texts.sections['concentration'] as string, [c.column(col('metric'), 'text'), c.column(col('customers'), 'count'), c.column(col('revenue'), 'amount'), c.column(col('share'), 'text')], [
      [c.text(label('top10')), c.count(overview.concentration.top10.customers), c.amount(overview.concentration.top10.revenue), c.percent(overview.concentration.top10.share)],
      [c.text(label('top10Percent')), c.count(overview.concentration.top10Percent.customers), c.amount(overview.concentration.top10Percent.revenue), c.percent(overview.concentration.top10Percent.share)],
    ]),
    section(texts.sections['rfm'] as string, [c.column(col('segment'), 'text'), c.column(col('customers'), 'count'), c.column(col('revenue'), 'amount'), c.column(col('share'), 'text')], overview.rfm.segments.map((row) => [c.text(texts.segment[row.segment]), c.count(row.customers), c.amount(row.revenue), c.percent(row.share)])),
    section(
      texts.sections['cohorts'] as string,
      [c.column(col('cohort'), 'text'), c.column(col('customers'), 'count'), ...[1, 3, 6, 12].flatMap((months) => [c.column(`${col('returned')} ${String(months)}`, 'count'), c.column(`${col('rate')} ${String(months)}`, 'text')])],
      overview.cohorts.map((cohort) => [c.text(cohort.month), c.count(cohort.customers), ...cohort.returns.flatMap((entry) => [c.count(entry.customers), c.percent(entry.rate)])]),
    ),
    section(
      texts.sections['identification'] as string,
      [c.column(col('month'), 'text'), c.column(col('salesCount'), 'count'), c.column(col('identified'), 'count'), c.column(col('salesShare'), 'text'), c.column(col('identifiedRevenue'), 'amount'), c.column(col('revenueShare'), 'text'), c.column(col('copies'), 'count')],
      overview.identification.months.map((row) => [c.text(row.month), c.count(row.sales), c.count(row.identifiedSales), c.percent(row.salesShare), c.amount(row.identifiedRevenue), c.percent(row.revenueShare), c.count(row.copiesWithoutId)]),
    ),
  ];
  if (overview.loyalty !== null) {
    sections.push(
      section(
        texts.sections['loyalty'] as string,
        [c.column(col('month'), 'text'), c.column(col('pointsEarned'), 'amount'), c.column(col('pointsUsed'), 'amount'), c.column(col('creditLoaded'), 'amount'), c.column(col('creditUsed'), 'amount')],
        overview.loyalty.months.map((row) => [c.text(row.month), c.amount(row.pointsEarned), c.amount(row.pointsUsed), c.amount(row.creditLoaded), c.amount(row.creditUsed)]),
      ),
    );
  }
  return report(texts.overviewTitle, env, formatting, texts, sections);
}
