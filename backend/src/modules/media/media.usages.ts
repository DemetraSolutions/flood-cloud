import { ObjectId } from 'mongodb';
import type { Collection, Db, Document, ObjectId as ObjectIdType } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { findMirrorCardsUsingImage } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { MAX_REPORTED_USAGES, MAX_USAGE_NAME } from './image.types.ts';
import type { ImageUsage } from './image.types.ts';

/** The paths, below `medias.images`, where a card of one collection keeps the descriptor of an image of the library; its `_id` is the id of the image in hexadecimal. */
const ID_PATHS = (...slots: readonly string[]): readonly string[] => slots.map((slot) => `medias.images.${slot}._id`);

/** A collection of the group database whose cards hold images of the library, and where. */
interface Source {
  readonly kind: Exclude<ImageUsage['kind'], 'prizeCatalogues'>;
  /** Opens the collection of the cards in the group database (a literal name, which the registry of the collections checks), or `null` when the cards are the copies of the companies and places (read only through `group-mirror.ts`). */
  readonly open: ((db: Db) => Collection<Document>) | null;
  readonly paths: readonly string[];
  /** The field that says what the card is called, and the one of its code (a product only). */
  readonly projection: Readonly<Record<string, 1>>;
}

/** The places of the group database that use an image: the products (`main` and the gallery), the categories (`main` and `icon`), the brands and the departments (`main`), the companies (the two logos of the customer app) and the points of sale (the five slots of the media manager). */
const SOURCES: readonly Source[] = Object.freeze([
  { kind: 'products', open: (db) => db.collection('products'), paths: ID_PATHS('main', 'gallery'), projection: { name: 1, code: 1 } },
  { kind: 'categories', open: (db) => db.collection('products_categories'), paths: ID_PATHS('main', 'icon'), projection: { name: 1 } },
  { kind: 'brands', open: (db) => db.collection('products_brands'), paths: ID_PATHS('main'), projection: { name: 1 } },
  { kind: 'departments', open: (db) => db.collection('products_departments'), paths: ID_PATHS('main'), projection: { name: 1 } },
  { kind: 'companies', open: null, paths: ID_PATHS('customersAppLogoLight', 'customersAppLogoDark'), projection: { name: 1 } },
  { kind: 'places', open: null, paths: ID_PATHS('logoLight', 'coverLight', 'logoKiosk', 'coverKiosk', 'productPlaceholderKiosk'), projection: { name: 1 } },
]);

/** The path, in the document of the group, of the descriptors of the prizes of every prize catalogue. */
const PRIZE_PATH = 'fidelity.prizeCatalogues.prizes.medias.images.main._id';

/** A text cut to {@link MAX_USAGE_NAME} characters, `null` for anything that is not a non-empty text. */
function shortText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? [...value.trim()].slice(0, MAX_USAGE_NAME).join('') : null;
}

/** What a card is called: the text itself, or the first non-empty text of the object of the languages. */
export function nameOf(value: unknown): string | null {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const text of Object.values(value)) {
      const found = shortText(text);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  return shortText(value);
}

/** The id of an image as the descriptors hold it: its hexadecimal form (the stored value of a legacy descriptor may also be an `ObjectId`: both are looked for). */
const idForms = (imageId: ObjectIdType): Array<string | ObjectIdType> => [imageId.toHexString(), imageId];

/** The id of a card in the text of a usage. */
const textOfId = (value: unknown): string => (value instanceof ObjectId ? value.toHexString() : typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** Reads, for an image, the cards of the group that still use it. */
export type ImageUsages = (principal: AuthPrincipal, access: GroupAccess, imageId: ObjectIdType) => Promise<ImageUsage[]>;

/**
 * Builds the search for the cards that use an image of the library: the products, categories, brands and departments of the group (the ones in the trash too: a card is a use as long as it exists), its
 * companies and points of sale, and the prize catalogues kept in the group document. One read per collection, with the paths of that collection as alternatives of one `$in` on the id of the image (a collection
 * has no index on them, so one scan serves every path), a projection of the name, a limit and a time limit; the kinds are read one after the other and the search stops when {@link MAX_REPORTED_USAGES} are
 * found. An answer that is not known (the time limit) is a `503`: never "not used".
 *
 * @param databases Database accessor.
 * @returns The search.
 */
export function createImageUsages(databases: Databases): ImageUsages {
  return async (principal, access, imageId) => {
    const found: ImageUsage[] = [];
    const wanted = { $in: idForms(imageId) };
    const db = groupDatabaseFor(principal, access, databases);
    for (const source of SOURCES) {
      const room = MAX_REPORTED_USAGES - found.length;
      if (room === 0) {
        break;
      }
      const cards = await bounded(() =>
        source.open !== null
          ? source
              .open(db)
              .find({ $or: source.paths.map((path) => ({ [path]: wanted })) }, { projection: source.projection, limit: room, maxTimeMS: LIST_MAX_TIME_MS })
              .toArray()
          : findMirrorCardsUsingImage(principal, access, databases, source.kind === 'companies' ? 'companies' : 'places', source.paths, wanted.$in, room),
      );
      for (const card of cards) {
        found.push({ kind: source.kind, id: textOfId(card['_id']), name: nameOf(card['name']), code: source.kind === 'products' ? shortText(card['code']) : null });
      }
    }
    if (found.length < MAX_REPORTED_USAGES) {
      const group = await bounded(() =>
        databases
          .common()
          .collection('groups')
          .findOne({ _id: access.groupId, [PRIZE_PATH]: wanted }, { projection: { 'fidelity.prizeCatalogues': 1 }, maxTimeMS: LIST_MAX_TIME_MS }),
      );
      for (const catalogue of prizeCataloguesUsing(group, imageId).slice(0, MAX_REPORTED_USAGES - found.length)) {
        found.push(catalogue);
      }
    }
    return found;
  };
}

/** The prize catalogues of a group document that have a prize with the image. */
function prizeCataloguesUsing(group: Document | null, imageId: ObjectIdType): ImageUsage[] {
  const catalogues: unknown = group?.['fidelity']?.['prizeCatalogues'];
  if (!Array.isArray(catalogues)) {
    return [];
  }
  const hex = imageId.toHexString();
  const uses = (descriptor: unknown): boolean => {
    const stored: unknown = typeof descriptor === 'object' && descriptor !== null ? (descriptor as Document)['_id'] : undefined;
    return stored instanceof ObjectId ? stored.equals(imageId) : stored === hex;
  };
  return (catalogues as unknown[]).flatMap((raw) => {
    const catalogue = typeof raw === 'object' && raw !== null ? (raw as Document) : {};
    const prizes: unknown = catalogue['prizes'];
    const named = Array.isArray(prizes) && (prizes as unknown[]).some((prize) => uses((prize as Document | null)?.['medias']?.['images']?.['main']));
    return named ? [{ kind: 'prizeCatalogues' as const, id: textOfId(catalogue['id'] ?? catalogue['_id']), name: nameOf(catalogue['name']), code: null }] : [];
  });
}
