import type { ObjectId } from 'mongodb';

/** The widths, in pixels, of the five sizes every image is stored in (the legacy names and widths). */
export const IMAGE_SIZES = Object.freeze({ xs: 100, s: 250, m: 500, l: 800, xl: 1200 } as const);

/** The name of one of the five sizes. */
export type ImageSize = keyof typeof IMAGE_SIZES;

/** The sizes in the order they are produced. */
export const IMAGE_SIZE_NAMES: readonly ImageSize[] = Object.freeze(Object.keys(IMAGE_SIZES) as ImageSize[]);

/** The URLs of the five sizes of an image, built on the files host of the group. */
export type ImageUrls = Readonly<Record<ImageSize, string>>;

/** An image of the group as the API shows it. Tolerant of legacy documents: what a stored document lacks reads as `''` or `null`. */
export interface Image {
  readonly id: string;
  /** Legacy `name`: the name the file was uploaded with, without the extension. */
  readonly name: string;
  readonly title: string;
  readonly alt: string;
  /** The company the image belongs to; `null` for an image of the whole group (every legacy image, and the ones PSA, D and SA upload without a company). */
  readonly companyId: string | null;
  readonly extension: string;
  readonly mimetype: string | null;
  /** ISO 8601 instant of the upload, `null` when the document has none. */
  readonly createdAt: string | null;
  /** Whether the image is in the trash. */
  readonly trashed: boolean;
  /** ISO 8601 instant it was moved to the trash, `null` when it is not there or the document has no date (an image the legacy trashed has none). */
  readonly trashedAt: string | null;
  /** Whether the caller may change, trash, restore and delete it: an image of the whole group (no company, as every legacy one) is shared and is managed by the PSA, the dealers and the group administrators only. */
  readonly editable: boolean;
  /** `null` when the group has no valid `https` files host or the document has no file name. */
  readonly urls: ImageUrls | null;
}

/** An uploaded file as multer holds it: the bytes and the name the client gave, both untrusted. */
export interface UploadedFile {
  readonly buffer: Buffer;
  /** The `originalname` of multer (the parser reads the name as UTF-8). */
  readonly originalName: string;
}

/** A modification of an image: the label shown, the title and the alternative text (`''` clears the last two), and the company it belongs to (`null` for the whole group). */
export interface ImageChange {
  readonly name?: string;
  readonly title?: string | null;
  readonly alt?: string | null;
  readonly companyId?: ObjectId | null;
}

/** An image with the version of its stored document, the `ETag` of the reads and the `If-Match` of the writes. */
export interface ImageResult {
  readonly entity: Image;
  readonly version: string;
}

/** What an image of the trash page or a bulk trash became: the outcome of one item. */
export type ImageTrashItem = { readonly id: string; readonly outcome: 'trashed' } | { readonly id: string; readonly outcome: 'skipped'; readonly issue: 'notFound' | 'forbidden' | 'alreadyTrashed' | 'conflict' };

/** A card that still uses an image: the kind of card, its id and what it is called. */
export interface ImageUsage {
  readonly kind: 'products' | 'categories' | 'brands' | 'departments' | 'companies' | 'places' | 'prizeCatalogues';
  readonly id: string;
  /** The name of the card in the first language that has one, cut to {@link MAX_USAGE_NAME}; `null` when there is none. */
  readonly name: string | null;
  /** The code of a product, `null` for the other kinds and for a product without one. */
  readonly code: string | null;
}

/** Longest name or code of a usage that is reported. */
export const MAX_USAGE_NAME = 100;

/** Most usages a refused deletion reports. */
export const MAX_REPORTED_USAGES = 20;
