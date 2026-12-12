import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { sameAs } from '../product-catalog/entity.repository.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline, listSearch, pageOf } from '../../shared/http/list.ts';
import type { ListPage, ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import { IMAGES_LIST } from './media.list.ts';
import { createImageUsages } from './media.usages.ts';
import type { ImageUsages } from './media.usages.ts';

/** The fields of a stored image the API reads (a projection: the rest of the document is never loaded). */
const IMAGE_PROJECTION = Object.freeze({ name: 1, title: 1, alt: 1, basename: 1, extension: 1, mimetype: 1, insertDate: 1, companyId: 1, trash: 1, trashDate: 1 } as const);

/** The fields the version of an image covers, on top of the id: everything the backend writes and the file it names. */
export const IMAGE_VERSION_FIELDS: readonly string[] = Object.freeze(['name', 'title', 'alt', 'basename', 'extension', 'mimetype', 'companyId', 'trash', 'trashDate', 'deletingAt', 'updateDate']);

/** What one image is read with, to answer, to compute its version and to guard a write. */
const IMAGE_FULL_PROJECTION = Object.freeze({ ...IMAGE_PROJECTION, updateDate: 1, deletingAt: 1, dirname: 1, filectime: 1 } as const);

/** The fields the descriptor of a logo is built from. */
const LOGO_PROJECTION = Object.freeze({ name: 1, title: 1, alt: 1, basename: 1, extension: 1, mimetype: 1, dirname: 1, filectime: 1 } as const);

/** What the images in the `files` collection of a group database are: the images that are not in the trash. */
const LIVE_IMAGES: Filter<Document> = { type: 'image', trash: { $ne: true } };

/** The images in the trash: what the legacy trashed has `trash: true` and no date. */
const TRASHED_IMAGES: Filter<Document> = { type: 'image', trash: true };

/** The reads and the writes of the `files` collection of a group, and the files host of the group. */
export interface MediaRepository {
  /**
   * Inserts a whole new `files` document in the group database.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param document The document, built by `newFileDocument`.
   */
  insert(principal: AuthPrincipal, access: GroupAccess, document: Document): Promise<void>;
  /**
   * A page of the images of the group that are not in the trash, or of the ones in the trash.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param params Validated list parameters.
   * @param visible What the caller may see (the owner rule), combined with the state.
   * @param trashed `true` for the images in the trash.
   */
  list(principal: AuthPrincipal, access: GroupAccess, params: ListParams, visible: Filter<Document>, trashed: boolean): Promise<ListPage>;
  /**
   * One image of the group that is not in the trash, with the fields of the image of the API and of the descriptor of a logo.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @param visible What the caller may see (the owner rule), combined with the id.
   * @returns The document, `null` when there is none (another group's image is not in this group's database).
   */
  findImage(principal: ScopeHolder, access: GroupAccess, imageId: ObjectId, visible: Filter<Document>): Promise<Document | null>;
  /**
   * One image of the group in any state (in the trash or not), with every field the API, the version and the write guards read.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @param visible What the caller may see, combined with the id.
   * @returns The document, `null` when there is none (another group's image is not in this group's database).
   */
  findAny(principal: ScopeHolder, access: GroupAccess, imageId: ObjectId, visible: Filter<Document>): Promise<Document | null>;
  /**
   * Changes the fields of an image (the service refuses one in the trash), only if it is still as it was read.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @param set The fields to set (owned fields only), with the new `updateDate`.
   * @param read What the image had when it was read.
   * @returns Whether an image was changed.
   */
  update(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, set: Document, read: { readonly updateDate: unknown; readonly trash: unknown }): Promise<boolean>;
  /**
   * Moves an image to the trash (`trash`, `trashDate`, `trashedBy`) or takes it out (`trash: false`, the two others removed), only if it is still as it was read.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @param to The new state.
   * @param now The date of the change.
   * @param read What the image had when it was read.
   * @returns Whether an image was changed.
   */
  setTrash(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, to: 'trashed' | 'restored', now: Date, read: { readonly updateDate: unknown; readonly trash: unknown }): Promise<boolean>;
  /**
   * Marks an image of the trash as being deleted for good (`deletingAt`, and a new `updateDate`), only if it is still in the trash and as it was read: a restore that came first makes this fail, and once it
   * has succeeded a restore or a modification is refused by the service. Marking an image that already has the mark (a deletion that failed half way) succeeds again.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @param now The date of the mark, the new `updateDate`.
   * @param read What the image had when it was read.
   * @returns Whether an image was marked.
   */
  markDeleting(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, now: Date, read: { readonly updateDate: unknown }): Promise<boolean>;
  /**
   * Deletes an image that is in the trash, only if it is still as it was read.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @param read What the image had when it was read.
   * @returns Whether an image was deleted.
   */
  removeTrashed(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, read: { readonly updateDate: unknown }): Promise<boolean>;
  /**
   * The ids of the images in the trash that match a filter, in `_id` order, at most `limit`.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param limit How many ids at most.
   * @param after Only the images with an id greater than this one, `null` for all.
   * @param manageable The images the caller may manage.
   */
  trashedIds(principal: AuthPrincipal, access: GroupAccess, limit: number, after: ObjectId | null, manageable: Filter<Document>): Promise<ObjectId[]>;
  /**
   * How many images in the trash match a filter.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param manageable The images the caller may manage.
   */
  countTrashed(principal: AuthPrincipal, access: GroupAccess, manageable: Filter<Document>): Promise<number>;
  /**
   * The companies of some points of sale of the group (the perimeter of a place administrator), read from the points of sale of the group database.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param placeIds The points of sale.
   * @returns The distinct companies they belong to.
   */
  companiesOfPlaces(principal: ScopeHolder, access: GroupAccess, placeIds: readonly ObjectId[]): Promise<ObjectId[]>;
  /**
   * The cards of the group that use an image (see {@link createImageUsages}).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  usages: ImageUsages;
  /**
   * Whether another document of the `files` collection of the group (any type, in the trash or not) names the same file: its objects are then shared, and the deletion for good of this image must not remove them.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the image being deleted.
   * @param basename Its stored file name, already checked to be a simple one.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  sharesFile(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId, basename: string): Promise<boolean>;
  /**
   * Whether a document of the group database has this id (trash and type do not matter): used after an insert whose outcome is not known.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param imageId Id of the document.
   */
  hasFile(principal: AuthPrincipal, access: GroupAccess, imageId: ObjectId): Promise<boolean>;
  /**
   * The `filesHost` of a group document, as stored (any type).
   *
   * @param groupId Id of the group (from a verified access).
   */
  filesHost(groupId: ObjectId): Promise<unknown>;
}

/**
 * Builds the repository of the images. The collection is the `files` of the group database, opened from the verified access, so an image of another group is never reachable.
 *
 * @param databases Database accessor.
 */
export function createMediaRepository(databases: Databases): MediaRepository {
  const files = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('files');
  return {
    insert: async (principal, access, document) => {
      await files(principal, access).insertOne(document);
    },

    list: async (principal, access, params, visible, trashed) =>
      pageOf(
        await files(principal, access)
          .aggregate(listPipeline({ $and: [trashed ? TRASHED_IMAGES : LIVE_IMAGES, visible, listSearch(params, IMAGES_LIST)] }, params, IMAGES_LIST, IMAGE_PROJECTION), { maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
        params,
      ),

    findImage: (principal, access, imageId, visible) =>
      bounded(() => files(principal, access).findOne({ $and: [LIVE_IMAGES, visible, { _id: imageId }] }, { projection: { ...IMAGE_PROJECTION, ...LOGO_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS })),

    findAny: (principal, access, imageId, visible) =>
      bounded(() => files(principal, access).findOne({ $and: [{ type: 'image' }, visible, { _id: imageId }] }, { projection: IMAGE_FULL_PROJECTION, maxTimeMS: LIST_MAX_TIME_MS })),

    update: async (principal, access, imageId, set, read) =>
      (
        await files(principal, access).updateOne(
          { _id: imageId, type: 'image', ...sameAs('updateDate', read.updateDate), ...sameAs('trash', read.trash) },
          { $set: set },
        )
      ).matchedCount === 1,

    setTrash: async (principal, access, imageId, to, now, read) => {
      const update: Document =
        to === 'trashed' ? { $set: { trash: true, trashDate: now, trashedBy: principal.userId, updateDate: now }, $unset: { deletingAt: '' } } : { $set: { trash: false, updateDate: now }, $unset: { trashDate: '', trashedBy: '' } };
      return (await files(principal, access).updateOne({ _id: imageId, type: 'image', ...sameAs('updateDate', read.updateDate), ...sameAs('trash', read.trash) }, update)).matchedCount === 1;
    },

    markDeleting: async (principal, access, imageId, now, read) =>
      (await files(principal, access).updateOne({ _id: imageId, ...TRASHED_IMAGES, ...sameAs('updateDate', read.updateDate) }, { $set: { deletingAt: now, updateDate: now } })).matchedCount === 1,

    removeTrashed: async (principal, access, imageId, read) =>
      (await files(principal, access).deleteOne({ _id: imageId, ...TRASHED_IMAGES, ...sameAs('updateDate', read.updateDate) })).deletedCount === 1,

    trashedIds: async (principal, access, limit, after, manageable) =>
      (
        await bounded(() =>
          files(principal, access)
            .find({ $and: [TRASHED_IMAGES, manageable, ...(after === null ? [] : [{ _id: { $gt: after } }])] }, { projection: { _id: 1 }, sort: { _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS })
            .toArray(),
        )
      ).map((document) => document['_id'] as ObjectId),

    countTrashed: (principal, access, manageable) => bounded(() => files(principal, access).countDocuments({ $and: [TRASHED_IMAGES, manageable] }, { maxTimeMS: LIST_MAX_TIME_MS })),

    companiesOfPlaces: async (principal, access, placeIds) => {
      const places = await bounded(() => groupMirror(principal, access, databases, 'places').find({ _id: { $in: [...placeIds] } }, { projection: { companyId: 1 }, limit: placeIds.length, maxTimeMS: LIST_MAX_TIME_MS }));
      const companies = new Map<string, ObjectId>();
      for (const place of places) {
        const company: unknown = place['companyId'];
        if (company instanceof ObjectId) {
          companies.set(company.toHexString(), company);
        }
      }
      return [...companies.values()];
    },

    usages: createImageUsages(databases),

    sharesFile: async (principal, access, imageId, basename) =>
      (await bounded(() => files(principal, access).findOne({ _id: { $ne: imageId }, basename }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))) !== null,

    hasFile: async (principal, access, imageId) => (await files(principal, access).findOne({ _id: imageId }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS })) !== null,

    filesHost: async (groupId) => (await databases.common().collection('groups').findOne({ _id: groupId }, { projection: { filesHost: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))?.['filesHost'],
  };
}
