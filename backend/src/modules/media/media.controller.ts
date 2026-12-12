import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { entityTag } from '../../shared/http/if-match.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { IdsBody } from '../trash/trash.schemas.ts';
import type { ImageResult } from './image.types.ts';
import type { ImagesQuery, PatchImageBody, UploadQuery } from './media.schemas.ts';
import type { MediaService } from './media.service.ts';

/** HTTP handlers of the media routes. */
export interface MediaController {
  upload: RequestHandler;
  list: RequestHandler;
  get: RequestHandler;
  update: RequestHandler;
  trash: RequestHandler;
  restore: RequestHandler;
  remove: RequestHandler;
  trashMany: RequestHandler;
}

const imageIdOf = (res: Response): ObjectId => inputOf<{ imageId: ObjectId }>(res, 'params').imageId;

/** The image in the `{ data }` envelope with the `ETag` of its version. */
function sendImage(res: Response, result: ImageResult, status = 200): void {
  res.setHeader('ETag', entityTag(result.version));
  sendData(res, result.entity, status);
}

/**
 * Translates HTTP into {@link MediaService} calls. Every response that carries an image has its `ETag`, which is the `If-Match` of the next write.
 *
 * @param service The service.
 */
export function createMediaController(service: MediaService): MediaController {
  return {
    upload: async (req, res) => {
      if (req.file === undefined) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'file', issue: 'required' }] });
      }
      const image = await service.upload(res.locals.auth!, res.locals.groupAccess!, { buffer: req.file.buffer, originalName: req.file.originalname }, inputOf<UploadQuery>(res, 'query').companyId ?? null);
      // The base path is the one the request came in on, so the link is always the right surface.
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${image.entity.id}`);
      sendImage(res, image, 201);
    },
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<ImagesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    get: async (_req, res) => {
      sendImage(res, await service.get(res.locals.auth!, res.locals.groupAccess!, imageIdOf(res)));
    },
    update: async (req, res) => {
      sendImage(res, await service.update(res.locals.auth!, res.locals.groupAccess!, imageIdOf(res), res.locals.ifMatch!, inputOf<PatchImageBody>(res, 'body'), clientContextOf(req, res)));
    },
    trash: async (req, res) => {
      sendImage(res, await service.trash(res.locals.auth!, res.locals.groupAccess!, imageIdOf(res), res.locals.ifMatch!, clientContextOf(req, res)));
    },
    restore: async (req, res) => {
      sendImage(res, await service.restore(res.locals.auth!, res.locals.groupAccess!, imageIdOf(res), res.locals.ifMatch!, clientContextOf(req, res)));
    },
    remove: async (req, res) => {
      await service.remove(res.locals.auth!, res.locals.groupAccess!, imageIdOf(res), res.locals.ifMatch!, clientContextOf(req, res));
      res.status(204).end();
    },
    trashMany: async (req, res) => {
      sendData(res, await service.trashMany(res.locals.auth!, res.locals.groupAccess!, inputOf<IdsBody>(res, 'body').ids, clientContextOf(req, res)));
    },
  };
}
