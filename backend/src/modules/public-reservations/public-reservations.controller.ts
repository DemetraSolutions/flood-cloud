import type { Request, RequestHandler, Response } from 'express';
import { ObjectId } from 'mongodb';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { PublicReservation } from './public-reservations.mapper.ts';
import type { PatchReservationBody, PublicReservationBody, PublicReservationsQuery } from './public-reservations.schemas.ts';
import type { PublicReservationsService, ReservationResult } from './public-reservations.service.ts';

/** HTTP handlers of the table reservation routes of the public API. */
export interface PublicReservationsController {
  getSettings: RequestHandler;
  createReservation: RequestHandler;
  /** Answers a repeated creation: the reservation as it is now, with the perimeter the key has now. */
  replayReservation: (reservationId: unknown, req: Request, res: Response) => Promise<void>;
  getReservation: RequestHandler;
  listReservations: RequestHandler;
  updateReservation: RequestHandler;
  cancelReservation: RequestHandler;
}

const paramOf = (res: Response, name: string): ObjectId => inputOf<Record<string, ObjectId>>(res, 'params')[name]!;

/** Sends a reservation with its `ETag`, which the next change must send in `If-Match`. */
function sendReservation(res: Response, result: ReservationResult, status = 200, view: (reservation: PublicReservation) => unknown = (reservation) => reservation): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('ETag', result.etag);
  sendData(res, view(result.reservation), status);
}

/**
 * Translates HTTP into {@link PublicReservationsService} calls. The key and the group access come from the locals set by the authentication and the route builder, never from the request. A reservation is never cached (`Cache-Control: no-store`): its state changes under the
 * integrator.
 *
 * @param service The reservations service of the public API.
 */
export function createPublicReservationsController(service: PublicReservationsService): PublicReservationsController {
  const key = (res: Response) => res.locals.apiKey!;
  const access = (res: Response) => res.locals.groupAccess!;
  /** The view of a change: the whole reservation for a key that may read, the outcome alone for one that may not. */
  const outcomeOf = (res: Response): ((reservation: PublicReservation) => unknown) =>
    key(res).permissions.has('tableReservations:read') ? (reservation) => reservation : ({ id, status, canceledBy, updatedAt }) => ({ id, status, canceledBy, updatedAt });
  return {
    getSettings: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.settings(key(res), access(res), paramOf(res, 'placeId')));
    },
    createReservation: async (req, res) => {
      const created = await service.create(key(res), access(res), inputOf<PublicReservationBody>(res, 'body'));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${created.reservation.id!}`);
      sendReservation(res, created, 201);
    },
    replayReservation: async (reservationId, _req, res) => {
      // The store may have rewritten the guest and the notes since the creation: a key that may not read gets the outcome, as for a change.
      sendReservation(res, await service.get(key(res), access(res), ObjectId.createFromHexString(reservationId as string)), 201, outcomeOf(res));
    },
    getReservation: async (_req, res) => {
      sendReservation(res, await service.get(key(res), access(res), paramOf(res, 'reservationId')));
    },
    listReservations: async (_req, res) => {
      const { items, page } = await service.list(key(res), access(res), inputOf<PublicReservationsQuery>(res, 'query'));
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, items, page);
    },
    updateReservation: async (_req, res) => {
      const result = await service.update(key(res), access(res), paramOf(res, 'reservationId'), res.locals.ifMatch!, inputOf<PatchReservationBody>(res, 'body'));
      // `tableReservations:write` does not include `tableReservations:read`: a key that may not read gets the outcome, never the guest.
      sendReservation(res, result, 200, outcomeOf(res));
    },
    cancelReservation: async (_req, res) => {
      sendReservation(res, await service.cancel(key(res), access(res), paramOf(res, 'reservationId')), 200, outcomeOf(res));
    },
  };
}
