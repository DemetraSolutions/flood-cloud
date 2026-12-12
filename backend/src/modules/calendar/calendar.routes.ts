import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { CalendarController } from './calendar.controller.ts';
import { CALENDAR_BODY_LIMIT, availabilityBody, createAppointmentBody, createEventBody, eventParams, eventsQuery, optionsQuery, patchAppointmentBody, patchEventBody } from './calendar.schemas.ts';

/** The URL segment of the calendar under `/groups/{groupId}`. */
export const CALENDAR_SEGMENT = 'calendar';

/**
 * The routes of the calendar and of the appointments: reads need `calendar:read`, writes `calendar:write`, always inside the places of the caller's perimeter and only in a group with the `appointments` module on (`403 FEATURE_DISABLED`). Creations are
 * idempotent (`Idempotency-Key`), the changes of an event or a booking and the deletion need `If-Match`. Not open to a store key (the default) and not part of the public surface. On top of the global per-user limit, the computation of the free slots counts against
 * `calendarAvailabilityPerUser` and every write against `calendarWritePerUser`, both before the body is read.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules: the free slots and the writes have a counter of their own.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createCalendarRoutes(controller: CalendarController, rules: Pick<RateLimitRules, 'calendarAvailabilityPerUser' | 'calendarWritePerUser'>, idempotency: IdempotencyStore): RouteDefinition[] {
  const base = `/groups/:groupId/${CALENDAR_SEGMENT}`;
  const events = `${base}/events`;
  const event = `${events}/:eventId`;
  const appointment = `${base}/appointments/:eventId`;
  const auth = (permission: 'calendar:read' | 'calendar:write') => ({ kind: 'user' as const, permission, group: true, feature: 'appointments' as const });
  const write = [rules.calendarWritePerUser];
  return [
    defineRoute({ method: 'GET', path: events, auth: auth('calendar:read'), middleware: [validateQuery(eventsQuery)], handler: controller.listEvents }),
    defineRoute({ method: 'GET', path: event, auth: auth('calendar:read'), middleware: [validateParams(eventParams)], handler: controller.getEvent }),
    defineRoute({ method: 'GET', path: `${base}/options`, auth: auth('calendar:read'), middleware: [validateQuery(optionsQuery)], handler: controller.options }),
    defineRoute({ method: 'POST', path: `${base}/availability`, auth: auth('calendar:read'), rateLimit: [rules.calendarAvailabilityPerUser], bodyLimit: CALENDAR_BODY_LIMIT, middleware: [validateBody(availabilityBody)], handler: controller.availability }),
    defineRoute({ method: 'POST', path: `${base}/appointments`, auth: auth('calendar:write'), rateLimit: write, bodyLimit: CALENDAR_BODY_LIMIT, middleware: [validateBody(createAppointmentBody)], handler: idempotent(idempotency, controller.createAppointment) }),
    defineRoute({ method: 'PATCH', path: appointment, auth: auth('calendar:write'), rateLimit: write, bodyLimit: CALENDAR_BODY_LIMIT, middleware: [validateParams(eventParams), requireIfMatch, validateBody(patchAppointmentBody)], handler: controller.updateAppointment }),
    defineRoute({ method: 'POST', path: events, auth: auth('calendar:write'), rateLimit: write, bodyLimit: CALENDAR_BODY_LIMIT, middleware: [validateBody(createEventBody)], handler: idempotent(idempotency, controller.createEvent) }),
    defineRoute({ method: 'PATCH', path: event, auth: auth('calendar:write'), rateLimit: write, bodyLimit: CALENDAR_BODY_LIMIT, middleware: [validateParams(eventParams), requireIfMatch, validateBody(patchEventBody)], handler: controller.updateEvent }),
    defineRoute({ method: 'DELETE', path: event, auth: auth('calendar:write'), rateLimit: write, middleware: [validateParams(eventParams), requireIfMatch], handler: controller.removeEvent }),
  ];
}
