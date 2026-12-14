import { Binary, ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { UserScope } from '../../shared/security/scope/scope.ts';
import { COUNTERPART_PROJECTION } from '../sales/sales.invoice.repository.ts';
import { listOf } from '../sales/sales.document.ts';
import { salesPerimeter } from '../sales/sales.filters.ts';
import { vatNumberOf } from './documents.passive.parse.ts';
import type { PassiveId } from './documents.passive.parse.ts';
import type { PassiveKind } from './documents.passive.file.ts';

/**
 * The reads and the writes of the passive invoices that are not the ones of a document (`doc/Tasks.md` step DOC6): the company a file is addressed to, the contacts and the products its lines may be matched to, the duplicate of an invoice, and the original files, which live in their own
 * collection `passive_invoice_files` of the group database. Every read is bounded, never reads what the group has in the trash and names the fields it needs; the group is the one of the verified access.
 *
 * @module
 */

/** A company of the group a file may be addressed to. */
export interface CustomerCompany {
  readonly id: ObjectId;
  readonly name: string | null;
}

/** The original file of a passive invoice as it is stored. */
export interface PassiveFile {
  readonly id: ObjectId;
  readonly documentId: ObjectId;
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly kind: PassiveKind;
  readonly sha256: string;
  readonly size: number;
  readonly content: Buffer;
  /** The user who uploaded it, and when. */
  readonly uploadedBy: ObjectId;
  readonly uploadedAt: Date;
}

/** The codes a read of the products looks for. */
export interface ProductCodes {
  /** The supplier (a contact of the group), `null` when the supplier is not there yet: then no supplier code can match. */
  readonly supplierId: ObjectId | null;
  /** The codes of the lines, to be found among the codes the products have for that supplier. */
  readonly supplierCodes: readonly string[];
  /** The barcodes of the lines. */
  readonly barcodes: readonly string[];
}

/** A product a code was found on: only what the matching and the proposal need. */
export interface ProductCandidate {
  readonly id: ObjectId;
  readonly code: string | null;
  readonly name: string | null;
  /** The codes this product has for the supplier asked for. */
  readonly supplierCodes: readonly string[];
  readonly barcodes: readonly string[];
}

/** The passive invoices' data of a group. */
export interface PassiveRepository {
  /**
   * The company of the group a file is addressed to: the one whose VAT number (with the country) is the one of the customer of the file, else the one whose tax code is. Only a company inside the perimeter of the caller (a company administrator reaches his companies, a place administrator
   * the companies of his points of sale) is found, and one in the trash never.
   *
   * @returns The company, `null` when there is none (the same answer whether it does not exist, is of another group or is out of the perimeter).
   */
  findCustomer(principal: ScopeHolder & { readonly scope: UserScope }, access: GroupAccess, id: PassiveId): Promise<CustomerCompany | null>;
  /**
   * Whether a point of sale is one of the company and inside the perimeter of the caller (a company administrator reaches the points of sale of his companies, a place administrator his own); one in the trash never is.
   *
   * @returns `true` when the point of sale may be named; the same answer whether it does not exist, belongs to another company or is out of the perimeter.
   */
  findPlace(principal: ScopeHolder & { readonly scope: UserScope }, access: GroupAccess, placeId: ObjectId, companyId: ObjectId): Promise<boolean>;
  /**
   * The contacts of the group that have the VAT number (with its country) or the tax code of a supplier, not in the trash: the ones that match the VAT number first, then the ones that match the tax code, each by age; at most five.
   *
   * @returns The contacts as a document copies them, with the flags `supplier` and `customer`.
   */
  findSuppliers(principal: ScopeHolder, access: GroupAccess, id: PassiveId): Promise<Document[]>;
  /** The products that have one of the codes of the lines for the supplier, or one of their barcodes, not in the trash; at most 1000. */
  findProducts(principal: ScopeHolder, access: GroupAccess, codes: ProductCodes): Promise<ProductCandidate[]>;
  /** The passive invoice of a company that has a key (`floodCloud.passive.key`), whoever wrote it. `null` when there is none. */
  findDuplicate(principal: ScopeHolder, access: GroupAccess, key: string): Promise<{ readonly id: ObjectId } | null>;
  /** Whether a document is inside the perimeter of the caller (so it may be named in an answer). */
  isVisible(principal: ScopeHolder & { readonly scope: UserScope }, access: GroupAccess, id: ObjectId): Promise<boolean>;
  /** Inserts the original file of a document. */
  insertFile(principal: ScopeHolder, access: GroupAccess, file: PassiveFile): Promise<void>;
  /** The original file of a document, `null` when there is none. */
  findFile(principal: ScopeHolder, access: GroupAccess, documentId: ObjectId): Promise<PassiveFile | null>;
  /** Removes the original file of a document; `true` when there was one. */
  removeFile(principal: ScopeHolder, access: GroupAccess, documentId: ObjectId): Promise<boolean>;
}

/** Most contacts and products one read returns. */
const MAX_SUPPLIERS = 5;
const MAX_PRODUCTS = 1000;

/** The text of a stored value, `null` when it is not a text. */
const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The id of a stored reference, whether it is an `ObjectId` or its hexadecimal text. */
const referenceOf = (value: unknown): string | null => (value instanceof ObjectId ? value.toHexString() : typeof value === 'string' ? value : null);

/**
 * Builds the repository over a database accessor.
 *
 * @param databases Database accessor (the one bound to the session of a transaction for the writes).
 */
export function createPassiveRepository(databases: Databases): PassiveRepository {
  const documents = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('documents');
  const files = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('passive_invoice_files');
  return {
    findCustomer: async (principal, access, id) => {
      const vat = vatNumberOf(id);
      const taxCodes = id.taxCode === null ? [] : [id.taxCode];
      const { scope } = principal;
      let perimeter: Filter<Document> = {};
      if (scope.kind === 'companies') {
        perimeter = { _id: { $in: [...scope.companyIds] } };
      } else if (scope.kind === 'places') {
        // A place administrator has at least one point of sale (without one his scope is `none`).
        const places = await groupMirror(principal, access, databases, 'places').find({ _id: { $in: [...scope.placeIds] }, trash: { $ne: true } }, { projection: { companyId: 1 }, limit: scope.placeIds.length });
        perimeter = { _id: { $in: places.map((place) => place['companyId'] as ObjectId) } };
      } else if (scope.kind === 'none') {
        return null;
      }
      const found = await groupMirror(principal, access, databases, 'companies').find(
        { $and: [perimeter, { trash: { $ne: true } }, { $or: [...(vat === null ? [] : [{ code: vat }]), ...(taxCodes.length === 0 ? [] : [{ code2: { $in: taxCodes } }])] }] },
        { projection: { _id: 1, name: 1, code: 1, code2: 1 }, limit: MAX_SUPPLIERS, sort: { _id: 1 } },
      );
      const byVat = found.find((company) => vat !== null && company['code'] === vat);
      const chosen = byVat ?? found[0];
      return chosen === undefined ? null : { id: chosen['_id'] as ObjectId, name: textOf(chosen['name']) };
    },

    findPlace: async (principal, access, placeId, companyId) => {
      const { scope } = principal;
      if ((scope.kind === 'places' || scope.kind === 'companies') && !scope.placeIds.some((id) => id.equals(placeId))) {
        return false;
      }
      if (scope.kind === 'none') {
        return false;
      }
      const found = await groupMirror(principal, access, databases, 'places').find({ _id: placeId, companyId, trash: { $ne: true } }, { projection: { _id: 1 }, limit: 1 });
      return found.length === 1;
    },

    findSuppliers: async (principal, access, id) => {
      const vat = vatNumberOf(id);
      const taxCodes = id.taxCode === null ? [] : [id.taxCode];
      const conditions: Filter<Document>[] = [...(vat === null ? [] : [{ companyCode: vat }]), ...(taxCodes.length === 0 ? [] : [{ companyCode2: { $in: taxCodes } }, { code: { $in: taxCodes } }])];
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('contacts')
          .find({ trash: { $ne: true }, $or: conditions }, { projection: { ...COUNTERPART_PROJECTION, customer: 1, supplier: 1 }, sort: { _id: 1 }, limit: MAX_SUPPLIERS * 3, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      // The ones that match the VAT number come first, whatever their age.
      const rank = (contact: Document): number => (vat !== null && contact['companyCode'] === vat ? 0 : 1);
      return found.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_SUPPLIERS);
    },

    findProducts: async (principal, access, codes) => {
      const conditions: Filter<Document>[] = [
        ...(codes.supplierId === null || codes.supplierCodes.length === 0 ? [] : [{ suppliers: { $elemMatch: { id: { $in: [codes.supplierId, codes.supplierId.toHexString()] }, code: { $in: [...codes.supplierCodes] } } } }]),
        ...(codes.barcodes.length === 0 ? [] : [{ 'barcode.value': { $in: [...codes.barcodes] } }]),
      ];
      if (conditions.length === 0) {
        return [];
      }
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ trash: { $ne: true }, $or: conditions }, { projection: { code: 1, name: 1, 'suppliers.id': 1, 'suppliers.code': 1, 'barcode.value': 1 }, limit: MAX_PRODUCTS, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((product): ProductCandidate => {
        const name: unknown = product['name'];
        const first = typeof name === 'object' && name !== null ? Object.values(name as Record<string, unknown>).find((value) => typeof value === 'string' && value !== '') : name;
        return {
          id: product['_id'] as ObjectId,
          code: textOf(product['code']),
          name: textOf(first),
          supplierCodes: listOf(product['suppliers']).flatMap((supplier) => {
            const reference = referenceOf(supplier['id']);
            const code = textOf(supplier['code']);
            return codes.supplierId !== null && reference === codes.supplierId.toHexString() && code !== null ? [code] : [];
          }),
          barcodes: listOf(product['barcode']).flatMap((barcode) => textOf(barcode['value']) ?? []),
        };
      });
    },

    findDuplicate: async (principal, access, key) => {
      const found = await bounded(() => documents(principal, access).findOne({ type: 'passive-invoice', 'floodCloud.passive.key': indexedText(key) }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      return found === null ? null : { id: found['_id'] as ObjectId };
    },

    isVisible: async (principal, access, id) =>
      (await bounded(() => documents(principal, access).findOne({ $and: [salesPerimeter(principal.scope), { _id: id }] }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))) !== null,

    insertFile: async (principal, access, file) => {
      await files(principal, access).insertOne({
        _id: file.id,
        documentId: file.documentId,
        companyId: file.companyId,
        placeId: file.placeId,
        kind: file.kind,
        sha256: file.sha256,
        size: file.size,
        content: new Binary(file.content),
        uploadedBy: file.uploadedBy,
        uploadedAt: file.uploadedAt,
      });
    },

    findFile: async (principal, access, documentId) => {
      const found = await bounded(() => files(principal, access).findOne({ documentId }, { maxTimeMS: LIST_MAX_TIME_MS }));
      if (found === null) {
        return null;
      }
      const content: unknown = found['content'];
      return {
        id: found['_id'] as ObjectId,
        documentId: found['documentId'] as ObjectId,
        companyId: found['companyId'] as ObjectId,
        placeId: found['placeId'] as ObjectId,
        kind: found['kind'] === 'p7m' ? 'p7m' : 'xml',
        sha256: String(found['sha256']),
        size: Number(found['size']),
        content: content instanceof Binary ? Buffer.from(content.buffer) : Buffer.alloc(0),
        uploadedBy: found['uploadedBy'] as ObjectId,
        uploadedAt: found['uploadedAt'] as Date,
      };
    },

    removeFile: async (principal, access, documentId) => (await files(principal, access).deleteOne({ documentId })).deletedCount === 1,
  };
}
