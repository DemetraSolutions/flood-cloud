import type { RequestHandler } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import { activationsSheet } from './activations.csv.ts';
import type { DetailCsvQuery, DetailQuery, MonthParams, StatementCsvQuery, StatementParams, StatementQuery, StatsQuery, SummaryQuery, YearParams } from './activations.schemas.ts';
import type { ActivationsService } from './activations.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';

/** HTTP handlers of the activations. */
export interface ActivationsController {
  summary: RequestHandler;
  stats: RequestHandler;
  overview: RequestHandler;
  statement: RequestHandler;
  statementCsv: RequestHandler;
  statementXlsx: RequestHandler;
  detail: RequestHandler;
  detailCsv: RequestHandler;
  detailXlsx: RequestHandler;
  freezeBase: RequestHandler;
  unfreezeBase: RequestHandler;
  closeMonth: RequestHandler;
  reopenMonth: RequestHandler;
}

/** The name, without extension, of an exported statement: `attivazioni_<month>_<section>_<dealer>` (the dealer by id, never by name: a name is free text). */
export function statementBaseName(month: string, section: string, dealer: ObjectId | 'none'): string {
  return `attivazioni_${month}_${section}_${dealer === 'none' ? 'none' : dealer.toHexString()}`;
}

/** The name of the exported CSV of a statement: {@link statementBaseName} and `.csv`. */
export function csvFileName(month: string, section: string, dealer: ObjectId | 'none'): string {
  return `${statementBaseName(month, section, dealer)}.csv`;
}

/** The name, without extension, of the exported detail: `attivazioni-dettaglio_<from>_<to>`, or `attivazioni-dettaglio_inizio_<to>` when the query had no `from`. */
export function detailBaseName(from: string | undefined, to: string): string {
  return `attivazioni-dettaglio_${from ?? 'inizio'}_${to}`;
}

/** The name of the exported CSV of the detail: {@link detailBaseName} and `.csv`. */
export function detailFileName(from: string | undefined, to: string): string {
  return `${detailBaseName(from, to)}.csv`;
}

/**
 * Translates HTTP into {@link ActivationsService} calls. The CSV and the XLSX of a view are two renderings of one table, read, checked (perimeter and size) before the first byte and streamed through `pipeline`, which honours the backpressure of the connection. At most one export
 * (of either format) runs at a time for a user (in this process): another is `429 RATE_LIMITED`; the whole export is limited to the time of the other exports.
 *
 * @param service The service.
 * @param exportTimeoutMs Longest an export may take (tests lower it).
 */
export function createActivationsController(service: ActivationsService, exportTimeoutMs = EXPORT_TIMEOUT_MS): ActivationsController {
  /** Runs an export if the user has none running (in this process): another is `429`. */
  const exclusive = createOnePerUser();
  return {
    summary: async (_req, res) => {
      const { rows, ...rest } = await service.summary(res.locals.auth!, inputOf<SummaryQuery>(res, 'query'));
      // The rows are the data; the totals and the renewal base are siblings of it.
      res.status(200).json({ data: rows, ...rest });
    },
    stats: async (_req, res) => {
      sendData(res, await service.stats(res.locals.auth!, inputOf<StatsQuery>(res, 'query')));
    },
    overview: async (_req, res) => {
      sendData(res, await service.overview(res.locals.auth!, inputOf<StatsQuery>(res, 'query')));
    },
    statement: async (_req, res) => {
      const { page, lines, totals, ...rest } = await service.statementPage(res.locals.auth!, inputOf<StatementParams>(res, 'params').dealerId, inputOf<StatementQuery>(res, 'query'));
      // The lines are the data; the totals (of the whole section, with `amountCents` and `projection12Cents` for both sections) and the prices are siblings of it.
      const view = 'instalmentCents' in totals ? { ...totals, amountCents: totals.instalmentCents, projection12Cents: totals.annualCents } : totals;
      res.status(200).json({ data: lines, page: { limit: page.limit, next: page.next }, totals: view, ...rest });
    },
    statementCsv: statementExport('csv'),
    statementXlsx: statementExport('xlsx'),
    detail: async (_req, res) => {
      const { page, lines, ...rest } = await service.detailPage(res.locals.auth!, inputOf<DetailQuery>(res, 'query'));
      res.status(200).json({ data: lines, page: { limit: page.limit, next: page.next }, ...rest });
    },
    detailCsv: detailExport('csv'),
    detailXlsx: detailExport('xlsx'),
    freezeBase: async (req, res) => {
      sendData(res, await service.freezeBase(res.locals.auth!, inputOf<YearParams>(res, 'params'), clientContextOf(req, res)));
    },
    unfreezeBase: async (req, res) => {
      await service.unfreezeBase(res.locals.auth!, inputOf<YearParams>(res, 'params'), clientContextOf(req, res));
      res.status(204).end();
    },
    closeMonth: async (req, res) => {
      sendData(res, await service.closeMonth(res.locals.auth!, inputOf<MonthParams>(res, 'params'), clientContextOf(req, res)));
    },
    reopenMonth: async (req, res) => {
      await service.reopenMonth(res.locals.auth!, inputOf<MonthParams>(res, 'params'), clientContextOf(req, res));
      res.status(204).end();
    },
  };

  /** The export of a statement in a format: the same read, perimeter, size limit, gate and time limit for both. */
  function statementExport(format: ExportFormat): RequestHandler {
    return (_req, res) => exclusive(res, async () => {
      const { dealerId } = inputOf<StatementParams>(res, 'params');
      const query = inputOf<StatementCsvQuery>(res, 'query');
      const statement = await service.statement(res.locals.auth!, dealerId, query);
      const entries = statement.lines.map((line) => ({ dealerName: statement.dealer.name, line }));
      await sendExport(res, format, statementBaseName(query.month, query.section, dealerId), [activationsSheet('Prospetto', entries)], exportTimeoutMs);
    });
  }

  /** The export of the detail view in a format, with the same guarantees as {@link statementExport}. */
  function detailExport(format: ExportFormat): RequestHandler {
    return (_req, res) => exclusive(res, async () => {
      const query = inputOf<DetailCsvQuery>(res, 'query');
      const detail = await service.detail(res.locals.auth!, query);
      const entries = detail.entries.map((entry) => ({ dealerName: entry.dealer.name, line: entry.line }));
      await sendExport(res, format, detailBaseName(query.from, query.to), [activationsSheet('Dettaglio', entries)], exportTimeoutMs);
    });
  }
}
