import { Double, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { numberOf } from '../companies/company.mapper.ts';
import type { MediaLogo } from '../companies/company.types.ts';
import { trashedAtOf } from '../../shared/trash/trash.ts';
import { IMAGE_SIZE_NAMES } from './image.types.ts';
import type { Image, ImageSize, ImageUrls } from './image.types.ts';

const stringOr = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);

/** The directory every image document has, and the descriptor of a logo. */
export const IMAGE_DIRNAME = '/media/image';

/**
 * The files host of a group when it can be trusted to build a URL: an `https` URL without credentials, query or fragment. Anything else (a legacy value that
 * is empty, is `http`, is not a URL…) gives `null`, and the images then have no URLs.
 *
 * @param stored The `filesHost` of the group document, of any type.
 * @returns The host without a trailing slash, or `null`.
 */
export function filesHostOf(stored: unknown): string | null {
  if (typeof stored !== 'string') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(stored);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return null;
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/**
 * The URLs of the five sizes of an image: `<filesHost>/<groupHex>/media/image/<size>/<basename>`, the basename encoded.
 *
 * @param filesHost The trusted files host of the group, or `null`.
 * @param groupHex The group id in hexadecimal.
 * @param basename The stored file name.
 * @returns The URLs, `null` without a host or without a file name.
 */
export function imageUrls(filesHost: string | null, groupHex: string, basename: unknown): ImageUrls | null {
  if (filesHost === null || typeof basename !== 'string' || basename === '') {
    return null;
  }
  return Object.fromEntries(IMAGE_SIZE_NAMES.map((size) => [size, `${filesHost}/${groupHex}${IMAGE_DIRNAME}/${size}/${encodeURIComponent(basename)}`])) as unknown as ImageUrls;
}

/**
 * Maps a stored `files` document to the image of the API. Tolerant: a document that lacks a field (the legacy has no schema) gives `''` or `null` for it, never an error.
 *
 * @param document The stored document (default read types).
 * @param filesHost The trusted files host of the group, or `null`.
 * @param groupHex The group id in hexadecimal.
 * @param editable Whether the caller may manage the image (see {@link Image.editable}).
 */
export function toImage(document: Document, filesHost: string | null, groupHex: string, editable: boolean): Image {
  const name = stringOr(document['name'], '');
  const inserted: unknown = document['insertDate'];
  return {
    id: document['_id'] instanceof ObjectId ? document['_id'].toHexString() : '',
    name,
    title: stringOr(document['title'], name),
    alt: stringOr(document['alt'], ''),
    companyId: document['companyId'] instanceof ObjectId ? document['companyId'].toHexString() : null,
    extension: stringOr(document['extension'], ''),
    mimetype: typeof document['mimetype'] === 'string' ? document['mimetype'] : null,
    createdAt: inserted instanceof Date && !Number.isNaN(inserted.getTime()) ? inserted.toISOString() : null,
    trashed: document['trash'] === true,
    trashedAt: document['trash'] === true ? trashedAtOf(document['trashDate']) : null,
    editable,
    urls: imageUrls(filesHost, groupHex, document['basename']),
  };
}

/**
 * A file name that is safe to put in a URL path without encoding and to name an object of the storage: one segment, no separator, no `?`, `#` or `%`, no control character (C0 and C1), no format character
 * (bidirectional overrides, zero-width) and no line or paragraph separator, not hidden.
 */
const SIMPLE_BASENAME = /^(?!\.)[^/\\?#%\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]{1,255}$/u;

/** An extension: letters and digits. */
const SIMPLE_EXTENSION = /^[A-Za-z0-9]{1,10}$/;

/** A media type of an image. */
const IMAGE_MIMETYPE = /^image\/[A-Za-z0-9][A-Za-z0-9.+-]{0,60}$/;

/**
 * The file name of a stored image when it can be trusted to name an object of the storage: a simple one (see `SIMPLE_BASENAME`), without `..`.
 *
 * @param basename The stored `basename`, of any type.
 * @returns The name, or `null` when the document has none or it holds something that could make a path.
 */
export function safeBasename(basename: unknown): string | null {
  return typeof basename === 'string' && SIMPLE_BASENAME.test(basename) && !basename.includes('..') ? basename : null;
}

/**
 * The names of the five objects of an image in the bucket, `<groupHex>/media/image/<size>/<basename>`, built from the group of the verified access and the stored file name, never from the client. The
 * directory is always {@link IMAGE_DIRNAME} (the stored `dirname` is never read) and the file name must be a simple one.
 *
 * @param groupHex The group id in hexadecimal (from a verified access).
 * @param basename The stored `basename`, of any type.
 * @returns The five names in the order of the sizes, or `null` when the file name cannot be trusted (no object is then named).
 */
export function objectNamesOf(groupHex: string, basename: unknown): string[] | null {
  const safe = safeBasename(basename);
  return safe === null ? null : IMAGE_SIZE_NAMES.map((size: ImageSize) => `${groupHex}${IMAGE_DIRNAME}/${size}/${safe}`);
}

/**
 * The descriptor of a stored image as a company logo holds it, in the domain form. The legacy lets any user change `basename`, `dirname` and `mimetype` of a `files`
 * document, and the clients that read a logo build `<filesHost>/<group><dirname>/<size>/<basename>` without encoding, so none of that is trusted: the directory is always
 * {@link IMAGE_DIRNAME} (never read from the document), the file name must be a simple one, the extension letters and digits and the media type an `image/*`. The creation time must be
 * there too. `filename` is the name, `title` and `alt` fall back to it.
 *
 * @param document The stored `files` document.
 * @returns The descriptor, or `null` when the document lacks what a logo needs or holds something that is not acceptable.
 */
export function toLogoSource(document: Document): MediaLogo | null {
  const { extension, mimetype } = document as Record<string, unknown>;
  const basename = safeBasename(document['basename']);
  const created = numberOf(document['filectime']);
  if (
    !(document['_id'] instanceof ObjectId) ||
    basename === null ||
    typeof extension !== 'string' ||
    !SIMPLE_EXTENSION.test(extension) ||
    typeof mimetype !== 'string' ||
    !IMAGE_MIMETYPE.test(mimetype) ||
    created === null
  ) {
    return null;
  }
  const name = stringOr(document['name'], basename);
  return {
    _id: document['_id'].toHexString(),
    basename,
    extension,
    filename: name,
    mimetype,
    title: stringOr(document['title'], name),
    alt: stringOr(document['alt'], ''),
    dirname: IMAGE_DIRNAME,
    type: 'image',
    filectime: created,
  };
}

/**
 * The document a new image is stored as, with the keys, the order and the types of the legacy (`doc/Data-Model.md`): `filectime` is the creation time in milliseconds
 * as a double (the legacy writes a JS number that does not fit an int32). Two keys are added after `updateDate`: `createdBy` and `companyId` (the legacy ignores them).
 *
 * @param fields What the upload knows.
 * @returns The document to insert.
 */
export function newFileDocument(fields: {
  readonly id: ObjectId;
  readonly groupId: ObjectId;
  readonly basename: string;
  readonly title: string;
  readonly extension: string;
  readonly mimetype: string;
  readonly now: Date;
  /** The user who uploaded it. */
  readonly createdBy: ObjectId;
  /** The company the image belongs to, `null` for the whole group. */
  readonly companyId: ObjectId | null;
}): Document {
  return {
    _id: fields.id,
    groupId: fields.groupId,
    basename: fields.basename,
    name: fields.title,
    extension: fields.extension,
    dirname: IMAGE_DIRNAME,
    type: 'image',
    mimetype: fields.mimetype,
    filectime: new Double(fields.now.getTime()),
    alt: fields.title,
    title: fields.title,
    trash: false,
    insertDate: fields.now,
    updateDate: fields.now,
    createdBy: fields.createdBy,
    companyId: fields.companyId,
  };
}
