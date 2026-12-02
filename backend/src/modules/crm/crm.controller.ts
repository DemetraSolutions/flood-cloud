import type { RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { STATS_STALL_MS, relayTo } from '../stats/stats.controller.ts';
import type { CrmExportResource, CrmResource } from './crm.resources.ts';
import type { CrmExportBody, CrmQueryBody } from './crm.schemas.ts';
import type { CrmContext, CrmService } from './crm.service.ts';

/** The handlers of one resource of the CRM: the query and its stream. */
export interface CrmQueryHandlers {
  query: RequestHandler;
  /** The streamed query: NDJSON lines, `progress` first, one final `result` or `error`. */
  queryStream: RequestHandler;
}

/** The handlers of a resource that can also be exported: the file (CSV, XLSX or PDF) and its stream. */
export interface CrmExportHandlers extends CrmQueryHandlers {
  export: RequestHandler;
  /** The streamed export: NDJSON lines, `progress` first, one final `file` or `error`. */
  exportStream: RequestHandler;
}

/** HTTP handlers of the CRM routes. */
export interface CrmController {
  customers: CrmExportHandlers;
  customer: CrmQueryHandlers;
  overview: CrmExportHandlers;
  birthdays: CrmExportHandlers;
}

/** The name of the file of each export: fixed, with nothing of the request in it (no search term, name, id or date). */
export const CRM_EXPORT_FILE_BASES: Readonly<Record<CrmExportResource, string>> = Object.freeze({ customers: 'crm-customers', overview: 'crm-overview', birthdays: 'crm-birthdays' });

/** The name of the file of an export: the fixed base and the extension of the format (`crm-customers.csv`, `crm-customers.xlsx`). */
const fileNameOf = (resource: CrmExportResource, format: string): string => `${CRM_EXPORT_FILE_BASES[resource]}.${format}`;

/** An abort signal that fires when the client closes its connection before the answer is sent. */
const leaving = (res: Response): AbortSignal => {
  const gone = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) {
      gone.abort();
    }
  });
  return gone.signal;
};

/**
 * What a request to the CRM needs besides its body: the abort signal of the client, the credential of the session (asked again before the answer goes out) and the client context.
 *
 * @param req The request.
 * @param res The response (the session of the request is in its locals).
 */
export const crmContextOf = (req: Parameters<RequestHandler>[0], res: Response): CrmContext => ({ signal: leaving(res), credential: { kind: 'session', id: res.locals.sessionId! }, client: clientContextOf(req, res) });

/**
 * Translates HTTP into {@link CrmService} calls. The call to the statistics service is aborted when the client closes its connection before the answer is sent. Every answer is `no-store` (the default of the API) and nothing of a body or an answer is logged.
 *
 * @param service The service of the CRM.
 * @param logger Where a stream cut because the client did not read is reported.
 * @param stallMs Time a client may take to read before its stream is cut (a test shortens it).
 */
export function createCrmController(service: CrmService, logger: Logger, stallMs: number = STATS_STALL_MS): CrmController {
  const onStalled = (): void => logger.warn('a CRM stream was cut: the client did not read it', { stallMs });
  const queryHandlers = (resource: CrmResource): CrmQueryHandlers => ({
    query: async (req, res) => {
      sendData(res, await service.query(res.locals.auth!, res.locals.groupAccess!, resource, inputOf<CrmQueryBody>(res, 'body'), crmContextOf(req, res)));
    },
    queryStream: async (req, res) => {
      await service.queryStream(res.locals.auth!, res.locals.groupAccess!, resource, inputOf<CrmQueryBody>(res, 'body'), crmContextOf(req, res), relayTo(res, { stallMs, onStalled }));
    },
  });
  const exportHandlers = (resource: CrmExportResource): CrmExportHandlers => ({
    ...queryHandlers(resource),
    export: async (req, res) => {
      const body = inputOf<CrmExportBody>(res, 'body');
      const file = await service.export(res.locals.auth!, res.locals.groupAccess!, resource, body, crmContextOf(req, res));
      res
        .status(200)
        .set({
          'Content-Type': file.contentType,
          'Content-Length': String(file.body.byteLength),
          'Content-Disposition': `attachment; filename="${fileNameOf(resource, body.format)}"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(file.body);
    },
    exportStream: async (req, res) => {
      const body = inputOf<CrmExportBody>(res, 'body');
      await service.exportStream(res.locals.auth!, res.locals.groupAccess!, resource, body, crmContextOf(req, res), relayTo(res, { headers: { 'Content-Disposition': `attachment; filename="${fileNameOf(resource, body.format)}"` }, stallMs, onStalled }));
    },
  });
  return { customers: exportHandlers('customers'), customer: queryHandlers('customer'), overview: exportHandlers('overview'), birthdays: exportHandlers('birthdays') };
}
