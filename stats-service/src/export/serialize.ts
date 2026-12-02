import { createFormatting } from './format.ts';
import type { CellKind, ReportChart, ReportDocument, ReportSection } from './model.ts';

/** A chart without its function: the kind of its values says how to rebuild it. */
export type SerializedChart = Omit<ReportChart, 'format'>;

/** A section whose chart is serializable. */
export type SerializedSection = Omit<ReportSection, 'chart'> & { readonly chart: SerializedChart | null };

/** A report as plain data: it crosses to a worker thread, which rebuilds the formatters from `lang` with the same code. */
export type SerializedReport = Omit<ReportDocument, 'pageLabel' | 'sections'> & { readonly sections: readonly SerializedSection[] };

/**
 * The plain-data form of a report: the page label and the chart formatters (functions) are left out, everything else is kept.
 *
 * @param doc The report.
 * @returns A report that can be sent to a worker thread.
 */
export function serializeReport(doc: ReportDocument): SerializedReport {
  const { pageLabel: _pageLabel, sections, ...rest } = doc;
  return {
    ...rest,
    sections: sections.map(({ chart, ...section }) => ({ ...section, chart: chart === null ? null : { kind: chart.kind, categories: chart.categories, series: chart.series, stacked: chart.stacked, valueKind: chart.valueKind } })),
  };
}

/**
 * The inverse of {@link serializeReport}: rebuilds the page label and the chart formatters from the language and the kind of values.
 *
 * @param data A serialized report.
 * @returns The report.
 */
export function reviveReport(data: SerializedReport): ReportDocument {
  const formatting = createFormatting(data.lang);
  const format = (kind: Exclude<CellKind, 'text'>) => (value: number) => formatting.number(kind, value);
  return {
    ...data,
    pageLabel: formatting.dictionary.page,
    sections: data.sections.map((section) => ({ ...section, chart: section.chart === null ? null : { ...section.chart, format: format(section.chart.valueKind) } })),
  };
}
