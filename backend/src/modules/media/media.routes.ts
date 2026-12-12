import express from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { requireIfMatch } from '../../shared/http/if-match.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import { TRASH_BODY_LIMIT, idsBody } from '../trash/trash.schemas.ts';
import type { MediaController } from './media.controller.ts';
import { IMAGE_BODY_LIMIT, imageParams, imagesQuery, patchImageBody, uploadQuery } from './media.schemas.ts';
import { imageUpload } from './upload.ts';
import type { Gate } from './gate.ts';

/**
 * The media routes (`doc/Tasks.md` area 6, step 6B, and the media domain), all on a group. Seeing and choosing an image (the list and the detail) is open to who reads an entity that has images, `products:read` or
 * `companies:read`; uploading, changing, trashing and restoring one (and the bulk trash) to who changes one, `products:update` or `companies:update`; deleting one for good from the trash is `media:delete`, the PSA's, the
 * dealers' and the group administrators'. A company or place administrator works on the images of his own companies; the images of the whole group (every legacy one) are shared: he sees and chooses them, and only the others
 * change them. The upload is a `multipart/form-data` request, limited per minute and per day for the user and per day for the group, and goes into the group of the URL; it answers `503` when the media storage is not
 * configured, and so does the deletion for good, while everything else works. The modification, the trash, the restore and the deletion carry the `If-Match` of the image. Not open to a store key (the default).
 *
 * @param controller Handlers.
 * @param rules The rate limit rules (the upload has its own, per user; the deletion for good shares the one of the trash page).
 * @param available Tells whether the media storage is configured.
 * @param gate The gate that bounds the uploads in progress; the one of the process by default.
 * @returns The route definitions to mount on `/v1`.
 */
export function createMediaRoutes(
  controller: MediaController,
  rules: Pick<RateLimitRules, 'mediaUploadPerUser' | 'mediaUploadPerUserDaily' | 'mediaUploadPerGroupDaily' | 'trashAdminPerUser'>,
  available: () => boolean,
  gate?: Gate,
): RouteDefinition[] {
  const read = { kind: 'user' as const, anyPermission: ['products:read', 'companies:read'] as const, group: true };
  const write = { kind: 'user' as const, anyPermission: ['products:update', 'companies:update'] as const, group: true };
  const erase = { kind: 'user' as const, permission: 'media:delete' as const, group: true };
  const all = '/groups/:groupId/media/images';
  const one = `${all}/:imageId`;
  // The query (the company of the image) is checked before the body is read, then the gate, then the body.
  const upload = express.Router();
  upload.use(validateQuery(uploadQuery), imageUpload(available, gate));
  return [
    defineRoute({ method: 'POST', path: all, auth: write, rateLimit: [rules.mediaUploadPerUser, rules.mediaUploadPerUserDaily, rules.mediaUploadPerGroupDaily], multipart: upload, handler: controller.upload }),
    defineRoute({ method: 'GET', path: all, auth: read, middleware: [validateQuery(imagesQuery)], handler: controller.list }),
    defineRoute({ method: 'POST', path: `${all}/trash`, auth: write, bodyLimit: TRASH_BODY_LIMIT, middleware: [validateBody(idsBody)], handler: controller.trashMany }),
    defineRoute({ method: 'GET', path: one, auth: read, middleware: [validateParams(imageParams)], handler: controller.get }),
    defineRoute({ method: 'PATCH', path: one, auth: write, bodyLimit: IMAGE_BODY_LIMIT, middleware: [validateParams(imageParams), requireIfMatch, validateBody(patchImageBody)], handler: controller.update }),
    defineRoute({ method: 'DELETE', path: one, auth: erase, rateLimit: [rules.trashAdminPerUser], middleware: [validateParams(imageParams), requireIfMatch], handler: controller.remove }),
    defineRoute({ method: 'POST', path: `${one}/trash`, auth: write, middleware: [validateParams(imageParams), requireIfMatch], handler: controller.trash }),
    defineRoute({ method: 'POST', path: `${one}/restore`, auth: write, middleware: [validateParams(imageParams), requireIfMatch], handler: controller.restore }),
  ];
}
