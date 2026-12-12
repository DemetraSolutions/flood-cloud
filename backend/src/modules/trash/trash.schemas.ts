import type { RequestHandler } from 'express';
import type { Permission } from '../../shared/security/rbac/permissions.ts';
import { validate, array, enumOf, object, objectId, optional } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Body limit of the bulk routes: at most 100 ids of 24 characters. */
export const TRASH_BODY_LIMIT = '8kb';

/** Most ids a restore or a deletion may name in one call. */
export const MAX_TRASH_IDS = 100;

/** Most items one call of the emptying deletes: the backoffice repeats the call while items remain. */
export const EMPTY_BATCH_SIZE = 200;

/** Most contacts one call of the emptying deletes: the deletion of a contact searches collections of the legacy that have no index (`doc/Technical-Guide.md` section 11.34). */
export const CONTACTS_EMPTY_BATCH_SIZE = 10;

/**
 * Most images one call of the emptying deletes: the deletion of an image searches, for each image, the products, the categories, the brands and the departments of the group (collections of the legacy that
 * have no index), the copies of the companies and of the points of sale and the group document, for the cards that still use it.
 */
export const IMAGES_EMPTY_BATCH_SIZE = 10;

/** How many items one call of the emptying deletes, by kind: {@link EMPTY_BATCH_SIZE} unless the kind says less. */
export function emptyBatchSizeOf(kind: string): number {
  if (kind === 'contacts') {
    return CONTACTS_EMPTY_BATCH_SIZE;
  }
  return kind === 'images' ? IMAGES_EMPTY_BATCH_SIZE : EMPTY_BATCH_SIZE;
}

/** The kinds of the trash of a group, in the order of the tabs. The groups have their own route: they are platform-wide and are never deleted. */
export const TRASH_KINDS = Object.freeze(['companies', 'places', 'users', 'products', 'contacts', 'images'] as const);

/** A kind of item that can be in the trash of a group. */
export type TrashKind = (typeof TRASH_KINDS)[number];

/**
 * The permission each operation needs on each kind: restoring is `<kind>:trash`, deleting is `<kind>:delete`, the ones of the single-item routes. A list is any of the permissions in it: the images of the media
 * library are restored by who changes an entity that has images (`products:update` or `companies:update`), and deleted for good with `media:delete`.
 */
export const KIND_PERMISSIONS: Readonly<Record<'restore' | 'delete', Readonly<Record<TrashKind, Permission | readonly Permission[]>>>> = Object.freeze({
  restore: Object.freeze({ companies: 'companies:trash', places: 'places:trash', users: 'users:trash', products: 'products:update', contacts: 'contacts:write', images: Object.freeze(['products:update', 'companies:update'] as const) }),
  delete: Object.freeze({ companies: 'companies:delete', places: 'places:delete', users: 'users:delete', products: 'products:update', contacts: 'contacts:write', images: 'media:delete' }),
});

/** The `auth` of a route of the trash page for a permission of {@link KIND_PERMISSIONS}: the permission itself, or any of a list. */
export function authOfKind(permission: Permission | readonly Permission[]): { readonly kind: 'user'; readonly permission: Permission; readonly group: true } | { readonly kind: 'user'; readonly anyPermission: readonly Permission[]; readonly group: true } {
  return typeof permission === 'string' ? { kind: 'user', permission, group: true } : { kind: 'user', anyPermission: permission, group: true };
}

/** Path parameters of the routes of a group's trash: an unknown kind is a `422`. */
export const trashParams = object({ kind: enumOf(TRASH_KINDS) }, { allowUnknown: true });

/** Middleware of the routes that name their kind in the path: the kind is the one of the route, and goes where the validated parameters of the other routes go. */
export function fixedKind(kind: TrashKind): RequestHandler {
  return (_req, res, next) => {
    res.locals.input = { ...res.locals.input, params: { kind } satisfies TrashParams };
    next();
  };
}

/** Validated path parameters. */
export type TrashParams = Infer<typeof trashParams>;

/** Body of a bulk restore or deletion: 1 to 100 ids, nothing else. Duplicates are removed by the service. */
export const idsBody = object({ ids: array(objectId(), { min: 1, max: MAX_TRASH_IDS }) });

/** Validated body of a bulk restore or deletion. */
export type IdsBody = Infer<typeof idsBody>;

/** Most contacts a bulk deletion from the trash may name (`422` over it): see {@link CONTACTS_EMPTY_BATCH_SIZE}. */
export const MAX_CONTACT_DELETE_IDS = 10;

/** Body of the bulk deletion of contacts: 1 to {@link MAX_CONTACT_DELETE_IDS} ids, nothing else. */
export const contactsDeleteBody = object({ ids: array(objectId(), { min: 1, max: MAX_CONTACT_DELETE_IDS }) });

/** Most images a bulk deletion from the trash may name (`422` over it): see {@link IMAGES_EMPTY_BATCH_SIZE}. */
export const MAX_IMAGE_DELETE_IDS = 10;

/** Body of the bulk deletion of images: 1 to {@link MAX_IMAGE_DELETE_IDS} ids, nothing else. */
export const imagesDeleteBody = object({ ids: array(objectId(), { min: 1, max: MAX_IMAGE_DELETE_IDS }) });

/** The body of the bulk deletion of a kind: the kinds whose deletion searches collections without an index (contacts, images) name at most 10 ids, the others {@link MAX_TRASH_IDS}. */
export function deleteBodyOf(kind: TrashKind): typeof idsBody {
  if (kind === 'contacts') {
    return contactsDeleteBody;
  }
  return kind === 'images' ? imagesDeleteBody : idsBody;
}

/** The body of the emptying: none, an empty object, or the cursor `after` of the previous call. */
export const emptyBody = object({ after: optional(objectId()) });

/** Validated body of the emptying. */
export type EmptyBody = Infer<typeof emptyBody>;

/**
 * Middleware of the emptying: the body is optional. A request without a body is the same as `{}`; `{ after }` is the cursor; anything else is a `422` (`unknown` on another key, `format` on
 * a malformed `after`, `type` on a non-object). The validated body goes in `res.locals.input`.
 */
export const parseEmptyBody: RequestHandler = (req, res, next) => {
  res.locals.input = { ...res.locals.input, body: validate(emptyBody, req.body === undefined ? {} : req.body, '(body)') };
  next();
};
