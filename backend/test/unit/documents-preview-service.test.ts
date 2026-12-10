import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { DocumentsPreviewDeps } from '../../src/modules/documents/documents.preview.service.ts';
import { createDocumentsPreviewService } from '../../src/modules/documents/documents.preview.service.ts';
import { createDocumentPreparer } from '../../src/modules/documents/documents.prepare.ts';
import type { DocumentPreparerDeps } from '../../src/modules/documents/documents.prepare.ts';
import { calcProductOf, createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import type { DocumentBody } from '../../src/modules/documents/documents.write.schemas.ts';
import { principalOf } from '../helpers/principal.ts';

const COMPANY = new ObjectId();
const PLACE = new ObjectId();
const PRODUCT = new ObjectId();
const principal = principalOf('SA');
const access = {} as GroupAccess;

const body = (extra: Record<string, unknown> = {}): DocumentBody =>
  ({ type: 'estimate', companyId: COMPANY, placeId: PLACE, date: new Date('2026-06-15T10:00:00Z'), lines: [{ name: 'Servizio', net: 10, taxId: 't22', qt: 1 }], ...extra }) as unknown as DocumentBody;

/** The collaborators, all in memory: a group with no price list and no warehouse by default, a company with sectionals that have names (and one that has not). */
function deps(overrides: Partial<DocumentPreparerDeps> = {}, company: Document | null = { _id: COMPANY, name: 'Acme', invoicesPSValues: [{ name: 'A' }, { name: 5 }, 'x'] }): DocumentsPreviewDeps {
  return {
    preparer: createDocumentPreparer({
      source: { findCompany: async () => company, findContact: async () => null, findProducts: async () => [], findDealerId: async () => null, findStorages: async () => ({ all: [], cash: null }) },
      directory: { findCompanies: async () => [COMPANY], findPlaces: async () => [{ id: PLACE, companyId: COMPANY }] },
      catalogs: { list: async (catalog) => (catalog.segment === 'taxes' ? [{ id: 't22', rate: 22, department: 1, description: null, vatNature: null }] : []) },
      numbering: { dateOf: async () => ({ day: '2026-06-15', year: 2026, timeZone: 'Europe/Rome' }) },
      stock: { setup: async () => ({ enabled: false, rules: [] }) },
      users: { findById: async () => null },
      ...overrides,
    }),
    now: () => Date.parse('2026-06-15T10:00:00Z'),
    credit: { prepare: async () => Promise.reject(new Error('not used')) },
    sources: { resolve: async () => null },
    numbering: { previewNumber: async () => ({ number: 3, prefixSuffix: '', prefixSuffixPosition: null, year: 2026, anomalies: [{ code: 'timezoneInvalid' }] }) },
  };
}
const refused = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof AppError);
    return error.details;
  }
  return assert.fail('expected a refusal');
};

describe('the preview of a document', () => {
  it('works in a group with no price list, for a user with no stored language, with a surcharge and the anomalies of the numbering', async () => {
    const service = createDocumentsPreviewService(deps());
    const preview = await service.preview(principal, access, body({ surchargePercentage: 10 }));
    assert.equal(preview.priceListId, null);
    assert.equal(preview.customerType, null);
    assert.equal(preview.counterpart, null);
    assert.equal(preview.totals.adjustmentType, 'surcharge');
    assert.equal(preview.totals.totalTaxable, 11);
    assert.deepEqual(preview.number, { value: 3, prefixSuffix: '', prefixSuffixPosition: null, displayNumber: '3', year: 2026, indicative: true, anomalies: [{ code: 'timezoneInvalid' }] });
    // The sectionals of the company are the ones with a name.
    await service.preview(principal, access, body({ prefixSuffix: 'A' }));
    assert.deepEqual(await refused(service.preview(principal, access, body({ prefixSuffix: '5' }))), [{ field: 'prefixSuffix', issue: 'incorrect' }]);
  });

  it('refuses a company that vanished between the checks, and a point of sale without a company, with the same answer as any other', async () => {
    const vanished = createDocumentsPreviewService(deps({}, null));
    assert.deepEqual(await refused(vanished.preview(principal, access, body())), [{ field: 'companyId', issue: 'incorrect' }]);
    const orphan = createDocumentsPreviewService(deps({ directory: { findCompanies: async () => [COMPANY], findPlaces: async () => [{ id: PLACE, companyId: null }] } }));
    assert.deepEqual(await refused(orphan.preview(principal, access, body())), [{ field: 'companyId', issue: 'incorrect' }]);
  });

  it('reports the problems of the lines and of the payments together', async () => {
    const service = createDocumentsPreviewService(deps());
    const details = await refused(service.preview(principal, access, body({ lines: [{ productId: PRODUCT, qt: 1 }], payments: { conditions: 'TP01', details: [{ method: 'MP05', iban: 'IT60X0542811101000000123456' }] } })));
    assert.deepEqual(details, [{ field: 'lines.0.productId', issue: 'incorrect' }, { field: 'payments.details.0.iban', issue: 'incorrect' }]);
  });
});

describe('the preparation of an invoice', () => {
  const CONTACT = new ObjectId();
  const invoice = (extra: Record<string, unknown> = {}): DocumentBody => body({ type: 'invoice', contactId: CONTACT, ...extra });
  const customer = { _id: CONTACT, customer: true, companyName: 'Acme Srl', companyCode: 'IT01879020517', fattura_elettronica: { split_payment: true } };

  it('needs the permission of the sales besides the one of the documents', async () => {
    const service = createDocumentsPreviewService(deps({ source: { findCompany: async () => ({ _id: COMPANY, name: 'Acme' }), findContact: async () => customer, findProducts: async () => [], findDealerId: async () => null, findStorages: async () => ({ all: [], cash: null }) } }));
    const documentsOnly = principalOf('SA', { permissions: new Set(['documents:write']) as never });
    await assert.rejects(service.preview(documentsOnly, access, invoice()), (error: unknown) => error instanceof AppError && error.code === 'FORBIDDEN');
    // A document that is not an invoice does not need it.
    assert.equal((await service.preview(documentsOnly, access, body())).invoice, null);
  });

  it('says the problems of the lines of an invoice, which has no total to put the payments against', async () => {
    const service = createDocumentsPreviewService(deps({ source: { findCompany: async () => ({ _id: COMPANY, name: 'Acme' }), findContact: async () => customer, findProducts: async () => [], findDealerId: async () => null, findStorages: async () => ({ all: [], cash: null }) } }));
    assert.deepEqual(await refused(service.preview(principal, access, invoice({ lines: [{ productId: PRODUCT, qt: 1 }], payments: { conditions: 'TP01', details: [{ method: 'MP01', amount: 1 }] } }))), [{ field: 'lines.0.productId', issue: 'incorrect' }]);
  });

  it('refuses a customer that is not there, and judges the window of the dates on the clock of the machine when it has none', async () => {
    const found = { findCompany: async () => ({ _id: COMPANY, name: 'Acme' }), findContact: async () => null, findProducts: async () => [], findDealerId: async () => null, findStorages: async () => ({ all: [], cash: null }) };
    const missing = createDocumentsPreviewService(deps({ source: found }));
    assert.deepEqual(await refused(missing.preview(principal, access, invoice())), [{ field: 'contactId', issue: 'incorrect' }]);
    const preparer = createDocumentPreparer({
      source: { ...found, findContact: async () => customer },
      directory: { findCompanies: async () => [COMPANY], findPlaces: async () => [{ id: PLACE, companyId: COMPANY }] },
      catalogs: { list: async (catalog) => (catalog.segment === 'taxes' ? [{ id: 't22', rate: 22, department: 1, description: null, vatNature: null }] : []) },
      numbering: { dateOf: async () => ({ day: '2026-06-15', year: 2026, timeZone: 'Europe/Rome' }) },
      stock: { setup: async () => ({ enabled: false, rules: [] }) },
      users: { findById: async () => null },
    });
    const prepared = await preparer.prepare(principal, access, invoice());
    assert.deepEqual([prepared.invoice?.documentType, prepared.invoice?.splitPayment, prepared.invoice?.queued], ['TD01', true, false]);
  });
});

describe('the documents that need a customer', () => {
  it('refuses an invoice and a free credit note without a customer by itself, whatever the schema of the route let through', async () => {
    const { preparer } = deps();
    for (const type of ['invoice', 'credit-note']) {
      assert.deepEqual(await refused(preparer.prepare(principal, access, body({ type }))), [{ field: 'contactId', issue: 'required' }], type);
    }
  });
});

describe('the sources of a document', () => {
  it('reads a product tolerantly: a component without an id is left out, odd availability and bundle values are ignored', () => {
    const odd = calcProductOf({ _id: PRODUCT, availability: 'yes', bundleProducts: 'no', prices: 'none' });
    assert.deepEqual([odd.warehouse, odd.bundleProducts, odd.prices, odd.generic], [false, [], [], false]);
    const kit = calcProductOf({ _id: PRODUCT, generic: true, availability: { warehouse: true }, bundleProducts: [{ _id: PRODUCT, quantity: 2, waste: 1 }, { quantity: 1 }, 'x'], measureConversionRatio: 6, measureLoad: 'box' });
    assert.deepEqual([kit.generic, kit.warehouse, kit.bundleProducts, kit.conversionRatio, kit.loadUnit], [true, true, [{ _id: PRODUCT, quantity: 2, waste: 1 }], 6, 'box']);
  });

  it('reads no product for no id, and refuses to read more than a document has lines', async () => {
    const repository = createDocumentsSourceRepository({} as never);
    assert.deepEqual(await repository.findProducts(principal, access, []), []);
    await assert.rejects(repository.findProducts(principal, access, Array.from({ length: 501 }, () => new ObjectId())), /at most the ids of its lines/);
    await assert.rejects(repository.findProducts(principal, access, ['not an id' as never]), /at most the ids of its lines/);
  });
});
