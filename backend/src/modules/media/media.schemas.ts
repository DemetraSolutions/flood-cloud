import { listQueryShape } from '../../shared/http/list.ts';
import { atLeastOne } from '../product-catalog/entity.schemas.ts';
import { enumOf, integerString, nullable, object, objectId, optional, string, transform } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { MAX_TITLE_LENGTH } from './image-format.ts';
import { IMAGES_LIST } from './media.list.ts';

/** Most images in a page of the list. */
export const MAX_IMAGES_PAGE = 50;

/** Body limit of the modification of an image: three labels of 150 characters and an id. */
export const IMAGE_BODY_LIMIT = '4kb';

/** A `true` or `false` written as text in a query. */
const flag = () => transform(enumOf(['true', 'false']), (value) => value === 'true', 'enum');

/**
 * Query of `GET /v1/groups/{groupId}/media/images`: the standard list parameters, with a page of at most {@link MAX_IMAGES_PAGE} images, the `companyId` filter (24 hexadecimal characters) and `trashed`
 * (`false` by default; `true` lists the images in the trash, the ones the caller may manage).
 */
export const imagesQuery = object({ ...listQueryShape(IMAGES_LIST), limit: optional(integerString({ min: 1, max: MAX_IMAGES_PAGE })), companyId: optional(objectId()), trashed: optional(flag()) });

/** Validated query of the image list. */
export type ImagesQuery = Infer<typeof imagesQuery>;

/** Path parameters of the routes on one image; the group was already verified by the route. */
export const imageParams = object({ imageId: objectId() }, { allowUnknown: true });

/** Query of `POST /v1/groups/{groupId}/media/images`: the company the image belongs to (a company or place administrator must give it; the others may leave it out for an image of the whole group). */
export const uploadQuery = object({ companyId: optional(objectId()) });

/** Validated query of the upload. */
export type UploadQuery = Infer<typeof uploadQuery>;

/** The text of a label: no control character, no format character (bidirectional overrides, zero-width), no line or paragraph separator and none of `<`, `>`, `"` (the legacy clients build HTML with these texts), the same as the upload. */
const LABEL = /^[^\u0000-\u001f\u007f-\u009f\p{Cf}\u2028\u2029<>"]*$/u;

/** A label of an image: at most {@link MAX_TITLE_LENGTH} characters, trimmed. */
const label = (min: number) => string({ min, max: MAX_TITLE_LENGTH, trim: true, pattern: LABEL });

/** Body of `PATCH /v1/groups/{groupId}/media/images/{imageId}`: at least one of `name` (the label shown, never the file name), `title` and `alt` (`''` or `null` clears them), `companyId` (a company of the group, or `null` for the whole group: only PSA, dealers and group administrators). */
export const patchImageBody = atLeastOne(object({ name: optional(label(1)), title: optional(nullable(label(0))), alt: optional(nullable(label(0))), companyId: optional(nullable(objectId())) }));

/** Validated body of a modification of an image. */
export type PatchImageBody = Infer<typeof patchImageBody>;
