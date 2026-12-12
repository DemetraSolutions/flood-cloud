import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { StorageError } from '../../infrastructure/gcs/index.ts';
import type { MediaStorage } from '../../infrastructure/gcs/index.ts';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { listParamsOf } from '../../shared/http/list.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import { settleItem } from '../../shared/trash/trash.ts';
import type { TrashItemOutcome, VersionCheck } from '../../shared/trash/trash.ts';
import type { MediaLogo } from '../companies/company.types.ts';
import { entityVersion } from '../product-catalog/entity.service.ts';
import { IMAGE_FORMATS, detectImageFormat, slugOf, titleOf } from './image-format.ts';
import { processImage } from './image-processing.ts';
import { IMAGE_DIRNAME, filesHostOf, newFileDocument, objectNamesOf, toImage, toLogoSource } from './media.mapper.ts';
import { IMAGES_LIST } from './media.list.ts';
import type { ImagesQuery, PatchImageBody } from './media.schemas.ts';
import { IMAGE_VERSION_FIELDS } from './media.repository.ts';
import type { MediaRepository } from './media.repository.ts';
import { IMAGE_SIZE_NAMES } from './image.types.ts';
import type { Image, ImageResult, ImageSize, ImageTrashItem, UploadedFile } from './image.types.ts';

/** A page of images. */
export interface ImagesListing {
  readonly items: readonly Image[];
  readonly page: PageInfo;
}

/** The images of a group: upload, list, read, modification, trash, restore and deletion for good, and the descriptor of an image for the cards that use one. */
export interface MediaService {
  /** Whether the media storage is configured: without it an upload and a deletion for good are `503` and everything else works. */
  readonly available: boolean;
  /**
   * Stores an uploaded image: finds its format by the magic bytes, builds the five sizes, uploads the five objects, then inserts the `files` document. It is not a
   * transaction: when an upload fails the objects already uploaded are removed (best effort, logged) and the answer is `503`; when the insert fails they are removed
   * and the error goes on to the central handler. An object that cannot be removed stays in the bucket without a document (it is logged).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group of the URL: the image goes there, never into the caller's own group.
   * @param file The uploaded file.
   * @param companyId The company the image belongs to, `null` for an image of the whole group. A company or place administrator must give one of his own; any company must be one of the group that is not in the trash.
   * @returns The image and its version.
   * @throws {AppError} `SERVICE_UNAVAILABLE` (no storage, or the storage failed), `UNSUPPORTED_MEDIA_TYPE` (not a JPEG, PNG or WebP by its bytes), `VALIDATION_ERROR` (`file` `incorrect`: damaged, too many pixels or too long a side, animated; `companyId` `required` or `incorrect`), `NOT_FOUND` (a company outside the perimeter of the caller).
   */
  upload(principal: AuthPrincipal, access: GroupAccess, file: UploadedFile, companyId: ObjectId | null): Promise<ImageResult>;
  /**
   * A page of the images of the group that are not in the trash (or of the ones in the trash, `trashed`). A company or place administrator sees the images of the whole group (the ones without a company) and
   * the ones of his own companies; the others see all of them. In the trash everybody sees only what he may manage. `companyId` narrows the list to one company.
   *
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor that does not fit the sort.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: ImagesQuery): Promise<ImagesListing>;
  /**
   * One image of the group, in the trash or not, with its version.
   *
   * @throws {AppError} `NOT_FOUND` (not there, or not the caller's to see: an image in the trash is seen only by who may manage it).
   */
  get(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId): Promise<ImageResult>;
  /**
   * Changes the label (`name`), the `title` and the `alt` of an image, and, for the PSA, the dealers and the group administrators only, the company it belongs to. Nothing else of the document is ever written (never the file name,
   * the directory, the media type or the extension) and nothing is propagated to the copies of the image kept in the cards that use it. A change that changes nothing writes nothing.
   *
   * @param expected The version the client read (`If-Match`).
   * @throws {AppError} `NOT_FOUND`; `FORBIDDEN` (an image of the whole group, or `companyId`, for a company or place administrator); `PRECONDITION_FAILED`; `CONFLICT` (in the trash, its deletion for good has started (`trash`, `deleting`), or changed while this request ran); `VALIDATION_ERROR` (`companyId` `incorrect`: not a company of the group, or in the trash).
   */
  update(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, expected: string, body: PatchImageBody, client: ClientContext): Promise<ImageResult>;
  /**
   * Moves an image to the trash (it is never blocked by the cards that use it) and records it.
   *
   * @throws {AppError} `NOT_FOUND`; `FORBIDDEN`; `PRECONDITION_FAILED`; `CONFLICT` when it is already in the trash or changed meanwhile.
   */
  trash(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, expected: string, client: ClientContext): Promise<ImageResult>;
  /**
   * Takes an image out of the trash and records it.
   *
   * @throws {AppError} `NOT_FOUND`; `FORBIDDEN`; `PRECONDITION_FAILED`; `CONFLICT` when it is not in the trash, changed meanwhile, or its deletion for good has started (`trash`, `deleting`).
   */
  restore(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, expected: string, client: ClientContext): Promise<ImageResult>;
  /**
   * Deletes an image that is in the trash for good: it marks it as being deleted, removes the five objects (the names come from the document only), then the document, and records it. An image that a card still uses is refused. Only for the PSA, the dealers and the
   * group administrators.
   *
   * @throws {AppError} `NOT_FOUND`; `FORBIDDEN`; `PRECONDITION_FAILED`; `CONFLICT` when it is not in the trash, with the cards that still use it (`referenced`), or when it changed meanwhile (a restore got there first); `SERVICE_UNAVAILABLE` when the storage is not configured or an object could not be removed (the document stays in the trash, marked as being deleted, and the call can be repeated), or when the search for the cards that use it timed out.
   */
  remove(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, expected: string, client: ClientContext): Promise<void>;
  /**
   * Moves several images to the trash, one after the other, each as the single-image route does; an image that cannot be moved is skipped with its reason and never stops the others.
   *
   * @param ids The ids, 1 to 100.
   */
  trashMany(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[], client: ClientContext): Promise<{ readonly results: readonly ImageTrashItem[] }>;
  /** Takes an image out of the trash for the trash page: exactly {@link MediaService.restore}, with the version read just now, and a refusal as the issue (an image whose deletion has started is `notTrashed`). */
  restoreFromTrash(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, client: ClientContext): Promise<TrashItemOutcome>;
  /** Deletes an image from the trash for the trash page: exactly {@link MediaService.remove}, with the version read just now, and a refusal as the issue. */
  deleteFromTrash(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, client: ClientContext): Promise<TrashItemOutcome>;
  /** The ids of the images in the trash that the caller may manage, in `_id` order, at most `limit`, after a cursor. */
  trashedIds(principal: AuthPrincipal, access: GroupAccess, limit: number, after: ObjectId | null): Promise<ObjectId[]>;
  /** How many images in the trash the caller may manage. */
  countTrashed(principal: AuthPrincipal, access: GroupAccess): Promise<number>;
  /**
   * The descriptor a company logo takes from an image of the group, in the domain form. For a company or place administrator the image must belong to the company the logo is of, or to the whole group.
   *
   * @param forCompany The company the logo is of, `null` on a creation.
   * @returns The descriptor, `null` when the image does not exist in the group, is in the trash, is not the caller's to use, or lacks what a logo needs or holds something unsafe.
   */
  logoSource(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, forCompany: ObjectId | null): Promise<MediaLogo | null>;
  /**
   * The descriptor an entry of the product catalog (a department, a brand) takes from an image of the library of the group, in the domain form: any image the caller may see in the list (a company or place administrator
   * the ones of the whole group and of his own companies), since these entries do not belong to a company.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @returns The descriptor, `null` when the image does not exist in the group, is in the trash, is not the caller's to see, or lacks what an image needs or holds something unsafe.
   */
  imageSource(principal: ScopeHolder, access: GroupAccess, imageId: ObjectId): Promise<MediaLogo | null>;
}

/** Collaborators of {@link createMediaService}. */
export interface MediaServiceDeps {
  readonly repository: MediaRepository;
  /** The storage, `null` when it is disabled. */
  readonly storage: MediaStorage | null;
  readonly logger: Logger;
  /** The activity log: the modification, the trash, the restore and the deletion of an image are recorded. */
  readonly activityLog: ActivityLog;
  /** Secret key of the HMAC of the versions (`VERSION_HMAC_KEY`). */
  readonly versionKey: Buffer;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Eight random hexadecimal characters for the file name; `randomBytes(4)` by default. */
  readonly randomSuffix?: () => string;
  /** Whether a company of the group is one an image can belong to: it exists, is inside the caller's perimeter and is not in the trash. */
  readonly companyUsable: (principal: AuthPrincipal, access: GroupAccess, companyId: ObjectId) => Promise<boolean>;
  /** Deadline, in milliseconds, of the uploads of one image (the five objects together, retries included): 60 seconds by default. */
  readonly uploadDeadlineMs?: number;
  /** Deadline, in milliseconds, of each removal of the rollback: 30 seconds by default. */
  readonly rollbackDeadlineMs?: number;
  /** Deadline, in milliseconds, of the removal of the five objects of an image deleted for good (retries included): 60 seconds by default. */
  readonly deleteDeadlineMs?: number;
}

/**
 * The version of a stored image, the `ETag` of the reads and the `If-Match` of the writes: HMAC-SHA256 with the secret key of the server of the id and of every field the backend writes and of the file it names, so a change by the legacy to any of them changes the version.
 *
 * @param document The stored document, read with its version fields.
 * @param key The secret key of the HMAC (`VERSION_HMAC_KEY`).
 */
export function imageVersion(document: Document, key: Buffer): string {
  return entityVersion(document, IMAGE_VERSION_FIELDS, key);
}

/** `409` for an image that changed (or went) between its read and its write; the bulk trash tells it from the one of an image in the wrong state. */
class ChangedMeanwhile extends AppError {
  constructor() {
    super('CONFLICT');
  }
}

/** `409` for an image in the trash, which only the trash operations touch. */
const trashedConflict = (): AppError => new AppError('CONFLICT', { details: [{ field: 'trashed', issue: 'incorrect' }] });

/** `409` for an image whose deletion for good has started: it can no longer be restored or changed, only deleted (the call is repeated). */
const deletingConflict = (): AppError => new AppError('CONFLICT', { details: [{ field: 'trash', issue: 'deleting' }] });

/** What an image of a caller can be: where he reaches. `all` for the PSA, the dealers and the group administrators; otherwise the companies of his perimeter (`blocked` when the scope reaches nothing). */
type Reach = { readonly all: true } | { readonly all: false; readonly blocked: boolean; readonly companies: readonly ObjectId[] };

/** A filter that matches no document. */
const NOTHING: Filter<Document> = { _id: { $in: [] } };

/** The path of an object: `<groupHex>/media/image/<size>/<basename>`, the legacy layout, built only from ids and names made by the server. */
const objectPath = (groupHex: string, size: ImageSize, basename: string): string => `${groupHex}${IMAGE_DIRNAME}/${size}/${basename}`;

/**
 * Builds the media service.
 *
 * @param deps Repository, storage, logger, clock.
 */
export function createMediaService(deps: MediaServiceDeps): MediaService {
  const { repository, storage, logger, now, companyUsable, activityLog, versionKey } = deps;
  const randomSuffix = deps.randomSuffix ?? (() => randomBytes(4).toString('hex'));
  const uploadDeadlineMs = deps.uploadDeadlineMs ?? 60_000;
  const rollbackDeadlineMs = deps.rollbackDeadlineMs ?? 30_000;
  const deleteDeadlineMs = deps.deleteDeadlineMs ?? 60_000;

  const filesHost = async (access: GroupAccess): Promise<string | null> => filesHostOf(await repository.filesHost(access.groupId));

  /**
   * Where the caller reaches: the PSA, the dealers and the group administrators everywhere; a company administrator the companies of his scope; a place administrator the company of his points of sale (read from them, the
   * server never takes it from the client). Whatever else has a scope (the server of a point of sale, a user with no scope) reaches no company at all.
   */
  const reachOf = async (principal: ScopeHolder, access: GroupAccess): Promise<Reach> => {
    const { scope } = principal;
    switch (scope.kind) {
      case 'platform':
      case 'dealer':
      case 'group':
        return { all: true };
      case 'companies':
        return { all: false, blocked: false, companies: scope.companyIds };
      case 'places':
        return { all: false, blocked: false, companies: await repository.companiesOfPlaces(principal, access, scope.placeIds) };
      case 'store':
      case 'none':
        return { all: false, blocked: true, companies: [] };
    }
  };

  /** What the caller may see: the images of the whole group (no company, as every legacy one) and, for a company or place administrator, the ones of his own companies; the others all. */
  const visibleTo = (reach: Reach): Filter<Document> => {
    if (reach.all) {
      return {};
    }
    return reach.blocked ? NOTHING : { $or: [{ companyId: null }, { companyId: { $in: [...reach.companies] } }] };
  };

  /** What the caller may manage: the PSA, the dealers and the group administrators all; a company or place administrator only the images of his own companies, never the ones of the whole group. */
  const manageableBy = (reach: Reach): Filter<Document> => {
    if (reach.all) {
      return {};
    }
    return reach.blocked ? NOTHING : { companyId: { $in: [...reach.companies] } };
  };

  /** Whether the caller may manage a stored image (see {@link manageableBy}). */
  const canManage = (reach: Reach, document: Document): boolean => {
    if (reach.all) {
      return true;
    }
    const owner: unknown = document['companyId'];
    return !reach.blocked && owner instanceof ObjectId && reach.companies.some((company) => company.equals(owner));
  };

  /** Whether the caller may write images at all: the images he manages are `editable` only when he also holds a permission that modifies them. */
  const mayWrite = (principal: AuthPrincipal): boolean => principal.permissions.has('products:update') || principal.permissions.has('companies:update');

  const asImage = async (principal: AuthPrincipal, access: GroupAccess, reach: Reach, document: Document): Promise<Image> =>
    toImage(document, await filesHost(access), access.groupId.toHexString(), mayWrite(principal) && canManage(reach, document));
  const resultOf = async (principal: AuthPrincipal, access: GroupAccess, reach: Reach, document: Document): Promise<ImageResult> => ({ entity: await asImage(principal, access, reach, document), version: imageVersion(document, versionKey) });

  /** The date of a change: strictly after the date read, so that two changes within the same millisecond still have different versions. */
  const dateAfter = (read: unknown): Date => {
    const clock = new Date(now());
    return read instanceof Date && read.getTime() >= clock.getTime() ? new Date(read.getTime() + 1) : clock;
  };

  /** Reads an image of the group the caller may see: an image in the trash is seen only by who may manage it. */
  const found = async (principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId): Promise<{ readonly reach: Reach; readonly document: Document; readonly manageable: boolean }> => {
    const reach = await reachOf(principal, access);
    const document = await repository.findAny(principal, access, imageId, visibleTo(reach));
    const manageable = document !== null && canManage(reach, document);
    if (document === null || (document['trash'] === true && !manageable)) {
      throw new AppError('NOT_FOUND');
    }
    return { reach, document, manageable };
  };

  /** Reads an image the caller must be able to manage: one he sees but does not manage (an image of the whole group, for a company or place administrator) is a `403`. */
  const foundToManage = async (principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId): Promise<{ readonly reach: Reach; readonly document: Document }> => {
    const { reach, document, manageable } = await found(principal, access, imageId);
    if (!manageable) {
      throw new AppError('FORBIDDEN');
    }
    return { reach, document };
  };

  const checkVersion = (document: Document, check: VersionCheck): void => {
    if (check.kind === 'ifMatch' && imageVersion(document, versionKey) !== check.version) {
      throw new AppError('PRECONDITION_FAILED');
    }
  };

  /** What the activity log shows of an image: the label, the texts and the company; never the file. */
  const loggable = (document: Document): Record<string, unknown> => ({
    name: document['name'],
    title: document['title'],
    alt: document['alt'],
    companyId: document['companyId'] instanceof ObjectId ? document['companyId'].toHexString() : null,
  });

  const record = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, id: ObjectId, action: DataAction, before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): Promise<void> =>
    recordDataChange(activityLog, {
      actor: actorOf(principal),
      groupId: access.groupId,
      resource: { type: 'media', id: id.toHexString() },
      action,
      before,
      after,
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
    });

  /** Logs a storage failure by what it says (the operation, the reason, the HTTP status) and nothing else. */
  const logStorageFailure = (message: string, error: unknown): void => {
    const failure = error instanceof StorageError ? error : null;
    logger.error(message, { operation: failure?.operation ?? 'unknown', reason: failure?.reason ?? 'unknown', status: failure?.status ?? null });
  };

  /** One removal of the rollback, best effort: a failure is logged and the others are still tried. */
  const attemptRemoval = async (removal: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    try {
      await removal(AbortSignal.timeout(rollbackDeadlineMs));
    } catch (error) {
      logStorageFailure('an uploaded object could not be removed after a failed upload', error);
    }
  };

  /** The objects of an image and the bytes of each, in the order of the sizes. */
  interface Planned {
    readonly basename: string;
    readonly objects: readonly string[];
  }

  /** The result of putting the five objects: the generations of what was stored, or why it failed. */
  type Put = { readonly ok: true; readonly planned: Planned; readonly generations: readonly string[] } | { readonly ok: false; readonly failure: unknown; readonly taken: boolean };

  /** Moves an image to the trash or out of it: the image must be in the opposite state and be one the caller manages; `check` is the `If-Match` of the request, or `bulk` (an item of a bulk call, which has no version). */
  const changeState = async (principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, check: VersionCheck, client: ClientContext, to: 'trashed' | 'restored'): Promise<{ readonly reach: Reach; readonly document: Document }> => {
    const { reach, document } = await foundToManage(principal, access, imageId);
    if ((document['trash'] === true) === (to === 'trashed')) {
      throw new AppError('CONFLICT');
    }
    if (to === 'restored' && document['deletingAt'] !== undefined) {
      throw deletingConflict();
    }
    checkVersion(document, check);
    const date = dateAfter(document['updateDate']);
    if (!(await repository.setTrash(principal, access, imageId, to, date, { updateDate: document['updateDate'], trash: document['trash'] }))) {
      throw new ChangedMeanwhile();
    }
    const next: Document = { ...document, trash: to === 'trashed', updateDate: date };
    if (to === 'trashed') {
      next['trashDate'] = date;
      delete next['deletingAt'];
    } else {
      delete next['trashDate'];
    }
    await record(principal, access, client, imageId, to === 'trashed' ? 'media.trashed' : 'media.restored', { trashed: to === 'restored' }, { trashed: to === 'trashed' });
    return { reach, document: next };
  };

  /**
   * Deletes an image that is in the trash for good; `check` as in {@link changeState}. The cards that use it are looked for first (a `409` lists them), then the five objects are removed by the names the document gives (a name that
   * cannot be trusted names none, and neither does a file that another document of the group names too: both are logged), then the document goes, only if it is still as the mark left it. Before the objects go the document is marked as being deleted (`deletingAt`, a new `updateDate`) by a write that fails if a restore got there first, and from then on a restore or a modification is refused with `409` (`trash`, `deleting`). When an object cannot be removed the document stays in the trash, still marked, and the call can be repeated (the mark is not taken off: part of the objects may be gone, so the image must not come back).
   */
  const deleteTrashed = async (principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, check: VersionCheck, client: ClientContext): Promise<void> => {
    const { reach, document } = await foundToManage(principal, access, imageId);
    // The deletion for good is the PSA's, the dealers' and the group administrators' only, whoever the image belongs to.
    if (!reach.all) {
      throw new AppError('FORBIDDEN');
    }
    if (document['trash'] !== true) {
      throw new AppError('CONFLICT');
    }
    checkVersion(document, check);
    if (storage === null) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    const users = await repository.usages(principal, access, imageId);
    if (users.length > 0) {
      throw new AppError('CONFLICT', { details: users.map((user) => ({ field: `${user.kind}.${user.id}`, issue: 'referenced', meta: { name: user.name, code: user.code } })) });
    }
    // From here the image can no longer be restored or changed: a restore that came before this write makes it fail, one that comes after is refused. The mark stays if the removal below fails, so the call can be repeated.
    const marked = dateAfter(document['updateDate']);
    if (!(await repository.markDeleting(principal, access, imageId, marked, { updateDate: document['updateDate'] }))) {
      throw new AppError('CONFLICT');
    }
    const objects = objectNamesOf(access.groupId.toHexString(), document['basename']);
    if (objects === null) {
      logger.warn('the file name of an image deleted for good cannot name an object: no object is removed', { imageId: imageId.toHexString() });
    } else if (await repository.sharesFile(principal, access, imageId, document['basename'] as string)) {
      // Another document names the same file (nothing in the legacy prevents it): the objects are its own too, and they stay.
      logger.warn('the file of an image deleted for good is named by another document: no object is removed', { imageId: imageId.toHexString() });
    } else {
      const signal = AbortSignal.timeout(deleteDeadlineMs);
      const results = await Promise.allSettled(objects.map((object) => storage.removeByName(object, { signal })));
      const failed = results.filter((result) => result.status === 'rejected');
      for (const result of failed) {
        logStorageFailure('an object of an image deleted for good could not be removed', result.reason);
      }
      if (failed.length > 0) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
    }
    if (!(await repository.removeTrashed(principal, access, imageId, { updateDate: marked }))) {
      throw new AppError('CONFLICT');
    }
    await record(principal, access, client, imageId, 'media.deleted', loggable(document), undefined);
  };

  return {
    available: storage !== null,

    upload: async (principal, access, file, companyId) => {
      if (storage === null) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const reach = await reachOf(principal, access);
      if (companyId === null && !reach.all) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'companyId', issue: 'required' }] });
      }
      if (companyId !== null) {
        if (!reach.all && !reach.companies.some((company) => company.equals(companyId))) {
          throw new AppError('NOT_FOUND');
        }
        // A place administrator has no read of the companies: the company of his point of sale, which was just read from it, is the one he may use.
        if (principal.scope.kind !== 'places' && !(await companyUsable(principal, access, companyId))) {
          throw new AppError('VALIDATION_ERROR', { details: [{ field: 'companyId', issue: 'incorrect' }] });
        }
      }
      const format = detectImageFormat(file.buffer);
      if (format === null) {
        throw new AppError('UNSUPPORTED_MEDIA_TYPE');
      }
      const { extension, mimetype } = IMAGE_FORMATS[format];
      const sizes = await processImage(file.buffer, format);
      const slug = slugOf(file.originalName);
      const title = titleOf(file.originalName, slug);
      const groupHex = access.groupId.toHexString();

      /** Uploads the five objects under a new name. A failure rolls back what this call stored (and only that); a name that is taken is reported so the caller can try another. */
      const put = async (): Promise<Put> => {
        const basename = `${slug}-${randomSuffix()}.${extension}`;
        const objects = IMAGE_SIZE_NAMES.map((size) => objectPath(groupHex, size, basename));
        const signal = AbortSignal.timeout(uploadDeadlineMs);
        const results = await Promise.allSettled(IMAGE_SIZE_NAMES.map((size, index) => storage.upload(objects[index]!, sizes[size], mimetype, { signal })));
        const failed = results.find((result) => result.status === 'rejected');
        if (failed === undefined) {
          return { ok: true, planned: { basename, objects }, generations: results.map((result) => (result as PromiseFulfilledResult<{ generation: string }>).value.generation) };
        }
        let taken = false;
        for (const [index, result] of results.entries()) {
          const object = objects[index]!;
          if (result.status === 'fulfilled') {
            await attemptRemoval((limit) => storage.remove(object, result.value.generation, { signal: limit }));
          } else if (result.reason instanceof StorageError && result.reason.reason === 'exists') {
            // The name belongs to another object: it is never removed.
            taken = true;
          } else {
            // Unknown outcome (the answer may have been lost): removed only if it is the very bytes sent.
            await attemptRemoval((limit) => storage.removeIfSame(object, sizes[IMAGE_SIZE_NAMES[index]!], { signal: limit }));
          }
        }
        return { ok: false, failure: failed.reason, taken };
      };

      let stored = await put();
      if (!stored.ok && stored.taken) {
        // A name collision (32 bits of suffix): one more try under another name.
        stored = await put();
      }
      if (!stored.ok) {
        logStorageFailure('image upload to the storage failed', stored.failure);
        throw new AppError('SERVICE_UNAVAILABLE');
      }

      const document = newFileDocument({ id: new ObjectId(), groupId: access.groupId, basename: stored.planned.basename, title, extension, mimetype, now: new Date(now()), createdBy: principal.userId, companyId });
      try {
        await repository.insert(principal, access, document);
      } catch (error) {
        // The insert may have happened even though it failed (the answer was lost): a document that exists must not be left with its objects removed.
        let present: boolean;
        try {
          present = await repository.hasFile(principal, access, document['_id'] as ObjectId);
        } catch {
          logger.error('the result of a failed image insert could not be checked, the uploaded objects are kept');
          throw error;
        }
        if (!present) {
          const { objects } = stored.planned;
          for (const [index, object] of objects.entries()) {
            await attemptRemoval((limit) => storage.remove(object, stored.generations[index]!, { signal: limit }));
          }
          throw error;
        }
      }
      return resultOf(principal, access, reach, document);
    },

    list: async (principal, access, query) => {
      const reach = await reachOf(principal, access);
      // The trash is the one of what the caller manages; the list of the library is the one of what he sees.
      const owner: Filter<Document>[] = [query.trashed === true ? manageableBy(reach) : visibleTo(reach)];
      if (query.companyId !== undefined) {
        owner.push({ companyId: query.companyId });
      }
      const { items, page } = await repository.list(principal, access, listParamsOf(query, IMAGES_LIST), { $and: owner }, query.trashed === true);
      const host = await filesHost(access);
      const writer = mayWrite(principal);
      const groupHex = access.groupId.toHexString();
      return { items: items.map((document) => toImage(document, host, groupHex, writer && canManage(reach, document))), page };
    },

    get: async (principal, access, imageId) => {
      const { reach, document } = await found(principal, access, imageId);
      return resultOf(principal, access, reach, document);
    },

    update: async (principal, access, imageId, expected, body, client) => {
      const { reach, document } = await foundToManage(principal, access, imageId);
      if (document['deletingAt'] !== undefined) {
        throw deletingConflict();
      }
      if (document['trash'] === true) {
        throw trashedConflict();
      }
      checkVersion(document, { kind: 'ifMatch', version: expected });
      const set: Document = {};
      const label = (field: 'name' | 'title' | 'alt', value: string | null | undefined): void => {
        const next = value ?? '';
        if (value !== undefined && next !== document[field]) {
          set[field] = next;
        }
      };
      label('name', body.name);
      label('title', body.title);
      label('alt', body.alt);
      if (body.companyId !== undefined) {
        // The company of an image is moved only by who manages the whole library.
        if (!reach.all) {
          throw new AppError('FORBIDDEN');
        }
        const current: unknown = document['companyId'];
        const unchanged = body.companyId === null ? !(current instanceof ObjectId) : current instanceof ObjectId && current.equals(body.companyId);
        if (!unchanged) {
          if (body.companyId !== null && !(await companyUsable(principal, access, body.companyId))) {
            throw new AppError('VALIDATION_ERROR', { details: [{ field: 'companyId', issue: 'incorrect' }] });
          }
          set['companyId'] = body.companyId;
        }
      }
      if (Object.keys(set).length === 0) {
        return resultOf(principal, access, reach, document);
      }
      const updateDate = dateAfter(document['updateDate']);
      set['updateDate'] = updateDate;
      if (!(await repository.update(principal, access, imageId, set, { updateDate: document['updateDate'], trash: document['trash'] }))) {
        throw new ChangedMeanwhile();
      }
      const next: Document = { ...document, ...set };
      await record(principal, access, client, imageId, 'media.updated', loggable(document), loggable(next));
      return resultOf(principal, access, reach, next);
    },

    trash: async (principal, access, imageId, expected, client) => {
      const { reach, document } = await changeState(principal, access, imageId, { kind: 'ifMatch', version: expected }, client, 'trashed');
      return resultOf(principal, access, reach, document);
    },

    restore: async (principal, access, imageId, expected, client) => {
      const { reach, document } = await changeState(principal, access, imageId, { kind: 'ifMatch', version: expected }, client, 'restored');
      return resultOf(principal, access, reach, document);
    },

    remove: (principal, access, imageId, expected, client) => deleteTrashed(principal, access, imageId, { kind: 'ifMatch', version: expected }, client),

    trashMany: async (principal, access, ids, client) => {
      const results: ImageTrashItem[] = [];
      for (const id of [...new Map(ids.map((candidate) => [candidate.toHexString(), candidate])).values()]) {
        let raced = false;
        const outcome = await settleItem(async () => {
          try {
            await changeState(principal, access, id, { kind: 'bulk' }, client, 'trashed');
          } catch (error) {
            raced = error instanceof ChangedMeanwhile;
            throw error;
          }
        });
        results.push(outcome.done ? { id: id.toHexString(), outcome: 'trashed' } : { id: id.toHexString(), outcome: 'skipped', issue: raced ? 'conflict' : outcome.issue === 'notFound' ? 'notFound' : outcome.issue === 'forbidden' ? 'forbidden' : 'alreadyTrashed' });
      }
      return { results };
    },

    restoreFromTrash: (principal, access, imageId, client) =>
      settleItem(async () => {
        try {
          await changeState(principal, access, imageId, { kind: 'bulk' }, client, 'restored');
        } catch (error) {
          // The trash page has no issue for an image being deleted: it is skipped as one that cannot be restored (`notTrashed`).
          throw error instanceof AppError && error.details?.[0]?.issue === 'deleting' ? new AppError('CONFLICT') : error;
        }
      }),

    deleteFromTrash: (principal, access, imageId, client) => settleItem(() => deleteTrashed(principal, access, imageId, { kind: 'bulk' }, client)),

    trashedIds: async (principal, access, limit, after) => repository.trashedIds(principal, access, limit, after, manageableBy(await reachOf(principal, access))),

    countTrashed: async (principal, access) => repository.countTrashed(principal, access, manageableBy(await reachOf(principal, access))),

    logoSource: async (principal, access, imageId, forCompany) => {
      // A company or place administrator uses the images of the whole group and the ones of the company the logo is of (the company of the place, for a place administrator).
      const restricted = principal.scope.kind === 'companies' || principal.scope.kind === 'places';
      const owner: Filter<Document> = restricted ? (forCompany === null ? { companyId: null } : { $or: [{ companyId: forCompany }, { companyId: null }] }) : {};
      const document = await repository.findImage(principal, access, imageId, owner);
      return document === null ? null : toLogoSource(document);
    },

    imageSource: async (principal, access, imageId) => {
      // The server of a point of sale chooses no image.
      if (principal.scope.kind === 'store') {
        return null;
      }
      const document = await repository.findImage(principal, access, imageId, visibleTo(await reachOf(principal, access)));
      return document === null ? null : toLogoSource(document);
    },
  };
}
