import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import type { AuthPrincipal } from '../../src/shared/security/scope/principal.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { ClientContext } from '../../src/shared/http/client-context.ts';
import type { CalcLine, CalcProduct, CalcTotals } from '../../src/modules/documents/documents.calc.ts';
import { draftInvoiceOf, invoiceChecker, invoicePaymentsOf, paymentKindOf, previewXmlOf, problemsOf, saleBodyOf, saleLineOf, saleTotalsOf, timestampIdOf } from '../../src/modules/documents/documents.invoice.ts';
import { createDocumentsInvoiceService } from '../../src/modules/documents/documents.invoice.service.ts';
import type { PreparedDocument } from '../../src/modules/documents/documents.prepare.ts';
import type { DocumentBody } from '../../src/modules/documents/documents.write.schemas.ts';
import type { SalesWriteService, SaleExtras } from '../../src/modules/sales/sales.write.service.ts';
import type { InvoiceSources } from '../../src/modules/documents/documents.sources.service.ts';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const TAX = { id: 't22', value: 22, natura: null, description: null, department: 1 };
const PRODUCT: CalcProduct = { id: new ObjectId(), code: 'A-1', name: { it: 'Birra' }, type: 'product', categories: [], departmentId: null, generic: false, warehouse: true, bundleProducts: [], conversionRatio: 1, loadUnit: null, prices: [] };

function line(product: CalcProduct | null, overrides: Partial<CalcLine> = {}): CalcLine {
  return {
    index: 0,
    product,
    timestampId: null,
    name: 'Trasporto',
    displayName: null,
    requestedQuantity: 2,
    quantity: 2,
    loadQuantity: null,
    conversionRatio: null,
    source: 'list',
    price: { price: 10, taxed: 12.2, tax: 22, discount: 0, listId: 'pl1', currency: 'EUR', taxData: TAX },
    calculated: { et: { discounted: 20, perQt: 10, discountedPerQt: 10 }, it: { price: 12.2, discounted: 24.4, perQt: 12.2, discountedPerQt: 12.2 }, taxValue: 4.4 },
    netTotal: 20,
    grossTotal: 24.4,
    ...overrides,
  };
}

const totals = (overrides: Partial<CalcTotals> = {}): CalcTotals => ({ totalTaxableWithoutDiscount: 20, totalTaxable: 20, totalTax: 4.4, totalWithoutDiscount: 24.4, total: 24.4, adjustmentType: null, discountPercentage: 0, discountValue: 0, ...overrides });

describe('the payments of the sale of an invoice', () => {
  it('reads cash, cheques and electronic payments from the modes', () => {
    assert.deepEqual(['MP01', 'MP04', 'MP02', 'MP03', 'MP05', 'MP08'].map(paymentKindOf), ['cash', 'cash', 'cheque', 'cheque', 'electronic', 'electronic']);
  });

  it('gives the remainder to the detail without an amount and writes the same amounts in the file', () => {
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP01', amount: 10 }, { method: 'MP02', amount: 5 }, { method: 'MP05' }], 30.5), { ok: true, payments: { cash: 10, electronic: 15.5, cheque: 5, unpaid: 0 }, amounts: [10, 5, 15.5] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP05' }, { method: 'MP01', amount: 10 }], 30.5), { ok: true, payments: { cash: 10, electronic: 20.5, cheque: 0, unpaid: 0 }, amounts: [20.5, 10] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP01', amount: 30.5 }], 30.5), { ok: true, payments: { cash: 30.5, electronic: 0, cheque: 0, unpaid: 0 }, amounts: [30.5] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP01', amount: 30.5 }, { method: 'MP05' }], 30.5), { ok: true, payments: { cash: 30.5, electronic: 0, cheque: 0, unpaid: 0 }, amounts: [30.5, 0] });
  });

  it('needs payment details that add up exactly to the amount due: none, two without an amount, above and below are wrong', () => {
    assert.deepEqual(invoicePaymentsOf([], 30.5), { ok: false, problems: [{ field: 'payments.details', issue: 'required' }] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP01' }, { method: 'MP05' }], 30.5), { ok: false, problems: [{ field: 'payments.details', issue: 'amountRequired' }] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP01', amount: 31 }], 30.5), { ok: false, problems: [{ field: 'payments.details', issue: 'exceedsTotal', amount: 0.5 }] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP01', amount: 10 }, { method: 'MP02', amount: 5 }], 30.5), { ok: false, problems: [{ field: 'payments.details', issue: 'underTotal', amount: 15.5 }] });
  });

  it('with split payment the customer pays the total less the tax, and the tax is out of the payments (never unpaid)', () => {
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP05' }], 122, 22), { ok: true, payments: { cash: 0, electronic: 100, cheque: 0, unpaid: 0 }, amounts: [100] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP05', amount: 100 }], 122, 22), { ok: true, payments: { cash: 0, electronic: 100, cheque: 0, unpaid: 0 }, amounts: [100] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP05', amount: 122 }], 122, 22), { ok: false, problems: [{ field: 'payments.details', issue: 'exceedsTotal', amount: 22 }] });
    assert.deepEqual(invoicePaymentsOf([{ method: 'MP05', amount: 90 }], 122, 22), { ok: false, problems: [{ field: 'payments.details', issue: 'underTotal', amount: 10 }] });
  });
});

describe('the body of the sale of an invoice', () => {
  it('keeps of a line only what the engine calculated: the identity of the catalog, never a null', () => {
    assert.deepEqual(saleLineOf(line(PRODUCT)), { _id: PRODUCT.id.toHexString(), freeProduct: false, qt: 2, price: { price: 10, taxed: 12.2, discount: 0, tax: 22, listId: 'pl1', currency: 'EUR', taxData: { id: 't22', value: 22, department: 1 } } });
    assert.deepEqual(saleLineOf(line({ ...PRODUCT, generic: true }, { timestampId: 'T1', name: PRODUCT.name })), {
      _id: PRODUCT.id.toHexString(),
      freeProduct: false,
      generic: true,
      timestampId: 'T1',
      qt: 2,
      price: { price: 10, taxed: 12.2, discount: 0, tax: 22, listId: 'pl1', currency: 'EUR', taxData: { id: 't22', value: 22, department: 1 } },
    });
    // The description a user gave to a generic product goes with the line (only for a generic product, only when it differs from the catalog).
    assert.deepEqual(saleLineOf(line({ ...PRODUCT, generic: true }, { name: { it: 'Consulenza marzo' } }))['name'], { it: 'Consulenza marzo' });
    assert.equal('name' in saleLineOf(line({ ...PRODUCT, generic: true }, { name: PRODUCT.name })), false);
    assert.equal('name' in saleLineOf(line(PRODUCT, { name: { it: 'Altro' } })), false);
    const free = saleLineOf(line(null, { price: { price: 5, taxed: 5, tax: 0, discount: 0, listId: null, currency: null, taxData: { id: 't0', value: 0, natura: 'N1', description: 'Escluso', department: null } } }));
    assert.deepEqual(free, { freeProduct: true, name: 'Trasporto', qt: 2, price: { price: 5, taxed: 5, discount: 0, tax: 0, taxData: { id: 't0', value: 0, natura: 'N1', description: 'Escluso' } } });
  });

  it('gives the taxable-level discount of the engine to the totals, only when there is one', () => {
    assert.deepEqual(saleTotalsOf(totals()), { taxable: 20, tax: 4.4, total: 24.4, taxableBeforeDiscount: 20, totalBeforeDiscount: 24.4 });
    assert.deepEqual(saleTotalsOf(totals({ totalTaxable: 18, totalTax: 3.96, total: 21.96, adjustmentType: 'discount', discountPercentage: 10, discountValue: 2 })).discount, { adjustment: 'discount', kind: null, percentage: 10, value: 2 });
  });

  it('makes a key from the user and the Idempotency-Key that nobody else can have', () => {
    const user = new ObjectId();
    const key = timestampIdOf(user, 'k1');
    assert.match(key, /^doc-[A-Za-z0-9_-]{43}$/);
    assert.equal(key, timestampIdOf(user, 'k1'));
    assert.notEqual(key, timestampIdOf(user, 'k2'));
    assert.notEqual(key, timestampIdOf(new ObjectId(), 'k1'));
  });

  const prepared = (overrides: Partial<PreparedDocument> = {}): PreparedDocument & { readonly invoice: NonNullable<PreparedDocument['invoice']> & { readonly payments: NonNullable<NonNullable<PreparedDocument['invoice']>['payments']> } } =>
    ({
      company: { name: 'Bar' },
      contact: null,
      counterpart: { _id: new ObjectId() },
      customerType: 'company',
      priceListId: 'pl1',
      calculated: { lines: [line(PRODUCT)], totals: totals() },
      xml: { FatturaElettronicaBody: {} },
      moment: {},
      warehouse: null,
      warehouseEnabled: false,
      invoice: { documentType: 'TD01', splitPayment: false, hub: null, queued: false, payments: { cash: 0, electronic: 24.4, cheque: 0, unpaid: 0 }, amountDue: 24.4, warnings: [] },
      ...overrides,
    }) as never;

  const body = (overrides: Partial<DocumentBody> = {}): DocumentBody => ({ type: 'invoice', companyId: new ObjectId(), placeId: new ObjectId(), date: new Date('2026-06-15T10:00:00Z'), contactId: new ObjectId(), lines: [], ...overrides }) as never;

  it('builds the sale with the lines, the totals, the payments, the note and the options of the invoice', () => {
    const made = saleBodyOf(body({ notes: 'Grazie' }), prepared(), 'doc-x');
    assert.deepEqual([made.timestampId, made.receiptType, made.note, made.invoice, made.payments, made.products.length], ['doc-x', 'invoice', 'Grazie', { type: 'TD01', xml: { FatturaElettronicaBody: {} } }, { cash: 0, electronic: 24.4, cheque: 0, unpaid: 0 }, 1]);
    assert.equal('note' in saleBodyOf(body(), prepared(), 'doc-x'), false);
  });

  it('builds the draft of the document for the preview, with the sale of the queue when the hub carries it', () => {
    const plain = draftInvoiceOf(body({ notes: 'N' }), prepared(), { value: 3, prefixSuffix: 'A' });
    assert.deepEqual([plain['type'], plain['number'], plain['prefixSuffix'], plain['customerType'], plain['note'], plain['fattura_elettronica'], plain['total']], ['invoice', 3, 'A', 2, 'N', { tipo: 'TD01', progressivo_invio: null }, 24.4]);
    const queued = draftInvoiceOf(body(), prepared({ customerType: 'private', invoice: { documentType: 'TD02', splitPayment: false, hub: 'aruba', queued: true, payments: null, amountDue: null, warnings: [] } }), { value: 1, prefixSuffix: '' });
    assert.deepEqual([queued['customerType'], queued['note'], queued['fattura_elettronica']], [1, null, { tipo: 'TD02', progressivo_invio: 1 }]);
  });

  it('says whether the file of a draft can be built, with its anomalies', () => {
    const preview = previewXmlOf(draftInvoiceOf(body(), prepared(), { value: 1, prefixSuffix: '' }), () => NOW);
    assert.equal(preview.buildable, false);
    assert.ok(preview.issues.length > 0);
  });
});

describe('the names of the problems and the check before saving', () => {
  it('says what the sale refuses in the names of the body of the invoice', () => {
    assert.deepEqual(problemsOf([{ field: 'customer', issue: 'incorrect' }, { field: 'invoice.type', issue: 'incorrect' }, { field: 'invoice.xml.DatiPagamento', issue: 'notAllowed' }, { field: 'date', issue: 'outOfRange' }]), [
      { field: 'contactId', issue: 'incorrect' },
      { field: 'documentType', issue: 'incorrect' },
      { field: 'xml.DatiPagamento', issue: 'notAllowed' },
      { field: 'date', issue: 'outOfRange' },
    ]);
  });

  it('checks the file only for an invoice that goes to the queue, and refuses its errors one by one', () => {
    const check = invoiceChecker(() => NOW);
    assert.doesNotThrow(() => check({}, false));
    assert.throws(
      () => check({}, true),
      (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && (error.details ?? []).length > 0 && (error.details ?? []).every((detail) => detail.field.length > 0 && detail.issue === 'MAPPING'),
    );
  });
});

describe('the creation of the invoice', () => {
  const principal = { userId: new ObjectId() } as AuthPrincipal;
  const access = {} as GroupAccess;
  const client = {} as ClientContext;
  const documentId = new ObjectId();

  const prepared = (warehouse: PreparedDocument['warehouse']): PreparedDocument =>
    ({ company: {}, contact: null, counterpart: {}, customerType: 'company', priceListId: null, calculated: { lines: [], totals: totals() }, xml: null, moment: {}, warehouse, warehouseEnabled: false, invoice: { documentType: 'TD01', splitPayment: false, hub: null, queued: false, payments: { cash: 0, electronic: 0, cheque: 0, unpaid: 0 }, amountDue: 0, warnings: [] } }) as never;
  const body = (overrides: Partial<DocumentBody> = {}): DocumentBody => ({ type: 'invoice', companyId: new ObjectId(), placeId: new ObjectId(), date: new Date('2026-06-15T10:00:00Z'), contactId: new ObjectId(), lines: [], ...overrides }) as never;
  const service = (create: (...args: unknown[]) => Promise<unknown>) => createDocumentsInvoiceService({ sales: { create } as never as Pick<SalesWriteService, 'create'>, now: () => NOW });

  it('makes the sale with the options of the road of the invoice and gives back the id of its document and whether it was made now', async () => {
    const seen: unknown[][] = [];
    const created = service(async (...args) => {
      seen.push(args);
      return { created: true, result: { invoice: { documentId: documentId.toHexString() } } };
    });
    assert.deepEqual(await created.create(principal, access, body(), prepared(null), 'k', client), { created: true, id: documentId });
    const extras = seen[0]![2] as Record<string, unknown>;
    assert.deepEqual([extras['totalsBy'], typeof extras['beforeInvoice'], 'prefixSuffix' in extras, 'warehouse' in extras], ['server', 'function', false, false]);
    assert.equal('splitPayment' in extras, false);
    const storage = new ObjectId();
    await created.create(principal, access, body({ prefixSuffix: 'B' }), prepared({ storageId: storage, ruleId: 'd2' } as never), 'k', client);
    const more = seen[1]![2] as Record<string, unknown>;
    assert.deepEqual([more['prefixSuffix'], more['warehouse']], ['B', { storageId: storage, ruleId: 'd2' }]);
  });

  it('asks the road of the sale to judge the payments of a split payment invoice by the total less the tax, and refuses payments that do not add up', async () => {
    const seen: unknown[][] = [];
    const created = service(async (...args) => {
      seen.push(args);
      return { created: true, result: { invoice: { documentId: documentId.toHexString() } } };
    });
    const split = { ...prepared(null), invoice: { ...prepared(null).invoice, splitPayment: true } } as PreparedDocument;
    await created.create(principal, access, body(), split, 'k', client);
    assert.equal((seen[0]![2] as Record<string, unknown>)['splitPayment'], true);
    const wrong = { ...prepared(null), invoice: { ...prepared(null).invoice, warnings: [{ field: 'payments.details', issue: 'underTotal', amount: 5 }] } } as PreparedDocument;
    await assert.rejects(created.create(principal, access, body(), wrong, 'k', client), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && JSON.stringify(error.details) === JSON.stringify([{ field: 'payments.details', issue: 'underTotal' }]));
    assert.equal(seen.length, 1);
  });

  it('says it was not made now for a retry', async () => {
    const retried = service(async () => ({ created: false, result: { invoice: { documentId: documentId.toHexString() } } }));
    assert.deepEqual(await retried.create(principal, access, body(), prepared(null), 'k', client), { created: false, id: documentId });
  });

  it('says what the road of the sale refuses in the names of the invoice, and lets every other error through', async () => {
    const refused = service(async () => {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'customer', issue: 'incorrect' }] });
    });
    await assert.rejects(refused.create(principal, access, body(), prepared(null), 'k', client), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && error.details![0]!.field === 'contactId');
    const bare = service(async () => {
      throw new AppError('VALIDATION_ERROR');
    });
    await assert.rejects(bare.create(principal, access, body(), prepared(null), 'k', client), (error: unknown) => error instanceof AppError && error.details === undefined);
    const other = service(async () => {
      throw new AppError('SERVICE_UNAVAILABLE');
    });
    await assert.rejects(other.create(principal, access, body(), prepared(null), 'k', client), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    const plain = service(async () => {
      throw new Error('boom');
    });
    await assert.rejects(plain.create(principal, access, body(), prepared(null), 'k', client), /boom/);
  });

  it('answers 409 for the key of a sale that was deleted, and never leaves a sale without its document', async () => {
    const deleted = service(async () => ({ created: false, result: { status: 'deleted', saleId: 'x', timestampId: 'y' } }));
    await assert.rejects(deleted.create(principal, access, body(), prepared(null), 'k', client), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && error.details![0]!.field === 'Idempotency-Key');
    const lost = service(async () => ({ created: true, result: { invoice: null } }));
    await assert.rejects(lost.create(principal, access, body(), prepared(null), 'k', client), /has no document/);
  });
});

describe('the marks of the sources of an invoice', () => {
  const principal = { userId: new ObjectId(), scope: { kind: 'group' } } as unknown as AuthPrincipal;
  const first = new ObjectId();
  const second = new ObjectId();
  const sources = { kind: 'deliveries', documents: [{ _id: first, updateDate: new Date(0) }, { _id: second }], blocking: [] } as never as InvoiceSources;
  const body = { type: 'invoice', companyId: new ObjectId(), placeId: new ObjectId(), contactId: new ObjectId(), lines: [] } as never as DocumentBody;
  const prepared = { invoice: { documentType: 'TD24', splitPayment: false, warnings: [], payments: { cash: 0, electronic: 0, cheque: 0, unpaid: 0 } }, warehouse: null, moment: { timeZone: 'Europe/Rome' }, calculated: { lines: [], totals: {} } } as never as PreparedDocument;

  /** Runs the creation over a repository that finds the given ids and marks the given count, and gives what `afterInvoice` does. */
  async function mark(found: ObjectId[], marked: number): Promise<unknown> {
    let after: SaleExtras['afterInvoice'];
    const service = createDocumentsInvoiceService({
      sales: {
        create: async (_context: unknown, _body: unknown, extras: SaleExtras) => {
          after = extras.afterInvoice;
          return { created: true, result: { invoice: { documentId: new ObjectId().toHexString() } } };
        },
      } as never as Pick<SalesWriteService, 'create'>,
      now: () => NOW,
      repositoryOver: () => ({ findGatherable: async () => found, markInvoiced: async () => marked }) as never,
    });
    await service.create(principal, {} as GroupAccess, body, prepared, 'k', {} as ClientContext, sources);
    return after!({ databases: {} as never, documentId: new ObjectId(), at: new Date() });
  }

  it('hands the delivery notes of a deferred invoice to the road of the sale, and nothing of the kind for the other sources', async () => {
    const seen: SaleExtras[] = [];
    const service = createDocumentsInvoiceService({
      sales: {
        create: async (_context: unknown, _body: unknown, extras: SaleExtras) => {
          seen.push(extras);
          return { created: true, result: { invoice: { documentId: new ObjectId().toHexString() } } };
        },
      } as never as Pick<SalesWriteService, 'create'>,
      now: () => NOW,
    });
    const note = { _id: first, number: 7, prefixSuffix: '/A', company: { invoicesPS: 'suffix' }, date: new Date('2026-11-30T23:30:00.000Z'), records: [{ qt: 2 }, { qt: 0 }, { qt: 1 }] };
    await service.create(principal, {} as GroupAccess, body, prepared, 'k', {} as ClientContext, { ...sources, documents: [note] } as never as InvoiceSources);
    assert.deepEqual(seen[0]!.deliveryNotes, [{ NumeroDDT: '7/A', DataDDT: '2026-12-01', RiferimentoNumeroLinea: [1, 2] }]);
    await service.create(principal, {} as GroupAccess, body, prepared, 'k', {} as ClientContext, { ...sources, kind: 'fromDocument' } as never as InvoiceSources);
    assert.equal('deliveryNotes' in seen[1]!, false);
  });

  it('marks the sources when they are all still open', async () => {
    assert.equal(await mark([first, second], 2), undefined);
  });

  it('says which ones another invoice took, and undoes everything when a mark does not reach all of them', async () => {
    await assert.rejects(mark([second], 1), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'deliveryIds.0', issue: 'invoiced' }]));
    await assert.rejects(mark([first, second], 1), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'deliveryIds.0', issue: 'invoiced' }, { field: 'deliveryIds.1', issue: 'invoiced' }]));
  });
});
