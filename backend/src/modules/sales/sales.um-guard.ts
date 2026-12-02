import type { RequestHandler, Response } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { isUmActive } from '../../shared/security/um-elevation.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { SaleQuery } from './sales.schemas.ts';

/**
 * The sales that are not fiscal (`sType`) are reachable from the backoffice only with the UM elevation of the session (decision of 2026-11-30). The `nonFiscal=include` signal (or `nonFiscal: true` in the body of a creation) is still how the
 * client asks for them, but the signal alone is no longer enough: a session without a valid elevation (never granted, expired, or granted to another session of the same user) is refused. The store key and the public API do not use this guard.
 *
 * - `refuse`: the request is refused with `403 UM_REQUIRED` (lists, summaries and every write).
 * - `ignore`: the signal is dropped, as if it was not sent (the detail: a sale that is not fiscal is `404`, as without the signal).
 */
export type UmGuardMode = 'refuse' | 'ignore';

/**
 * Guards the `nonFiscal` signal of the validated query of a route of the backoffice. Mount it after `validateQuery`.
 *
 * @param now Clock in epoch milliseconds.
 * @param mode What to do with the signal when the elevation is not active.
 * @returns The middleware.
 * @throws {AppError} `UM_REQUIRED` (mode `refuse`) when the query asks `nonFiscal=include` and the session has no active UM elevation.
 */
export function guardNonFiscalQuery(now: () => number, mode: UmGuardMode): RequestHandler {
  return (_req, res, next) => {
    const query = inputOf<SaleQuery>(res, 'query');
    if (query.nonFiscal === 'include' && !isUmActive(res.locals.statsUmUntil, now())) {
      if (mode === 'refuse') {
        throw new AppError('UM_REQUIRED');
      }
      res.locals.input = { ...res.locals.input, query: { ...query, nonFiscal: 'exclude' } };
    }
    next();
  };
}

/**
 * Guards the creation of a sale of the backoffice: a body that makes the sale not fiscal (`nonFiscal: true`) needs the UM elevation of the session. Mount it after `validateBody`.
 *
 * @param now Clock in epoch milliseconds.
 * @returns The middleware.
 * @throws {AppError} `UM_REQUIRED` when the body asks for a sale that is not fiscal and the session has no active UM elevation.
 */
export function guardNonFiscalBody(now: () => number): RequestHandler {
  return (_req, res, next) => {
    const body = inputOf<{ readonly nonFiscal?: boolean | undefined }>(res, 'body');
    if (body.nonFiscal === true && !isUmActive(res.locals.statsUmUntil, now())) {
      throw new AppError('UM_REQUIRED');
    }
    next();
  };
}

/**
 * Whether the request may reach the sales that are not fiscal: `include` while the session of the request has the UM elevation, `exclude` otherwise. For the handlers that do not take the `nonFiscal` signal but may meet such a sale (the
 * creation of a sale with the key of an existing one).
 *
 * @param res The response, whose locals hold the elevation of the session (`statsUmUntil`).
 * @param now Clock in epoch milliseconds.
 * @returns The mode of the request.
 */
export function umModeOf(res: Response, now: () => number): 'exclude' | 'include' {
  return isUmActive(res.locals.statsUmUntil, now()) ? 'include' : 'exclude';
}
