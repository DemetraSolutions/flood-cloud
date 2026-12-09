import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { UserLabels } from '../auth/internal-token.ts';
import type { ReadOnlyDb } from '../db/clusters.ts';
import { OBJECT_ID_PATTERN } from '../db/names.ts';
import { HttpError } from '../http/errors.ts';
import { ENCRYPTED_TEXT_PATTERN } from './expressions.ts';
import type { ReadOptions } from './scope.ts';

/** Most categories read from the catalog of a group. */
export const MAX_CATEGORIES = 20_000;

/** Longest label taken from the configuration, in characters. */
export const MAX_LABEL_CHARS = 80;

/** C0 and C1 control characters, the directional marks and embeddings and the line and paragraph separators (the set a report refuses). */
const LABEL_CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Makes a label read from the configuration safe to show: control and bidirectional characters removed, trimmed, cut to {@link MAX_LABEL_CHARS} characters.
 *
 * @param raw The stored text.
 * @returns The label, or `null` when nothing is left.
 */
export function cleanLabel(raw: string): string | null {
  const text = [...raw.replace(LABEL_CONTROL, '').trim()].slice(0, MAX_LABEL_CHARS).join('').trim();
  return text === '' ? null : text;
}

/**
 * Picks a name from a stored copy: a text as it is, a localized object (`{ it: 'Pizza' }`) in the language asked for, else its first text.
 *
 * @param raw The stored value.
 * @param lang Two-letter language.
 * @returns The name, or `null` when there is none.
 */
export function pickName(raw: unknown, lang: string): string | null {
  if (typeof raw === 'string') {
    return cleanLabel(raw);
  }
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const names = raw as Record<string, unknown>;
  const wanted = names[lang];
  const first = Object.values(names).find((value): value is string => typeof value === 'string' && cleanLabel(value) !== null);
  return typeof wanted === 'string' && cleanLabel(wanted) !== null ? cleanLabel(wanted) : first === undefined ? null : cleanLabel(first);
}

/** What the layer needs from the categories of the catalog: their names and the kinds the sales do not carry. */
export interface CategoryReference {
  /** Name by category id (hex text). */
  readonly names: ReadonlyMap<string, string>;
  /** Categories whose `roomsSettings.type` is `food`. */
  readonly foodIds: readonly string[];
  /** Categories whose `roomsSettings.type` is `beverage`. */
  readonly beverageIds: readonly string[];
  /** Categories with a `tgm.type`, by kind (`true` is the kind `tobacco`, a text is its own kind). */
  readonly tgmIds: Readonly<Record<string, readonly string[]>>;
  /** Categories that have a `roomsSettings.percentageFee` (a finite number), `feeIds[i]` has `fees[i]`. */
  readonly feeIds: readonly string[];
  readonly fees: readonly number[];
}

/**
 * Reads the categories of the group once (only `_id`, `name`, `roomsSettings.type`, `roomsSettings.percentageFee` and `tgm.type`, at most {@link MAX_CATEGORIES}).
 * Kinds are read from the current category because the sale does not copy them (decision of 2026-11-30).
 *
 * @param db The database of the group.
 * @param lang Two-letter language of the names.
 * @param options Time limit and cancellation.
 * @returns The names and the kinds.
 */
export async function loadCategories(db: ReadOnlyDb, lang: string, options: ReadOptions): Promise<CategoryReference> {
  const found = await db
    .collection('products_categories')
    .find({}, { projection: { name: 1, 'roomsSettings.type': 1, 'roomsSettings.percentageFee': 1, 'tgm.type': 1 }, limit: MAX_CATEGORIES, maxTimeMS: options.maxTimeMs, signal: options.signal })
    .toArray();
  const names = new Map<string, string>();
  const foodIds: string[] = [];
  const beverageIds: string[] = [];
  const tgmIds: Record<string, string[]> = {};
  const feeIds: string[] = [];
  const fees: number[] = [];
  for (const category of found) {
    const id = (category['_id'] as ObjectId).toHexString();
    const name = pickName(category['name'], lang);
    if (name !== null) {
      names.set(id, name);
    }
    const rooms = (category['roomsSettings'] as Document | undefined) ?? {};
    const fee = rooms['percentageFee'];
    if (typeof fee === 'number' && Number.isFinite(fee)) {
      feeIds.push(id);
      fees.push(fee);
    }
    const dining = rooms['type'];
    if (dining === 'food') {
      foodIds.push(id);
    } else if (dining === 'beverage') {
      beverageIds.push(id);
    }
    const tgm = ((category['tgm'] as Document | undefined) ?? {})['type'];
    const kind = tgm === true ? 'tobacco' : typeof tgm === 'string' && tgm !== '' ? tgm : null;
    if (kind !== null) {
      (tgmIds[kind] ??= []).push(id);
    }
  }
  return { names, foodIds, beverageIds, tgmIds, feeIds, fees };
}

/**
 * Reads the names of the companies of the perimeter (only `_id` and `name`).
 *
 * @param db The database of the group.
 * @param companyIds Company ids as hex text (an entry that is not an id is ignored).
 * @param lang Two-letter language of the names.
 * @param options Time limit and cancellation.
 * @returns The name by company id.
 */
export async function loadCompanyNames(db: ReadOnlyDb, companyIds: readonly string[], lang: string, options: ReadOptions): Promise<Map<string, string>> {
  const ids = [...new Set(companyIds)].filter((id) => OBJECT_ID_PATTERN.test(id)).map((id) => ObjectId.createFromHexString(id));
  const names = new Map<string, string>();
  if (ids.length === 0) {
    return names;
  }
  const found = await db.collection('companies').find({ _id: { $in: ids } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: options.maxTimeMs, signal: options.signal }).toArray();
  for (const company of found) {
    const name = pickName(company['name'], lang);
    if (name !== null) {
      names.set((company['_id'] as ObjectId).toHexString(), name);
    }
  }
  return names;
}

/** Most bundle products read from the catalog of a group. */
export const MAX_BUNDLES = 20_000;

/** Most components of all the bundles read (a group that has more is refused, not cut). */
export const MAX_BUNDLE_COMPONENTS = 200_000;

/** Most ids (priced bundles, categories with a fee) that are written into a pipeline: it is sent for every slice. */
export const MAX_EMBEDDED_IDS = 5000;

/** How many levels of bundles inside bundles are priced (a bundle in a bundle is level 1): deeper than this the bundle has no cost. */
export const MAX_BUNDLE_DEPTH = 5;

/** Most products asked in one read of the costs of the components. */
const COST_CHUNK = 5000;

/** The unit average cost of the bundle products: `ids[i]` costs `costs[i]` (a bundle that cannot be priced is not in the lists). */
export interface BundleCosts {
  readonly ids: readonly string[];
  readonly costs: readonly number[];
}

/** A component of a bundle as the catalog stores it. */
export interface BundleComponent {
  /** Product id (hex text). */
  readonly id: string;
  readonly quantity: unknown;
  /** Waste in percent, `null` when none. */
  readonly waste: unknown;
}

/** A stored id (`ObjectId` or a text of 24 hex characters) as hex text, `null` for anything else. */
function hexOf(value: unknown): string | null {
  const hex = value instanceof ObjectId ? value.toHexString() : value;
  return typeof hex === 'string' && OBJECT_ID_PATTERN.test(hex) ? hex : null;
}

/**
 * The unit average cost of every bundle that can be priced: the sum over its components of `quantity x unit cost x (1 + waste / 100)`, where the unit cost
 * of a component that is itself a bundle is its own price (recursive, at most {@link MAX_BUNDLE_DEPTH} levels, a cycle has no price). A component with no
 * cost, an invalid quantity or an invalid id makes the whole bundle unpriced (never a guess, never an error). The waste that is not a finite number is none.
 *
 * @param bundles The components of every bundle product, by product id.
 * @param unitCosts The average cost of the products that are not bundles, by product id.
 * @returns The cost of the bundles that can be priced, by product id.
 */
export function priceBundles(bundles: ReadonlyMap<string, readonly BundleComponent[] | null>, unitCosts: ReadonlyMap<string, number>): Map<string, number> {
  const memo = new Map<string, number | null>();
  const visiting = new Set<string>();
  const price = (id: string, level: number): number | null => {
    const key = `${id}|${String(level)}`;
    if (memo.has(key)) {
      return memo.get(key) as number | null;
    }
    let result: number | null = null;
    const components = bundles.get(id) ?? null;
    if (components !== null && level <= MAX_BUNDLE_DEPTH && !visiting.has(id) && components.length > 0) {
      visiting.add(id);
      let sum: number | null = 0;
      for (const component of components) {
        const unit = bundles.has(component.id) ? price(component.id, level + 1) : (unitCosts.get(component.id) ?? null);
        const { quantity, waste } = component;
        if (unit === null || typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) {
          sum = null;
          break;
        }
        sum += quantity * unit * (1 + (typeof waste === 'number' && Number.isFinite(waste) ? waste : 0) / 100);
      }
      visiting.delete(id);
      result = sum !== null && Number.isFinite(sum) ? sum : null;
    }
    memo.set(key, result);
    return result;
  };
  const priced = new Map<string, number>();
  for (const id of [...bundles.keys()].sort()) {
    const cost = price(id, 0);
    if (cost !== null) {
      priced.set(id, cost);
    }
  }
  return priced;
}

/**
 * Reads the bundle products of the group (the ones that have components: only `bundleProducts._id`, `.quantity` and `.waste`, at most {@link MAX_BUNDLES}) and the
 * current average cost of their components (`lastAveragePrice.total.averagePrice`, nothing else of a product), and prices the bundles ({@link priceBundles}).
 * A component whose id is not an id is a component the bundle cannot be priced with.
 *
 * @param db The database of the group.
 * @param options Time limit and cancellation.
 * @returns The unit cost of the bundles that can be priced.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when the group has more than {@link MAX_BUNDLES} bundle products.
 */
export async function loadBundleCosts(db: ReadOnlyDb, options: ReadOptions): Promise<BundleCosts> {
  const found = await db
    .collection('products')
    .find({ 'bundleProducts.0': { $exists: true } }, { projection: { 'bundleProducts._id': 1, 'bundleProducts.quantity': 1, 'bundleProducts.waste': 1 }, limit: MAX_BUNDLES + 1, maxTimeMS: options.maxTimeMs, signal: options.signal })
    .toArray();
  if (found.length > MAX_BUNDLES) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many bundle products to price');
  }
  const bundles = new Map<string, BundleComponent[] | null>();
  let read = 0;
  for (const product of found) {
    const components = Array.isArray(product['bundleProducts']) ? (product['bundleProducts'] as unknown[]) : [];
    read += components.length;
    if (read > MAX_BUNDLE_COMPONENTS) {
      throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many bundle components to price');
    }
    const parsed: BundleComponent[] = [];
    let valid = true;
    for (const raw of components) {
      const component = (typeof raw === 'object' && raw !== null ? raw : {}) as Document;
      const id = hexOf(component['_id']);
      if (id === null) {
        valid = false;
      } else {
        parsed.push({ id, quantity: component['quantity'], waste: component['waste'] });
      }
    }
    bundles.set((product['_id'] as ObjectId).toHexString(), valid ? parsed : null);
  }
  const wanted = [...new Set([...bundles.values()].flatMap((components) => (components ?? []).map((component) => component.id)))].filter((id) => !bundles.has(id)).sort();
  const unitCosts = new Map<string, number>();
  for (let start = 0; start < wanted.length; start += COST_CHUNK) {
    const chunk = wanted.slice(start, start + COST_CHUNK);
    const products = await db
      .collection('products')
      .find({ _id: { $in: chunk.map((id) => ObjectId.createFromHexString(id)) } }, { projection: { 'lastAveragePrice.total.averagePrice': 1 }, limit: chunk.length, maxTimeMS: options.maxTimeMs, signal: options.signal })
      .toArray();
    for (const product of products) {
      const average = (((product['lastAveragePrice'] as Document | undefined) ?? {})['total'] as Document | undefined)?.['averagePrice'];
      // a cost of 0 is no cost (a new product starts with 0): a bundle with such a component cannot be priced
      if (typeof average === 'number' && Number.isFinite(average) && average !== 0) {
        unitCosts.set((product['_id'] as ObjectId).toHexString(), average);
      }
    }
  }
  const priced = priceBundles(bundles, unitCosts);
  if (priced.size > MAX_EMBEDDED_IDS) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many priced bundle products');
  }
  return { ids: [...priced.keys()], costs: [...priced.values()] };
}

/** What the answer needs of the users of the group: their names (never of a hidden user) and who is hidden in the statistics. */
export interface UserReference {
  /** Label by user id (hex text): "surname name" when one of them is set, else the user name (only the user name when the token asks for `userName`). */
  readonly names: ReadonlyMap<string, string>;
  /** Users with `hiddenInStats`. */
  readonly hidden: ReadonlySet<string>;
}

/**
 * The only fields of a user the layer reads: an allowlist (never the password, the PIN, the tokens, the e-mail, the telephone or the picture).
 * `permissions.hiddenInStats` is the residue of the old form of the setting, used only while `settings.hiddenInStats` is missing.
 */
export const USER_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ _id: 1, name: 1, surname: 1, userName: 1, 'settings.hiddenInStats': 1, 'permissions.hiddenInStats': 1 });

/** The projection of the users for a way of naming them: with `userName` the personal name and surname are not even read from the database. */
const NAMED_USER_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ _id: 1, userName: 1, 'settings.hiddenInStats': 1, 'permissions.hiddenInStats': 1 });

const ENCRYPTED = new RegExp(ENCRYPTED_TEXT_PATTERN);

/** A personal text of a user in clear, cleaned; `null` when it is missing, not a text, empty or still encrypted by the legacy platform (never shown). */
function personal(raw: unknown): string | null {
  return typeof raw === 'string' && !ENCRYPTED.test(raw.trim()) ? cleanLabel(raw) : null;
}

/**
 * Reads the users of the answer, strictly inside the group of the token (a user of another group is never found, whatever the id says).
 *
 * @param common The common database.
 * @param groupId The group id from the token.
 * @param userIds User ids as hex text (an entry that is not an id is ignored).
 * @param options Time limit and cancellation.
 * @param labels How a user is named: `full` ("surname name" when one of them is set, else the user name) or `userName` (only the user name, absent when the user has none).
 * @returns The label of each user found and the users that are hidden in the statistics.
 */
export async function loadUsers(common: ReadOnlyDb, groupId: string, userIds: readonly string[], options: ReadOptions, labels: UserLabels): Promise<UserReference> {
  const ids = [...new Set(userIds)].filter((id) => OBJECT_ID_PATTERN.test(id)).map((id) => ObjectId.createFromHexString(id));
  const names = new Map<string, string>();
  const hidden = new Set<string>();
  if (ids.length === 0) {
    return { names, hidden };
  }
  const found = await common
    .collection('users')
    .find({ groupId: ObjectId.createFromHexString(groupId), _id: { $in: ids } }, { projection: { ...(labels === 'full' ? USER_PROJECTION : NAMED_USER_PROJECTION) }, limit: ids.length, maxTimeMS: options.maxTimeMs, signal: options.signal })
    .toArray();
  for (const user of found) {
    const id = (user['_id'] as ObjectId).toHexString();
    // `userName`: the name of the person is never read into the label
    const full = labels === 'full' ? cleanLabel([personal(user['surname']), personal(user['name'])].filter((part) => part !== null).join(' ')) : null;
    const label = full ?? personal(user['userName']);
    const settings = (user['settings'] as Document | undefined) ?? {};
    const residue = ((user['permissions'] as Document | undefined) ?? {})['hiddenInStats'];
    if (typeof settings['hiddenInStats'] === 'boolean' ? settings['hiddenInStats'] : residue === true) {
      // a hidden user is never named: only the flag leaves
      hidden.add(id);
    } else if (label !== null) {
      names.set(id, label);
    }
  }
  return { names, hidden };
}

/**
 * Reads the current names of the products the winnings are for (only `_id`, `code` and `name`), as `code - name` like the product dimension of the lines (the name alone
 * or the code alone when only one is there). A product that is gone or has neither is not in the answer: its row has no label.
 *
 * @param db The database of the group.
 * @param productIds Product ids as hex text (an entry that is not an id is ignored).
 * @param lang Two-letter language of the names.
 * @param options Time limit and cancellation.
 * @returns The label by product id.
 */
export async function loadProductLabels(db: ReadOnlyDb, productIds: readonly string[], lang: string, options: ReadOptions): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)].filter((id) => OBJECT_ID_PATTERN.test(id)).map((id) => ObjectId.createFromHexString(id));
  const labels = new Map<string, string>();
  if (ids.length === 0) {
    return labels;
  }
  const found = await db.collection('products').find({ _id: { $in: ids } }, { projection: { code: 1, name: 1 }, limit: ids.length, maxTimeMS: options.maxTimeMs, signal: options.signal }).toArray();
  for (const product of found) {
    const code = typeof product['code'] === 'string' ? cleanLabel(product['code']) : null;
    const name = pickName(product['name'], lang);
    const label = code !== null && name !== null ? `${code} - ${name}` : (name ?? code);
    if (label !== null) {
      labels.set((product['_id'] as ObjectId).toHexString(), label);
    }
  }
  return labels;
}
