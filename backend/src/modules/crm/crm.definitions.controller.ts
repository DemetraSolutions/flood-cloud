import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { entityTag } from '../../shared/http/if-match.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { STATS_STALL_MS, relayTo } from '../stats/stats.controller.ts';
import { crmContextOf } from './crm.controller.ts';
import type { CrmAssignmentsService } from './crm.assignments.service.ts';
import type { CrmDefinitionsService, Versioned } from './crm.definitions.service.ts';
import type { CreateSegmentBody, CreateTagBody, CustomerTagsBody, CustomersTagsBody, PatchSegmentBody, PatchTagBody, PreviewSegmentBody, PreviewTagBody } from './crm.definitions.schemas.ts';

/** The handlers of the definitions of the CRM (tags and segments), the manual tagging and the catalog of the conditions. */
export interface CrmDefinitionsController {
  ruleCatalog: RequestHandler;
  listTags: RequestHandler;
  getTag: RequestHandler;
  createTag: RequestHandler;
  updateTag: RequestHandler;
  deleteTag: RequestHandler;
  tagLibrary: RequestHandler;
  previewTag: RequestHandler;
  previewTagStream: RequestHandler;
  listSegments: RequestHandler;
  getSegment: RequestHandler;
  createSegment: RequestHandler;
  updateSegment: RequestHandler;
  deleteSegment: RequestHandler;
  segmentLibrary: RequestHandler;
  previewSegment: RequestHandler;
  previewSegmentStream: RequestHandler;
  tagCustomer: RequestHandler;
  tagCustomers: RequestHandler;
}

/** The entity in the `{ data }` envelope with the `ETag` of its version. */
function sendVersioned<T>(res: Response, result: Versioned<T>, status = 200): void {
  res.setHeader('ETag', entityTag(result.version));
  sendData(res, result.entity, status);
}

const tagIdOf = (res: Response): ObjectId => inputOf<{ tagId: ObjectId }>(res, 'params').tagId;
const segmentIdOf = (res: Response): ObjectId => inputOf<{ segmentId: ObjectId }>(res, 'params').segmentId;

/**
 * Translates HTTP into the calls of the definitions and of the manual tagging. Every tag and segment carries its `ETag`, which is the `If-Match` of the next write. The previews are `no-store` like every answer, and nothing of a body is logged.
 *
 * @param definitions The service of the tags and the segments.
 * @param assignments The service of the manual tagging.
 * @param logger Where a stream cut because the client did not read is reported.
 * @param stallMs Time a client may take to read before its stream is cut (a test shortens it).
 */
export function createCrmDefinitionsController(definitions: CrmDefinitionsService, assignments: CrmAssignmentsService, logger: Logger, stallMs: number = STATS_STALL_MS): CrmDefinitionsController {
  const onStalled = (): void => logger.warn('a CRM stream was cut: the client did not read it', { stallMs });
  const created = (req: Parameters<RequestHandler>[0], res: Response, result: Versioned<{ id: string }>): void => {
    // The base path is the one the request came in on, so the link is always the right surface.
    res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${result.entity.id}`);
    sendVersioned(res, result, 201);
  };
  return {
    ruleCatalog: async (_req, res) => {
      sendData(res, await definitions.ruleCatalog(res.locals.auth!, res.locals.groupAccess!));
    },
    listTags: async (_req, res) => {
      sendData(res, await definitions.listTags(res.locals.auth!, res.locals.groupAccess!));
    },
    getTag: async (_req, res) => {
      sendVersioned(res, await definitions.getTag(res.locals.auth!, res.locals.groupAccess!, tagIdOf(res)));
    },
    createTag: async (req, res) => {
      created(req, res, await definitions.createTag(res.locals.auth!, res.locals.groupAccess!, inputOf<CreateTagBody>(res, 'body'), clientContextOf(req, res)));
    },
    updateTag: async (req, res) => {
      sendVersioned(res, await definitions.updateTag(res.locals.auth!, res.locals.groupAccess!, tagIdOf(res), res.locals.ifMatch!, inputOf<PatchTagBody>(res, 'body'), clientContextOf(req, res)));
    },
    deleteTag: async (req, res) => {
      await definitions.deleteTag(res.locals.auth!, res.locals.groupAccess!, tagIdOf(res), res.locals.ifMatch!, clientContextOf(req, res));
      res.status(204).end();
    },
    tagLibrary: async (req, res) => {
      sendData(res, await definitions.addTagLibrary(res.locals.auth!, res.locals.groupAccess!, clientContextOf(req, res)));
    },
    previewTag: async (req, res) => {
      sendData(res, await definitions.previewTag(res.locals.auth!, res.locals.groupAccess!, inputOf<PreviewTagBody>(res, 'body'), crmContextOf(req, res)));
    },
    previewTagStream: async (req, res) => {
      await definitions.previewTagStream(res.locals.auth!, res.locals.groupAccess!, inputOf<PreviewTagBody>(res, 'body'), crmContextOf(req, res), relayTo(res, { stallMs, onStalled }));
    },
    listSegments: async (_req, res) => {
      sendData(res, await definitions.listSegments(res.locals.auth!, res.locals.groupAccess!));
    },
    getSegment: async (_req, res) => {
      sendVersioned(res, await definitions.getSegment(res.locals.auth!, res.locals.groupAccess!, segmentIdOf(res)));
    },
    createSegment: async (req, res) => {
      created(req, res, await definitions.createSegment(res.locals.auth!, res.locals.groupAccess!, inputOf<CreateSegmentBody>(res, 'body'), clientContextOf(req, res)));
    },
    updateSegment: async (req, res) => {
      sendVersioned(res, await definitions.updateSegment(res.locals.auth!, res.locals.groupAccess!, segmentIdOf(res), res.locals.ifMatch!, inputOf<PatchSegmentBody>(res, 'body'), clientContextOf(req, res)));
    },
    deleteSegment: async (req, res) => {
      await definitions.deleteSegment(res.locals.auth!, res.locals.groupAccess!, segmentIdOf(res), res.locals.ifMatch!, clientContextOf(req, res));
      res.status(204).end();
    },
    segmentLibrary: async (req, res) => {
      sendData(res, await definitions.addSegmentLibrary(res.locals.auth!, res.locals.groupAccess!, clientContextOf(req, res)));
    },
    previewSegment: async (req, res) => {
      sendData(res, await definitions.previewSegment(res.locals.auth!, res.locals.groupAccess!, inputOf<PreviewSegmentBody>(res, 'body'), crmContextOf(req, res)));
    },
    previewSegmentStream: async (req, res) => {
      await definitions.previewSegmentStream(res.locals.auth!, res.locals.groupAccess!, inputOf<PreviewSegmentBody>(res, 'body'), crmContextOf(req, res), relayTo(res, { stallMs, onStalled }));
    },
    tagCustomer: async (req, res) => {
      sendData(res, await assignments.tagCustomer(res.locals.auth!, res.locals.groupAccess!, inputOf<CustomerTagsBody>(res, 'body'), crmContextOf(req, res)));
    },
    tagCustomers: async (req, res) => {
      sendData(res, await assignments.tagCustomers(res.locals.auth!, res.locals.groupAccess!, inputOf<CustomersTagsBody>(res, 'body'), crmContextOf(req, res)));
    },
  };
}
