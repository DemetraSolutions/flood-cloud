import { ApiError } from '../../core/api/api-error';
import { catalogRoute } from '../product-catalog/product-catalog.types';
import { categoryRoute } from '../product-categories/category.types';
import { placeRoute } from '../places/place.types';
import { productRoute } from '../products/product.types';

/** Sorts of the library the page offers (`sort` of the list). */
export const MEDIA_SORTS = ['-createdAt', 'createdAt', 'name', '-name'] as const;

/** A sort of the library. */
export type MediaSort = (typeof MEDIA_SORTS)[number];

/** Sort of the library when the URL has none: the most recent first. */
export const DEFAULT_MEDIA_SORT: MediaSort = '-createdAt';

/** Images the server returns at most in one page (and the default). */
export const MEDIA_PAGE_SIZE = 50;

/** Page sizes the library offers (the server takes at most 50). */
export const MEDIA_PAGE_SIZES = [12, 24, 50] as const;

/** Most ids one bulk trash call takes. */
export const MAX_BULK_TRASH = 100;

/** Longest `title` and `alt` the server takes, in characters. */
export const MEDIA_TEXT_LIMIT = 150;

/** Text the server refuses in a name, a title or an alternative text: control characters, `<`, `>` and `"`. */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f<>"]/;

/**
 * Whether a text has a character the server refuses (`422 pattern`).
 *
 * @param value The text typed.
 */
export function hasForbiddenText(value: string): boolean {
  return FORBIDDEN_TEXT.test(value);
}

/** Why a bulk trash skipped an image (`issue` of the result). */
export type MediaTrashIssue = 'notFound' | 'forbidden' | 'alreadyTrashed' | 'conflict';

/** The issues, in the order the summary lists them. */
export const MEDIA_TRASH_ISSUES: readonly MediaTrashIssue[] = [
  'forbidden',
  'alreadyTrashed',
  'conflict',
  'notFound',
];

/** Result of one image of a bulk trash. */
export interface MediaTrashResult {
  readonly id: string;
  readonly outcome: 'trashed' | 'skipped';
  readonly issue?: MediaTrashIssue;
}

/** Response of the bulk trash: one result per requested id, in order. */
export interface MediaTrashResponse {
  readonly results: readonly MediaTrashResult[];
}

/** Fields of a modification of an image (`PATCH`); `null` empties a text or, for the company, shares the image. */
export interface MediaPatch {
  name?: string;
  title?: string | null;
  alt?: string | null;
  companyId?: string | null;
}

/** The kinds of record that can still use an image (the prefix of the `field` of a refused deletion). */
export const MEDIA_USE_KINDS = [
  'products',
  'categories',
  'brands',
  'departments',
  'companies',
  'places',
  'prizeCatalogues',
] as const;

/** A kind of record that uses an image. */
export type MediaUseKind = (typeof MEDIA_USE_KINDS)[number];

/** A record that still uses an image, as the refused deletion (`409`) lists it. */
export interface MediaUse {
  readonly kind: MediaUseKind;
  readonly id: string;
  /** Name of the record, `null` when the server gave none. */
  readonly name: string | null;
  /** Code of a product, `null` for the other kinds. */
  readonly code: string | null;
}

/**
 * The uses listed by the `409` of a deletion: the details `referenced` whose field is
 * `<kind>.<id>` for a known kind (anything else is not a use).
 *
 * @param error What the deletion threw.
 */
export function mediaUsesOf(error: ApiError): MediaUse[] {
  return error.details.flatMap((detail) => {
    if (detail.issue !== 'referenced') {
      return [];
    }
    const dot = detail.field.indexOf('.');
    const kind = detail.field.slice(0, dot);
    const id = detail.field.slice(dot + 1);
    return dot > 0 && id !== '' && (MEDIA_USE_KINDS as readonly string[]).includes(kind)
      ? [
          {
            kind: kind as MediaUseKind,
            id,
            name: detail.meta?.name ?? null,
            code: detail.meta?.code ?? null,
          },
        ]
      : [];
  });
}

/**
 * Router link of the page of a record that uses an image, `null` when the backoffice has no page
 * of that kind for one record (the prize catalogues are edited in their list).
 *
 * @param groupId Group of the record.
 * @param use The record.
 */
export function mediaUseRoute(groupId: string, use: MediaUse): string[] | null {
  switch (use.kind) {
    case 'products':
      return productRoute(groupId, 'products', use.id);
    case 'categories':
      return categoryRoute(groupId, use.id);
    case 'brands':
    case 'departments':
      return catalogRoute(groupId, use.kind, use.id);
    case 'companies':
      return ['/groups', groupId, 'companies', use.id];
    case 'places':
      return placeRoute(groupId, use.id);
    case 'prizeCatalogues':
      return null;
  }
}

/**
 * Router link of the page of an image.
 *
 * @param groupId Group of the library.
 * @param imageId The image.
 */
export function mediaRoute(groupId: string, imageId?: string): string[] {
  return imageId === undefined ? ['/groups', groupId, 'media'] : ['/groups', groupId, 'media', imageId];
}
