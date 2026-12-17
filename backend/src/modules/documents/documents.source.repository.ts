import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { readInvoiceCompany, readPlaceCashStorages } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { isRecord, flagOf } from '../groups/catalogs/kit.ts';
import { pricesOf } from '../products/products.pricing.ts';
import { lotsOf, trackingOf } from '../products/products.tracking.ts';
import { COUNTERPART_PROJECTION } from '../sales/sales.invoice.repository.ts';
import { objectIdOrNull } from '../sales/sales.document.ts';
import { MAX_DOCUMENT_LINES } from './documents.limits.ts';
import type { CalcProduct } from './documents.calc.ts';

/**
 * What the calculation and the copies of a document written by hand read from the database (step DOC3): the company, the customer and the products of the lines. Every read is bounded, has a time limit, never reads what the group has in the trash and names the
 * fields it needs: nothing else of a product, a contact or a company reaches a document. The perimeter of the caller (company and point of sale) is checked by the service before, with the directory of the group.
 */
export interface DocumentsSourceRepository {
  /**
   * The company as an invoice copies it (the fixed projection of `readInvoiceCompany`).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param companyId The company, already checked against the perimeter.
   * @returns The company, or `null` when it is not of the group.
   */
  findCompany(principal: ScopeHolder, access: GroupAccess, companyId: ObjectId): Promise<Document | null>;
  /**
   * The customer (or supplier) as a document copies it, with the price list of the contact (`listId`) and the flags that say what it is (`customer`, `supplier`).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param contactId The contact.
   * @returns The contact, or `null` when it does not exist or is in the trash.
   */
  findContact(principal: ScopeHolder, access: GroupAccess, contactId: ObjectId): Promise<Document | null>;
  /**
   * The warehouses of a point of sale: all of them and the one of the cash desks.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param placeId The point of sale, already checked against the perimeter.
   * @returns The ids of its storages (none when the point of sale has none) and the last one of the cash desks (`null` when there is none).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findStorages(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<{ readonly all: readonly ObjectId[]; readonly cash: ObjectId | null }>;
  /**
   * The dealer of the group (`groups.dealerId` in the common database): the hub of a company that is a dealer's one carries the invoices of that dealer's groups only.
   *
   * @param access The verified group access.
   * @returns The dealer; `null` when the group has none.
   */
  findDealerId(access: GroupAccess): Promise<ObjectId | null>;
  /**
   * The products the lines name, as the calculation reads them.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param ids The ids of the products (at most {@link MAX_DOCUMENT_LINES}).
   * @returns The products that exist and are not in the trash; the others are simply missing.
   */
  findProducts(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<CalcProduct[]>;
}

/** The fields of a product a line reads: its identity, the stock flag, the components of a kit, the unit of load and its prices. */
const PRODUCT_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  code: 1,
  name: 1,
  type: 1,
  categories: 1,
  departmentId: 1,
  generic: 1,
  'availability.warehouse': 1,
  'bundleProducts._id': 1,
  'bundleProducts.quantity': 1,
  'bundleProducts.waste': 1,
  measureConversionRatio: 1,
  measureLoad: 1,
  prices: 1,
  tracking: 1,
  lots: 1,
});

/** A product of the database as the calculation reads it: every field tolerantly, a component with no id left out. */
export function calcProductOf(document: Document): CalcProduct {
  const availability = isRecord(document['availability']) ? document['availability'] : {};
  const bundle = Array.isArray(document['bundleProducts']) ? (document['bundleProducts'] as unknown[]).filter(isRecord) : [];
  return {
    id: document['_id'] as ObjectId,
    code: document['code'],
    name: document['name'],
    type: document['type'],
    categories: document['categories'],
    departmentId: document['departmentId'],
    generic: flagOf(document['generic']),
    warehouse: availability['warehouse'] === true,
    bundleProducts: bundle.flatMap((component) => {
      const id = objectIdOrNull(component['_id']);
      return id === null ? [] : [{ _id: id, quantity: component['quantity'], waste: component['waste'] }];
    }),
    conversionRatio: document['measureConversionRatio'],
    loadUnit: document['measureLoad'],
    prices: pricesOf(document['prices']),
    ...(trackingOf(document) === 'none' ? {} : { tracking: trackingOf(document), lots: lotsOf(document['lots']) }),
  };
}

/**
 * Builds the repository of the sources of a document over a database accessor.
 *
 * @param databases Database accessor.
 */
export function createDocumentsSourceRepository(databases: Databases): DocumentsSourceRepository {
  return {
    findCompany: (principal, access, companyId) => bounded(() => readInvoiceCompany(principal, access, databases, companyId, { excludeTrash: true })),

    findContact: (principal, access, contactId) =>
      bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('contacts')
          .findOne({ _id: contactId, trash: { $ne: true } }, { projection: { ...COUNTERPART_PROJECTION, listId: 1, customer: 1, supplier: 1 }, maxTimeMS: LIST_MAX_TIME_MS }),
      ),

    findStorages: async (principal, access, placeId) => {
      const place = await bounded(() => readPlaceCashStorages(principal, access, databases, placeId));
      const storages = Array.isArray(place?.['storages']) ? (place['storages'] as unknown[]).filter(isRecord) : [];
      const all = storages.flatMap((storage) => {
        const id = objectIdOrNull(storage['id']);
        return id === null ? [] : [id];
      });
      const cash = storages.flatMap((storage) => (storage['cash'] === true ? [objectIdOrNull(storage['id'])] : [])).filter((id): id is ObjectId => id !== null);
      return { all, cash: cash.at(-1) ?? null };
    },

    findDealerId: async (access) => {
      const group = await bounded(() => databases.common().collection('groups').findOne({ _id: access.groupId }, { projection: { dealerId: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      return objectIdOrNull(group?.['dealerId']);
    },

    findProducts: async (principal, access, ids) => {
      if (ids.length === 0) {
        return [];
      }
      if (ids.length > MAX_DOCUMENT_LINES || !ids.every((id) => id instanceof ObjectId)) {
        throw new Error('A read of the products of a document needs at most the ids of its lines');
      }
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: [...ids] }, trash: { $ne: true } }, { projection: { ...PRODUCT_PROJECTION }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map(calcProductOf);
    },
  };
}
