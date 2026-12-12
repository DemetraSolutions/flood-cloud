import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { entityTag } from '../../shared/http/if-match.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { AvailabilityBody, CreateAppointmentBody, CreateEventBody, EventsQuery, OptionsQuery, PatchAppointmentBody, PatchEventBody } from './calendar.schemas.ts';
import type { CalendarService, EventResult } from './calendar.service.ts';

/** HTTP handlers of the routes of the calendar. */
export interface CalendarController {
  listEvents: RequestHandler;
  getEvent: RequestHandler;
  options: RequestHandler;
  availability: RequestHandler;
  createAppointment: RequestHandler;
  updateAppointment: RequestHandler;
  createEvent: RequestHandler;
  updateEvent: RequestHandler;
  removeEvent: RequestHandler;
}

const idOf = (res: Response): ObjectId => inputOf<{ eventId: ObjectId }>(res, 'params').eventId;

/** The event in the `{ data }` envelope with the `ETag` of its version. */
function sendEvent(res: Response, result: EventResult, status = 200): void {
  res.setHeader('ETag', entityTag(result.version));
  sendData(res, result.entity, status);
}

/**
 * Translates HTTP into {@link CalendarService} calls. Every response that carries an event or a booking has its `ETag`, which is the `If-Match` of the next change or of the deletion; a creation points at the event with `Location`.
 *
 * @param service The service of the calendar.
 */
export function createCalendarController(service: CalendarService): CalendarController {
  const created = async (req: Parameters<RequestHandler>[0], res: Response, result: EventResult): Promise<void> => {
    // Both creations answer with the link of the event, whichever of the two routes made it.
    res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/(?:appointments|events)\/?$/, '/events')}/${result.entity.id}`);
    sendEvent(res, result, 201);
  };
  return {
    listEvents: async (_req, res) => {
      sendData(res, await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<EventsQuery>(res, 'query')));
    },
    getEvent: async (_req, res) => {
      sendEvent(res, await service.get(res.locals.auth!, res.locals.groupAccess!, idOf(res)));
    },
    options: async (_req, res) => {
      sendData(res, await service.options(res.locals.auth!, res.locals.groupAccess!, inputOf<OptionsQuery>(res, 'query')));
    },
    availability: async (_req, res) => {
      sendData(res, await service.availability(res.locals.auth!, res.locals.groupAccess!, inputOf<AvailabilityBody>(res, 'body')));
    },
    createAppointment: async (req, res) => {
      await created(req, res, await service.createAppointment(res.locals.auth!, res.locals.groupAccess!, inputOf<CreateAppointmentBody>(res, 'body'), clientContextOf(req, res)));
    },
    updateAppointment: async (req, res) => {
      sendEvent(res, await service.updateAppointment(res.locals.auth!, res.locals.groupAccess!, idOf(res), res.locals.ifMatch!, inputOf<PatchAppointmentBody>(res, 'body'), clientContextOf(req, res)));
    },
    createEvent: async (req, res) => {
      await created(req, res, await service.createEvent(res.locals.auth!, res.locals.groupAccess!, inputOf<CreateEventBody>(res, 'body'), clientContextOf(req, res)));
    },
    updateEvent: async (req, res) => {
      sendEvent(res, await service.updateEvent(res.locals.auth!, res.locals.groupAccess!, idOf(res), res.locals.ifMatch!, inputOf<PatchEventBody>(res, 'body'), clientContextOf(req, res)));
    },
    removeEvent: async (req, res) => {
      await service.remove(res.locals.auth!, res.locals.groupAccess!, idOf(res), res.locals.ifMatch!, clientContextOf(req, res));
      res.status(204).end();
    },
  };
}
