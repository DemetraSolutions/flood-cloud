import { array, boolean, nullable, number, object, optional, personName, string } from '../../../shared/validation/schema.ts';
import type { Infer } from '../../../shared/validation/schema.ts';
import { legacyLogoDescriptor, logo } from '../../companies/company.mapper.ts';
import type { MediaLogo } from '../../companies/company.types.ts';
import { imageSchema } from '../../product-catalog/entity.schemas.ts';
import { defineCatalog } from './catalog.ts';
import type { ImageReference } from './catalog.ts';
import { flagOf, invalid, isRecord, mergePatch, nestedOf, numberOf, recordsOf, referenced, textOf } from './kit.ts';

/** Most prize catalogues a group may have. */
export const MAX_PRIZE_CATALOGUES = 20;

/** Most prizes in one prize catalogue. */
export const MAX_PRIZES = 200;

/**
 * A prize of a prize catalogue (legacy `fidelity.prizeCatalogues[].prizes[]`). `status` is `enabled`; `medias.images.main` is the `image`, chosen from the media
 * library of the group (`null` for none; always `null` in a group without the media feature).
 */
export interface Prize {
  readonly id: string;
  readonly enabled: boolean;
  readonly name: string | null;
  readonly description: string | null;
  readonly pointsValue: number | null;
  readonly extraPrice: number | null;
  readonly redemptionConditions: string | null;
  /** The image of the prize, in the domain form of a logo. */
  readonly image: MediaLogo | null;
}

/** A prize catalogue (legacy `fidelity.prizeCatalogues[]`): the prizes a points collection gives access to. `status` is `enabled`. */
export interface PrizeCatalogue {
  readonly id: string;
  readonly enabled: boolean;
  readonly name: string | null;
  readonly prizes: readonly Prize[];
}

const prizeBody = object({
  id: optional(string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/ })),
  enabled: optional(boolean()),
  name: optional(personName(200)),
  description: optional(nullable(string({ min: 1, max: 1000, trim: true }))),
  pointsValue: optional(nullable(number({ min: 0 }))),
  extraPrice: optional(nullable(number({ min: 0 }))),
  redemptionConditions: optional(nullable(string({ min: 1, max: 1000, trim: true }))),
  image: optional(imageSchema()),
});
const shape = { enabled: optional(boolean()), prizes: optional(array(prizeBody, { max: MAX_PRIZES })) };

/**
 * Body of the creation of a prize catalogue: the name is required; `prizes` is the whole list (each prize needs a name; ids are made by the server).
 */
export const createPrizeCatalogueBody = object({ name: personName(200), ...shape });

/**
 * Body of the modification of a prize catalogue (JSON Merge Patch). `prizes`, when present, is the whole new list: a prize carrying the `id` of a stored
 * one is that prize (the fields left out keep their values, its image stays), one without `id` is new (and needs a name), a stored prize left out is deleted.
 */
export const patchPrizeCatalogueBody = object({ name: optional(personName(200)), ...shape });

type CreateBody = Infer<typeof createPrizeCatalogueBody>;
type PatchBody = Infer<typeof patchPrizeCatalogueBody>;

const newPrize = (id: string): Prize => ({ id, enabled: true, name: null, description: null, pointsValue: null, extraPrice: null, redemptionConditions: null, image: null });

/**
 * The stored `medias` of a prize: the stored value as it is when the image is the one stored (a legacy descriptor is never rewritten), otherwise the
 * descriptor of the new image in the form of the legacy (`null` for none) at `medias.images.main`, with every other key kept.
 */
function mediasOf(image: MediaLogo | null, stored: unknown): unknown {
  const images = isRecord(stored) && isRecord(stored['images']) ? stored['images'] : {};
  const current = logo.read(images['main']) as MediaLogo | null;
  if (stored !== undefined && image?._id === current?._id) {
    return stored;
  }
  return { ...(isRecord(stored) ? stored : {}), images: { ...images, main: image === null ? null : legacyLogoDescriptor(image) } };
}

/** The images of the library a body of a prize catalogue names, with the field of each (`prizes.<index>.image`). */
function imagesOf(body: { readonly prizes?: ReadonlyArray<{ readonly image?: { readonly imageId: string } | null }> | undefined }): ImageReference[] {
  return (body.prizes ?? []).flatMap((prize, index) => (prize.image == null ? [] : [{ field: `prizes.${String(index)}.image`, imageId: prize.image.imageId }]));
}

/** The prize catalogues (`/fidelity/prize-catalogues`, the prizes are part of the catalogue). Deleting one a points collection uses is refused (`409 referenced`). */
export const prizeCatalogues = defineCatalog<PrizeCatalogue, CreateBody, PatchBody>({
  name: 'prizeCatalogue',
  segment: 'fidelity/prize-catalogues',
  path: 'fidelity.prizeCatalogues',
  kind: 'array',
  limit: MAX_PRIZE_CATALOGUES,
  extraPaths: ['fidelity.pointsCollections'],
  idKey: 'id',
  // Up to 200 prizes with texts of 1000 characters each.
  bodyLimit: '1mb',
  readPermission: 'fidelity:read',
  updatePermission: 'fidelity:update',
  operations: { create: true, patch: 'PATCH', remove: true },
  createSchema: createPrizeCatalogueBody,
  patchSchema: patchPrizeCatalogueBody,
  toElement: (id, raw, anomalies) => {
    const prizes: Prize[] = [];
    for (const prize of recordsOf(raw['prizes'])) {
      if (typeof prize['id'] !== 'string') {
        anomalies.push({ kind: 'invalidElement', field: `fidelity.prizeCatalogues.${id}.prizes` });
        continue;
      }
      prizes.push({
        id: prize['id'],
        enabled: flagOf(prize['status']),
        name: textOf(prize['name']),
        description: textOf(prize['description']),
        pointsValue: numberOf(prize['pointsValue']),
        extraPrice: numberOf(prize['extraPrice']),
        redemptionConditions: textOf(prize['redemptionConditions']),
        image: logo.read(nestedOf(nestedOf(prize['medias'], '', [])['images'], '', [])['main']) as MediaLogo | null,
      });
    }
    return { id, enabled: flagOf(raw['status']), name: textOf(raw['name']), prizes };
  },
  defaults: (id) => ({ id, enabled: true, name: null, prizes: [] }),
  merge: (current, body, state) => {
    const { prizes, ...rest } = body;
    const base = mergePatch(current, rest);
    if (prizes === undefined) {
      return base;
    }
    const seen = new Set<string>();
    return {
      ...base,
      prizes: prizes.map((incoming, index) => {
        const { id, ...fields } = incoming;
        const stored = id === undefined ? undefined : current.prizes.find((prize) => prize.id === id);
        if (id !== undefined && (stored === undefined || seen.has(id))) {
          throw invalid(`prizes.${String(index)}.id`, 'incorrect');
        }
        if (stored === undefined && fields.name === undefined) {
          throw invalid(`prizes.${String(index)}.name`, 'required');
        }
        const { image, ...rest } = fields;
        const merged = mergePatch(stored ?? newPrize(state.newId()), rest);
        // The image of the library the service resolved from the id (`null` removes it); a prize that does not carry `image` keeps its own.
        const prize = image === undefined ? merged : { ...merged, image: image === null ? null : state.images!.get(image.imageId)! };
        seen.add(prize.id);
        return prize;
      }),
    };
  },
  toRaw: (element, raw) => ({
    ...raw,
    id: element.id,
    status: element.enabled,
    name: element.name,
    prizes: element.prizes.map((prize) => {
      const stored = recordsOf(raw?.['prizes']).find((candidate) => candidate['id'] === prize.id);
      return {
        ...stored,
        id: prize.id,
        status: prize.enabled,
        name: prize.name,
        description: prize.description,
        pointsValue: prize.pointsValue,
        extraPrice: prize.extraPrice,
        redemptionConditions: prize.redemptionConditions,
        medias: mediasOf(prize.image, stored?.['medias']),
      };
    }),
  }),
  imageIds: imagesOf,
  withoutMedia: (element) => ({ ...element, prizes: element.prizes.map((prize) => ({ ...prize, image: null })) }),
  guardRemove: (element, _others, state) => {
    const users = recordsOf(state.raw('fidelity.pointsCollections'))
      .filter((collection) => collection['prizesCatalogId'] === element.id)
      .map((collection) => `pointsCollections.${String(collection['id'])}`);
    if (users.length > 0) {
      throw referenced(users);
    }
  },
});
