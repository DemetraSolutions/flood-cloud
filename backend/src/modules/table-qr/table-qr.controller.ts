import type { RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { PlaceParams, ResolutionBody, RotationBody, TableParams, TablesQuery } from './table-qr.schemas.ts';
import type { TableQrResolver } from './table-qr.resolver.ts';
import type { TableQrService } from './table-qr.service.ts';

/** HTTP handlers of the QR codes of the tables: the backoffice (`/v1/groups/{g}/places/{p}/table-qr`), the till (`/v1/store-context/table-qr`) and the resolution of a code . */
export interface TableQrController {
  createKey: RequestHandler;
  rotateKey: RequestHandler;
  listTables: RequestHandler;
  regenerateTable: RequestHandler;
  storeTableQr: RequestHandler;
  storeCreateKey: RequestHandler;
}

/** The HTTP handler of the resolution of a code on the partner surface. */
export interface TableQrResolutionController {
  resolve: RequestHandler;
}

const noStore = (res: Response): void => {
  res.setHeader('Cache-Control', 'no-store');
};

/** The answer of a page: the object of the state and the tables, with the cursor of the next page beside it (the same envelope of the lists, with the state of the key in `data`). */
const sendTables = (res: Response, data: Record<string, unknown>, page: { readonly limit: number; readonly next: string | null }): void => {
  res.status(200).json({ data, page: { limit: page.limit, next: page.next } });
};

/**
 * Translates HTTP into {@link TableQrService} and {@link TableQrResolver} calls. Every answer that carries a code, a URL, a secret or what a code resolves to is `Cache-Control: no-store` (the partner surface already is, the others are set here); no answer holds the identifier
 * or the secret of the key but the one for the till, which holds the derived key `K_dyn` (never `K`) and is never compressed (its route says so).
 *
 * @param service The service of the backoffice and of the till.
 */
export function createTableQrController(service: TableQrService): TableQrController {
  return {
    createKey: async (req, res) => {
      const { created, ...state } = await service.createKey(res.locals.auth!, res.locals.groupAccess!, inputOf<PlaceParams>(res, 'params').placeId, clientContextOf(req, res));
      sendData(res, state, created ? 201 : 200);
    },
    rotateKey: async (req, res) => {
      sendData(res, await service.rotateKey(res.locals.auth!, res.locals.groupAccess!, inputOf<PlaceParams>(res, 'params').placeId, inputOf<RotationBody>(res, 'body').password, clientContextOf(req, res)));
    },
    listTables: async (_req, res) => {
      noStore(res);
      const { page, ...data } = await service.listTables(res.locals.auth!, res.locals.groupAccess!, inputOf<PlaceParams>(res, 'params').placeId, inputOf<TablesQuery>(res, 'query'));
      sendTables(res, data, page);
    },
    regenerateTable: async (req, res) => {
      noStore(res);
      const { placeId, tableId } = inputOf<TableParams>(res, 'params');
      sendData(res, await service.regenerateTable(res.locals.auth!, res.locals.groupAccess!, placeId, tableId, clientContextOf(req, res)));
    },
    storeTableQr: async (req, res) => {
      noStore(res);
      const result = await service.storeTableQr(res.locals.store!, res.locals.groupAccess!, inputOf<TablesQuery>(res, 'query'), clientContextOf(req, res));
      if (result.mode === 'static') {
        const { page, ...data } = result;
        sendTables(res, data, page);
      } else {
        sendData(res, result);
      }
    },
    storeCreateKey: async (req, res) => {
      noStore(res);
      const { created, ...data } = await service.storeCreateKey(res.locals.store!, res.locals.groupAccess!, clientContextOf(req, res));
      sendData(res, data, created ? 201 : 200);
    },
  };
}

/**
 * Translates the partner request into a {@link TableQrResolver} call. The answer is `Cache-Control: no-store`: what a code resolves to is valid now and nowhere else.
 *
 * @param resolver The resolution of a code for the integrators.
 */
export function createTableQrResolutionController(resolver: TableQrResolver): TableQrResolutionController {
  return {
    resolve: async (_req, res) => {
      noStore(res);
      sendData(res, await resolver.resolve(res.locals.integrator!, inputOf<ResolutionBody>(res, 'body').code));
    },
  };
}
