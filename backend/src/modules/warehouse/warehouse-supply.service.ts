import type { ObjectId } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { listParamsOf, pageOf } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { LINE_DISCOUNT_DECIMALS } from '../documents/documents.limits.ts';
import type { DocumentsPassiveService, UploadedFile } from '../documents/documents.passive.service.ts';
import type { DocumentsSourceRepository } from '../documents/documents.source.repository.ts';
import type { CreatedDocument, DocumentsWriteService } from '../documents/documents.write.service.ts';
import type { DocumentBody } from '../documents/documents.write.schemas.ts';
import type { StockService } from '../stock/stock.service.ts';
import { suppliersOf } from '../products/products.mapper.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { loadDraftOf } from './warehouse-supply.draft.ts';
import type { LoadDraft } from './warehouse-supply.draft.ts';
import { reorderListConfig, reorderRow, supplierIdsOf } from './warehouse-supply.reorder.ts';
import type { ReorderRow } from './warehouse-supply.reorder.ts';
import type { WarehouseSupplyRepository } from './warehouse-supply.repository.ts';
import { REORDER_DEFAULT_LIMIT } from './warehouse-supply.schemas.ts';
import type { ReorderOrderBody, ReorderQuery } from './warehouse-supply.schemas.ts';

/**
 * The supply side of the warehouse (`doc/Tasks.md` step MG7): the load prefilled from the electronic invoice of a supplier (nothing is written: the preview of the passive invoices does the reading) and the proposal of what to reorder, from which a supplier order is made by
 * the service of the documents (its numbering, its rules, its validations).
 *
 * @module
 */

/** The language used when the user has none stored. */
const DEFAULT_LANGUAGE = 'it';

/** One page of proposals. */
export interface ReorderPage {
  readonly items: ReorderRow[];
  readonly page: PageInfo;
}

/** The supply side of the warehouse. */
export interface WarehouseSupplyService {
  /**
   * Reads the electronic invoice of a supplier (`.xml` or `.xml.p7m`) and proposes the load it stands for. Writes nothing: the preview of the passive invoices reads the file (safe XML, CMS envelope read and never verified) and matches the lines.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param upload The file.
   * @throws {AppError} As the preview of the passive invoices: `UNSUPPORTED_MEDIA_TYPE` (`415`), `VALIDATION_ERROR` (`422`) on `file` for a file that is not an invoice and `customer`/`notGroupCompany` when it is not addressed to a company of the group in the perimeter of the caller.
   */
  loadPreview(principal: AuthPrincipal, access: GroupAccess, upload: UploadedFile): Promise<LoadDraft>;
  /**
   * One page of the products of a storage whose stock is below their minimum, each with the quantity to order and the supplier to order it from, by supplier, name and id (the products with no supplier last).
   *
   * @throws {AppError} `VALIDATION_ERROR` on `placeId` or `storageId` `incorrect` (not found, outside the perimeter of the caller, in the trash or of another point of sale: the same answer) and on `cursor`/`format`; `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  reorderProposals(principal: AuthPrincipal, access: GroupAccess, query: ReorderQuery): Promise<ReorderPage>;
  /**
   * Makes the supplier order of some lines of the proposals, through the service of the documents (type `order`, quantities in the unit of load): the price and the discounts of each line are the ones of the price list of the supplier for the product, never the request's.
   *
   * @param principal The authenticated caller (the route checked that he can write documents).
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request.
   * @param key The `Idempotency-Key` of the request.
   * @throws {AppError} `VALIDATION_ERROR`: `placeId` `incorrect`, `supplierId` `incorrect` (not a supplier contact of the group), `lines.N.productId` `incorrect` (not a product of the group) or `notAllowed` (the supplier does not supply it), and whatever the documents service refuses.
   */
  createOrder(principal: AuthPrincipal, access: GroupAccess, body: ReorderOrderBody, client: ClientContext, key: string): Promise<CreatedDocument>;
}

/** Collaborators of {@link createWarehouseSupplyService}. */
export interface WarehouseSupplyDeps {
  /** The preview of the passive invoices. */
  readonly passive: Pick<DocumentsPassiveService, 'preview'>;
  /** The documents written by hand: the supplier order is one of them. */
  readonly documents: Pick<DocumentsWriteService, 'create'>;
  readonly stock: Pick<StockService, 'setup'>;
  readonly repository: WarehouseSupplyRepository;
  /** The points of sale of the group inside the perimeter of the caller. */
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** The company, the storages and the contacts of the group. */
  readonly source: Pick<DocumentsSourceRepository, 'findCompany' | 'findContact' | 'findStorages'>;
  /** The user, for his language. */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** Clock in epoch milliseconds: the date of an order that names none. */
  readonly now: () => number;
}

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });

/** The discount, in percent, that the three discounts of a price list make together (`100 - 100 * (1 - d1) * (1 - d2) * (1 - d3)`), with the decimals a line keeps. */
export function combinedDiscount(discounts: readonly (number | null)[]): number {
  const factor = discounts.reduce<number>((product, discount) => product * (1 - Math.min(100, Math.max(0, discount ?? 0)) / 100), 1);
  const scale = 10 ** LINE_DISCOUNT_DECIMALS;
  return Math.round((1 - factor) * 100 * scale) / scale;
}

/**
 * Builds the supply side of the warehouse.
 *
 * @param deps The collaborators.
 */
export function createWarehouseSupplyService(deps: WarehouseSupplyDeps): WarehouseSupplyService {
  const { passive, documents, stock, repository, directory, source, users } = deps;

  const languageOf = async (principal: AuthPrincipal): Promise<string> => (await users.findById(principal.userId))?.user.language ?? DEFAULT_LANGUAGE;

  /** The company of a point of sale of the perimeter of the caller (`incorrect` on `placeId` otherwise: not found, of another group, in the trash or outside the perimeter give the same answer). */
  const companyOf = async (principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId): Promise<ObjectId> => {
    const [place] = await directory.findPlaces(principal, access, [placeId]);
    if (place === undefined || place.companyId === null || (await source.findCompany(principal, access, place.companyId)) === null) {
      throw invalid([{ field: 'placeId', issue: 'incorrect' }]);
    }
    return place.companyId;
  };

  return {
    loadPreview: async (principal, access, upload) => {
      const preview = await passive.preview(principal, access, upload);
      return loadDraftOf(preview, (await stock.setup(principal, access)).rules);
    },

    reorderProposals: async (principal, access, query) => {
      await companyOf(principal, access, query.placeId);
      if (!(await source.findStorages(principal, access, query.placeId)).all.some((storage) => storage.equals(query.storageId))) {
        throw invalid([{ field: 'storageId', issue: 'incorrect' }]);
      }
      const language = await languageOf(principal);
      const params = listParamsOf({ sort: 'supplier', ...(query.limit === undefined ? { limit: REORDER_DEFAULT_LIMIT } : { limit: query.limit }), ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }, reorderListConfig(language));
      const { items, page } = pageOf(await repository.reorderPage(principal, access, { placeId: query.placeId, storageId: query.storageId, supplierId: query.supplierId, categoryId: query.categoryId, language }, params), params);
      const names = await repository.supplierNames(principal, access, supplierIdsOf(items));
      return { items: items.flatMap((product) => reorderRow(product, query.placeId, query.storageId, names) ?? []), page };
    },

    createOrder: async (principal, access, body, client, key) => {
      const companyId = await companyOf(principal, access, body.placeId);
      if ((await source.findContact(principal, access, body.supplierId))?.['supplier'] !== true) {
        throw invalid([{ field: 'supplierId', issue: 'incorrect' }]);
      }
      const products = new Map((await repository.productSuppliers(principal, access, body.lines.map((line) => line.productId))).map((product) => [(product['_id'] as ObjectId).toHexString(), product]));
      const supplier = body.supplierId.toHexString();
      const lines = body.lines.map((line, index) => {
        const product = products.get(line.productId.toHexString());
        if (product === undefined) {
          throw invalid([{ field: `lines.${String(index)}.productId`, issue: 'incorrect' }]);
        }
        const entry = suppliersOf(product['suppliers']).find((candidate) => candidate.contactId === supplier);
        if (entry === undefined) {
          throw invalid([{ field: `lines.${String(index)}.productId`, issue: 'notAllowed' }]);
        }
        const list = entry.priceLists.at(-1);
        const discount = combinedDiscount([list?.discount1 ?? null, list?.discount2 ?? null, list?.discount3 ?? null]);
        return {
          productId: line.productId,
          qt: line.quantity,
          ...(typeof list?.price === 'number' && list.price > 0 ? { net: list.price } : {}),
          ...(discount > 0 ? { discount } : {}),
        };
      });
      const order: DocumentBody = {
        type: 'order',
        companyId,
        placeId: body.placeId,
        date: body.date ?? new Date(deps.now()),
        contactId: body.supplierId,
        lines,
        useLoadMeasureUnit: true,
        ...(body.notes === undefined ? {} : { notes: body.notes }),
      };
      return documents.create(principal, access, order, client, key);
    },
  };
}
