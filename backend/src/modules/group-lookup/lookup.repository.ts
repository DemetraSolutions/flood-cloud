import { withScope } from '../../shared/security/scope/scope-filters.ts';
import { categoriesVisibleTo } from '../product-categories/categories.availability.ts';
import type { Collection, Document, Filter, ObjectId } from 'mongodb';
import { bounded } from '../../shared/security/scope/bounded.ts';
import type { Databases } from '../../db/databases.ts';
import { localizedName } from '../../db/localized-name.ts';
import { LIST_MAX_TIME_MS, listPipeline, listSearch, pageOf } from '../../shared/http/list.ts';
import type { ListPage, ListParams } from '../../shared/http/list.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { LOOKUP_LIST, LOOKUP_NAME } from './lookup.list.ts';

/** What the compact read of one collection selects, shows and sorts by. */
interface LookupSource {
  /** Documents kept before anything else (trash, kind of contact…). */
  readonly filter: Filter<Document>;
  /** Stored fields the name is made of: the only ones read. */
  readonly fields: Readonly<Record<string, 1>>;
  /** Stored fields to return besides the name. */
  readonly extra: Readonly<Record<string, 1>>;
  /** Expression of the name to show, over the projected fields. */
  readonly name: Document;
}

/** What a read of the products can be narrowed to, besides the ids. */
export interface ProductsNarrowing {
  /** Legacy product type, from an allowlist. */
  readonly type?: string;
  /** `true`: only the variant products (`variant.status` exactly `true`, the modifiers of a category); `false`: only the others. Absent: both. */
  readonly modifier?: boolean;
  /** Only the products that have this category (`categories`, as an `ObjectId` or as the text some older clients wrote). */
  readonly categoryId?: ObjectId;
}

/** The legacy encrypted format of a personal text (`<ciphertext hex>$<iv hex>`): never shown, since the key is not ours. */
export const ENCRYPTED = '^([0-9a-f]{32})+\\$[0-9a-f]{32}$';

/**
 * An aggregation expression that gives a text field of a contact as a trimmed non-empty string, or `null` when it is missing, not a text, empty or in the legacy encrypted format.
 *
 * @param field The field with its `$`, for example `'$companyName'`.
 */
export function clearText(field: string): Document {
  const text = { $trim: { input: field } };
  return {
    $let: {
      vars: { text: { $cond: [{ $eq: [{ $type: field }, 'string'] }, text, ''] } },
      in: { $cond: [{ $or: [{ $eq: ['$$text', ''] }, { $regexMatch: { input: '$$text', regex: ENCRYPTED } }] }, null, '$$text'] },
    },
  };
}

/**
 * The display name of a contact: the company name when it has one, else name and surname (the parts that are in clear), else `null`. Personal
 * data in the legacy encrypted format are never shown.
 */
export function contactName(): Document {
  return {
    $let: {
      vars: { company: clearText('$companyName'), first: clearText('$name'), last: clearText('$surname') },
      in: {
        $ifNull: [
          '$$company',
          {
            $let: {
              vars: { person: { $trim: { input: { $concat: [{ $ifNull: ['$$first', ''] }, ' ', { $ifNull: ['$$last', ''] }] } } } },
              in: { $cond: [{ $eq: ['$$person', ''] }, null, '$$person'] },
            },
          },
        ],
      },
    },
  };
}

/** Compact, read-only reads of the group catalogs the backoffice selectors need (the `products`, `products_categories`, `contacts` and `contacts_groups` of the group database). */
export interface LookupRepository {
  /**
   * A page of the products of a group that are not in the trash: id, name in the given language and type.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group, which fixes the database and the cluster.
   * @param params Validated list parameters.
   * @param language Language of the name to show.
   * @param ids Restricts the read to these ids, or `null`.
   * @param narrowing Optional narrowing by type and by being a variant product.
   */
  products(principal: AuthPrincipal, access: GroupAccess, params: ListParams, language: string, ids: readonly ObjectId[] | null, narrowing: ProductsNarrowing): Promise<ListPage>;
  /** A page of the product categories of a group that are not in the trash and that the caller reaches: a company or place administrator sees only the categories for every place or for a place of his perimeter (same parameters as `products`, without narrowing). */
  categories(principal: AuthPrincipal, access: GroupAccess, params: ListParams, language: string, ids: readonly ObjectId[] | null): Promise<ListPage>;
  /** A page of the customers of a group that are not in the trash, by display name (company name, else name and surname). */
  customers(principal: AuthPrincipal, access: GroupAccess, params: ListParams, ids: readonly ObjectId[] | null): Promise<ListPage>;
  /** A page of the suppliers of a group (contacts with `supplier: true`, not in the trash), by display name, with the name and id of the price lists the contact has (`companyLists`); nothing else of the contact is read. */
  suppliers(principal: AuthPrincipal, access: GroupAccess, params: ListParams, ids: readonly ObjectId[] | null): Promise<ListPage>;
  /** A page of the contact groups of a group (they have no trash), by name. */
  contactGroups(principal: AuthPrincipal, access: GroupAccess, params: ListParams, ids: readonly ObjectId[] | null): Promise<ListPage>;
  /** A page of the e-mail templates of a group that are not in the trash, by name (only `_id` and `name` are read: never the text or the HTML). */
  emailTemplates(principal: AuthPrincipal, access: GroupAccess, params: ListParams, ids: readonly ObjectId[] | null): Promise<ListPage>;
  /**
   * The language codes the group declares (`settings.languages` in `common.groups`), as stored.
   *
   * @param access Verified access to the group.
   * @returns The stored value when it is a list, `null` when the group has none.
   */
  languages(access: GroupAccess): Promise<readonly unknown[] | null>;
}

/** Reads one page: only the fields of the name travel down the pipeline, and the name is computed before search, order and cursor. */
async function readPage(collection: Collection<Document>, source: LookupSource, params: ListParams, ids: readonly ObjectId[] | null): Promise<ListPage> {
  const documents = await collection
    .aggregate(
      [
        { $match: ids === null ? source.filter : { ...source.filter, _id: { $in: [...ids] } } },
        { $project: { ...source.fields, ...source.extra } },
        { $addFields: { [LOOKUP_NAME]: source.name } },
        ...listPipeline(listSearch(params, LOOKUP_LIST), params, LOOKUP_LIST, { [LOOKUP_NAME]: 1, ...source.extra }),
      ],
      { maxTimeMS: LIST_MAX_TIME_MS },
    )
    .toArray();
  return pageOf(documents, params);
}

/**
 * Builds the compact-read repository over the group database, which is opened only through a verified group access (so the cluster and the
 * database come from the access, never from the request). Nothing is written.
 *
 * @param databases Database accessor.
 */
export function createLookupRepository(databases: Databases): LookupRepository {
  const group = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases);
  const NOT_TRASHED = { trash: { $ne: true } };
  return {
    products: async (principal, access, params, language, ids, narrowing) => {
      // A category the caller does not reach is answered like one that does not exist: nothing.
      if (narrowing.categoryId !== undefined && (await bounded(() => group(principal, access).collection('products_categories').findOne(withScope(categoriesVisibleTo(principal), { _id: narrowing.categoryId! }), { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))) === null) {
        return pageOf([], params);
      }
      return readPage(
        group(principal, access).collection('products'),
        { filter: withScope(categoriesVisibleTo(principal), { ...NOT_TRASHED, ...(narrowing.type === undefined ? {} : { type: narrowing.type }), ...(narrowing.modifier === undefined ? {} : { 'variant.status': narrowing.modifier ? true : { $ne: true } }), ...(narrowing.categoryId === undefined ? {} : { categories: { $in: [narrowing.categoryId, narrowing.categoryId.toHexString()] } }) }), fields: { name: 1 }, extra: { type: 1 }, name: localizedName(language) },
        params,
        ids,
      );
    },
    categories: (principal, access, params, language, ids) =>
      readPage(group(principal, access).collection('products_categories'), { filter: withScope(categoriesVisibleTo(principal), NOT_TRASHED), fields: { name: 1 }, extra: {}, name: localizedName(language) }, params, ids),
    customers: (principal, access, params, ids) =>
      readPage(
        group(principal, access).collection('contacts'),
        { filter: { ...NOT_TRASHED, customer: true }, fields: { companyName: 1, name: 1, surname: 1 }, extra: {}, name: contactName() },
        params,
        ids,
      ),
    suppliers: (principal, access, params, ids) =>
      readPage(
        group(principal, access).collection('contacts'),
        { filter: { ...NOT_TRASHED, supplier: true }, fields: { companyName: 1, name: 1, surname: 1, 'companyLists.id': 1, 'companyLists.name': 1 }, extra: { 'companyLists.id': 1, 'companyLists.name': 1 }, name: contactName() },
        params,
        ids,
      ),
    emailTemplates: (principal, access, params, ids) =>
      readPage(
        group(principal, access).collection('email_templates'),
        { filter: NOT_TRASHED, fields: { name: 1 }, extra: {}, name: { $cond: [{ $eq: [{ $type: '$name' }, 'string'] }, '$name', null] } },
        params,
        ids,
      ),
    languages: async (access) => {
      const found = await databases.common().collection('groups').findOne({ _id: access.groupId }, { projection: { 'settings.languages': 1 }, maxTimeMS: LIST_MAX_TIME_MS });
      const languages: unknown = (found?.['settings'] as { languages?: unknown } | undefined)?.languages;
      return Array.isArray(languages) ? (languages as unknown[]) : null;
    },
    contactGroups: (principal, access, params, ids) =>
      readPage(
        group(principal, access).collection('contacts_groups'),
        { filter: {}, fields: { name: 1 }, extra: {}, name: { $cond: [{ $eq: [{ $type: '$name' }, 'string'] }, '$name', null] } },
        params,
        ids,
      ),
  };
}
