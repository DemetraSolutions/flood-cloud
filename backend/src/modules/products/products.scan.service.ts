import type { Document, ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import { gtinCandidates, isGs1Failure, parseGs1 } from '../../shared/gs1/gs1.ts';
import type { Gs1Data } from '../../shared/gs1/gs1.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { textOf } from '../groups/catalogs/kit.ts';
import { isStoreCaller, languageOfCaller } from '../product-catalog/caller.ts';
import type { LanguageSources, StoreCaller } from '../product-catalog/caller.ts';
import { textsOf } from '../product-catalog/texts.ts';
import { serialsOf } from '../stock/stock.tracking.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import { isLotBarcodeRow } from './products.barcodes.ts';
import type { ProductScanRepository } from './products.scan.repository.ts';
import { lotsOf, trackingOf } from './products.tracking.ts';
import type { Tracking } from './products.tracking.ts';

/** Whoever scans: a backoffice user or the server of a point of sale (the store key, step LT6). */
export type ScanCaller = AuthPrincipal | StoreCaller;

/** The product a scan resolved to. */
export interface ScannedProduct {
  readonly id: string;
  readonly code: string | null;
  /** The name in the language of the caller, else the first one the product has. */
  readonly name: string | null;
  readonly tracking: Tracking;
}

/** A lot a scan resolved to. */
export interface ScannedLot {
  readonly id: string;
  readonly code: string;
  /** The expiry date (`YYYY-MM-DD`), `null` for none. */
  readonly expiry: string | null;
}

/** Where a scanned serial number is in stock (inside the perimeter of the caller). */
export interface ScannedSerialPlace {
  readonly placeId: string;
  readonly storageId: string;
}

/** The result of the scan of one code. A code of no product is a normal outcome (`product: null`), never a `404`. */
export interface ScanResult {
  /** `gs1` for a GS1 string, `barcode` for any other text. */
  readonly kind: 'gs1' | 'barcode';
  /** The product, `null` when the code is of none the caller reaches or when it is ambiguous. */
  readonly product: ScannedProduct | null;
  /** Two products or more have the code: none is chosen, the caller must pick one by search. */
  readonly ambiguous: boolean;
  /** What a GS1 string says, as read. */
  readonly gs1?: Gs1Data;
  /** The lot of the code: the one the GS1 string names (found by its code) or the one of a lot barcode. */
  readonly lot?: ScannedLot;
  /** The GS1 string names a lot the product does not have. */
  readonly lotUnknown?: true;
  /** The barcode is the one of a lot that no longer exists. */
  readonly lotMissing?: true;
  /** The code carries a lot (a GS1 lot or a lot barcode) but lots are not looked for: the group lacks `stockTracking` or the product does not track lots. */
  readonly lotIgnored?: true;
  /** The expiry of the GS1 string is not the one of the lot. */
  readonly expiryMismatch?: true;
  /** The serial number as read. */
  readonly serial?: string;
  /** Where the serial number is in stock (`null` when it is not, or not where the caller reaches); only for a product tracked by serial number, in a group with `stockTracking`, and for a caller with `warehouse:read` (a store key: always, and only its own point of sale). */
  readonly serialInStock?: ScannedSerialPlace | null;
}

/** The resolution of a scanned code to a product, a lot and a serial number. */
export interface ProductScanService {
  /**
   * Resolves a scanned code. A GS1 string is looked up by its GTIN (and the lot and serial number it carries); any other text by the exact value of a barcode of a product, a lot barcode included.
   *
   * @param principal The authenticated caller: a user, or the server of a point of sale (a store key sees the place of a serial number only when it is its own).
   * @param access Verified access to the group.
   * @param code The scanned text, validated by the route.
   * @throws {AppError} `VALIDATION_ERROR` with `{ field: 'code', issue: <gs1 code> }` (and the AI in `meta`) for a GS1 string that cannot be read.
   */
  scan(principal: ScanCaller, access: GroupAccess, code: string): Promise<ScanResult>;
}

/** Collaborators of {@link createProductScanService}. */
export interface ProductScanServiceDeps extends LanguageSources {
  readonly repository: ProductScanRepository;
  /** The points of sale of the perimeter of the caller (the place of a serial number is told only inside it). */
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** Clock in epoch milliseconds (the year of the two-digit dates of GS1). */
  readonly now: () => number;
}

/** Whether the caller is the server of a point of sale (narrows the union of the callers of the scan). */
const isStore = (caller: ScanCaller): caller is StoreCaller => isStoreCaller(caller);
const dayOf = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));
const sameLotCode = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
const LOT_TRACKINGS: readonly Tracking[] = ['lot', 'lotExpiry'];

/**
 * Builds the service of the scan of a code (step LT5). It reads at most two products with one bounded query and never writes.
 *
 * @param deps The repository and the collaborators.
 */
export function createProductScanService(deps: ProductScanServiceDeps): ProductScanService {
  const { repository } = deps;

  const productOf = (document: Document, language: string): ScannedProduct => {
    const names = textsOf(document['name']);
    return { id: (document['_id'] as ObjectId).toHexString(), code: textOf(document['code']), name: names[language] ?? Object.values(names)[0] ?? null, tracking: trackingOf(document) };
  };
  const lotOf = (document: Document, lotId: ObjectId): ScannedLot | null => {
    const lot = lotsOf(document['lots']).find((candidate) => candidate.id.equals(lotId));
    return lot === undefined ? null : { id: lot.id.toHexString(), code: lot.code, expiry: dayOf(lot.expiry) };
  };

  /** Where a serial number is in stock, only inside the perimeter of the caller. */
  const serialPlace = async (principal: ScanCaller, access: GroupAccess, document: Document, serial: string): Promise<ScannedSerialPlace | null> => {
    // A GS1 serial number is ASCII of the GS1 set: it is already in the canonical form of the stored numbers.
    const row = serialsOf(document['serials']).find((candidate) => candidate.number === serial);
    if (row === undefined) {
      return null;
    }
    // A store key reaches its own point of sale and nothing else; a user, the points of sale of his perimeter.
    if (isStore(principal) ? !row.placeId.equals(principal.scope.placeId) : (await deps.directory.findPlaces(principal, access, [row.placeId])).length === 0) {
      return null;
    }
    return { placeId: row.placeId.toHexString(), storageId: row.storageId.toHexString() };
  };

  const scanGs1 = async (principal: ScanCaller, access: GroupAccess, gs1: Gs1Data): Promise<ScanResult> => {
    const found = gs1.gtin === undefined ? [] : await repository.findByBarcodes(principal, access, gtinCandidates(gs1.gtin), gs1.serial ?? null);
    const base = { kind: 'gs1' as const, gs1 };
    if (found.length > 1) {
      return { ...base, product: null, ambiguous: true };
    }
    const document = found[0];
    if (document === undefined) {
      return { ...base, product: null, ambiguous: false };
    }
    const product = productOf(document, await languageOfCaller(deps, principal, access.groupId));
    const result: { -readonly [K in keyof ScanResult]: ScanResult[K] } = { ...base, product, ambiguous: false };
    if (gs1.lot !== undefined) {
      if (access.features.stockTracking && LOT_TRACKINGS.includes(product.tracking)) {
        const lot = lotsOf(document['lots']).find((candidate) => sameLotCode(candidate.code, gs1.lot!));
        if (lot === undefined) {
          result.lotUnknown = true;
        } else {
          result.lot = { id: lot.id.toHexString(), code: lot.code, expiry: dayOf(lot.expiry) };
          if (gs1.expiry !== undefined && result.lot.expiry !== null && result.lot.expiry !== gs1.expiry) {
            result.expiryMismatch = true;
          }
        }
      } else {
        result.lotIgnored = true;
      }
    }
    if (gs1.serial !== undefined) {
      result.serial = gs1.serial;
      // A store key has no permission matrix: the warehouse module of its group (the route requires it) is what lets it read the stock of its own point of sale, as `GET /v1/store-context/warehouse/stock` does.
      if (access.features.stockTracking && product.tracking === 'serial' && (isStore(principal) || hasPermission(principal, 'warehouse:read'))) {
        result.serialInStock = await serialPlace(principal, access, document, gs1.serial);
      }
    }
    return result;
  };

  const scanBarcode = async (principal: ScanCaller, access: GroupAccess, code: string): Promise<ScanResult> => {
    const found = await repository.findByBarcodes(principal, access, [code], null);
    if (found.length > 1) {
      return { kind: 'barcode', product: null, ambiguous: true };
    }
    const document = found[0];
    if (document === undefined) {
      return { kind: 'barcode', product: null, ambiguous: false };
    }
    const product = productOf(document, await languageOfCaller(deps, principal, access.groupId));
    const row = (Array.isArray(document['barcode']) ? (document['barcode'] as unknown[]) : []).filter(isLotBarcodeRow).find((item) => item['value'] === code);
    if (row === undefined) {
      return { kind: 'barcode', product, ambiguous: false };
    }
    if (!access.features.stockTracking) {
      return { kind: 'barcode', product, ambiguous: false, lotIgnored: true };
    }
    const lot = lotOf(document, row['lotId'] as ObjectId);
    return lot === null ? { kind: 'barcode', product, ambiguous: false, lotMissing: true } : { kind: 'barcode', product, ambiguous: false, lot };
  };

  return {
    scan: async (principal, access, code) => {
      const gs1 = parseGs1(code, new Date(deps.now()));
      if (gs1 === null) {
        return scanBarcode(principal, access, code);
      }
      if (isGs1Failure(gs1)) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'code', issue: gs1.error.code, ...(gs1.error.ai === undefined ? {} : { meta: { ai: gs1.error.ai } }) }] });
      }
      return scanGs1(principal, access, gs1);
    },
  };
}
