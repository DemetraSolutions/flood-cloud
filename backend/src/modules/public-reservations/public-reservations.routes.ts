import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import { object } from '../../shared/validation/schema.ts';
import type { PublicReservationsController } from './public-reservations.controller.ts';
import type { PublicReservation } from './public-reservations.mapper.ts';
import { PUBLIC_RESERVATION_BODY_LIMIT, PUBLIC_RESERVATION_CANCEL_BODY_LIMIT, optionalCancelBody, patchReservationBody, publicReservationBody, publicReservationParams, publicReservationSettingsParams, publicReservationsQuery } from './public-reservations.schemas.ts';

/**
 * The table reservation routes of the public API (`/public/v1`, `doc/Public-API.md`), all for an integration with a public API key and on the group of the key. The description of the reservation settings of a place needs `places:read`; the reads of the reservations the key made
 * (one, a page) need `tableReservations:read`; the creation, the change and the cancellation need `tableReservations:write`. The creation is idempotent (`Idempotency-Key`, bound to the key), the change needs the `ETag` the last answer sent (`If-Match`), and the three writes share the
 * budget of the writes of reservations per key, which runs before the body is read.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param writeLimit The rate limit of the writes of reservations per key.
 * @returns The route definitions to mount on `/public/v1`.
 */
export function createPublicReservationsRoutes(controller: PublicReservationsController, idempotency: IdempotencyStore, writeLimit: RateLimitRule): RouteDefinition[] {
  const places = { kind: 'apiKey' as const, permission: 'places:read' as const, group: true as const };
  const read = { kind: 'apiKey' as const, permission: 'tableReservations:read' as const, group: true as const };
  const write = { kind: 'apiKey' as const, permission: 'tableReservations:write' as const, group: true as const };
  const limited = [writeLimit];
  return [
    defineRoute({ method: 'GET', path: '/places/:placeId/reservation-settings', auth: places, middleware: [validateParams(publicReservationSettingsParams), validateQuery(object({}))], handler: controller.getSettings }),
    defineRoute({
      method: 'POST',
      path: '/table-reservations',
      auth: write,
      rateLimit: limited,
      bodyLimit: PUBLIC_RESERVATION_BODY_LIMIT,
      middleware: [validateBody(publicReservationBody)],
      handler: idempotent(idempotency, controller.createReservation, { reread: { keep: (body) => (body as { data: PublicReservation }).data.id, replay: controller.replayReservation } }),
    }),
    defineRoute({ method: 'GET', path: '/table-reservations', auth: read, middleware: [validateQuery(publicReservationsQuery)], handler: controller.listReservations }),
    defineRoute({ method: 'GET', path: '/table-reservations/:reservationId', auth: read, middleware: [validateParams(publicReservationParams), validateQuery(object({}))], handler: controller.getReservation }),
    defineRoute({ method: 'PATCH', path: '/table-reservations/:reservationId', auth: write, rateLimit: limited, bodyLimit: PUBLIC_RESERVATION_BODY_LIMIT, middleware: [validateParams(publicReservationParams), requireIfMatch, validateBody(patchReservationBody)], handler: controller.updateReservation }),
    defineRoute({ method: 'POST', path: '/table-reservations/:reservationId/cancellation', auth: write, rateLimit: limited, bodyLimit: PUBLIC_RESERVATION_CANCEL_BODY_LIMIT, middleware: [validateParams(publicReservationParams), optionalCancelBody], handler: controller.cancelReservation }),
  ];
}
