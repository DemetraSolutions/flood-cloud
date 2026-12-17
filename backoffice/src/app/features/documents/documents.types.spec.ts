import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../core/i18n/dictionary';
import {
  availableActions,
  COMMON_FILTERS,
  DOCUMENT_KINDS,
  DOCUMENT_TYPES,
  DocumentDetail,
  DocumentLine,
  documentsRoute,
  filtersOf,
  KNOWN_SEND_STATUSES,
  kindOfSlug,
  kindOfType,
  sendStatusKey,
  sendStatusTone,
  vatSummary,
} from './documents.types';

const dictionary = flattenDictionary(JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')));

function line(overrides: Partial<DocumentLine> = {}): DocumentLine {
  return {
    index: 0,
    productId: null,
    code: null,
    name: 'Caffe',
    quantity: 1,
    netPrice: 10,
    grossPrice: 12.2,
    taxRate: 22,
    taxNature: null,
    discount: 0,
    netTotal: 10,
    grossTotal: 12.2,
    lot: null,
    serials: [],
    free: false,
    generic: false,
    taxId: null,
    timestampId: null,
    ...overrides,
  };
}

function detail(overrides: Partial<DocumentDetail> = {}): DocumentDetail {
  return {
    flags: { hasCreditNote: null, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: null },
    type: 'delivery',
    actions: null,
    ...overrides,
  } as DocumentDetail;
}

describe('documents types', () => {
  it('finds the rules of a type by the segment of the URL and by the type of a document', () => {
    expect(kindOfSlug('invoices')?.type).toBe('invoice');
    expect(kindOfSlug('nothing')).toBeNull();
    expect(kindOfSlug(undefined)).toBeNull();
    expect(kindOfType('passive-invoice')?.slug).toBe('passive-invoices');
    expect(kindOfType('unknown')).toBeNull();
    expect(DOCUMENT_KINDS.map((kind) => kind.type)).toEqual([...DOCUMENT_TYPES]);
  });

  it('builds the router link of a list and of a document', () => {
    const kind = kindOfType('estimate')!;
    expect(documentsRoute('g1', kind)).toEqual(['/groups', 'g1', 'documents', 'estimates']);
    expect(documentsRoute('g1', kind, 'd1')).toEqual(['/groups', 'g1', 'documents', 'estimates', 'd1']);
  });

  it('allows the common filters and the ones of the type', () => {
    expect(filtersOf(kindOfType('order')!)).toEqual(COMMON_FILTERS);
    expect(filtersOf(kindOfType('invoice')!)).toEqual([...COMMON_FILTERS, 'documentType', 'sendStatus', 'hasCreditNote']);
  });

  it('names the text and the tone of every state of sending', () => {
    expect(sendStatusKey(null)).toBe('DOCUMENTS.SEND_STATUS.NONE');
    expect(sendStatusKey('takingCharge')).toBe('DOCUMENTS.SEND_STATUS.TAKINGCHARGE');
    expect(sendStatusKey('somethingNew')).toBe('DOCUMENTS.SEND_STATUS.OTHER');
    expect(sendStatusTone(null)).toBe('neutral');
    expect(sendStatusTone('notQueued')).toBe('neutral');
    expect(sendStatusTone('queued')).toBe('neutral');
    expect(sendStatusTone('rejected')).toBe('danger');
    expect(sendStatusTone('validationError')).toBe('danger');
    expect(sendStatusTone('accepted')).toBe('success');
    expect(sendStatusTone('manually')).toBe('success');
    expect(sendStatusTone('sent')).toBe('info');
  });

  it('has a text for every state of sending and every type of document in the dictionary', () => {
    const keys = [
      ...KNOWN_SEND_STATUSES.map((status) => sendStatusKey(status)),
      'DOCUMENTS.SEND_STATUS.NONE',
      'DOCUMENTS.SEND_STATUS.OTHER',
      ...DOCUMENT_KINDS.flatMap((kind) => [`DOCUMENTS.KIND.${kind.key}.TITLE`, `DOCUMENTS.KIND.${kind.key}.HINT`]),
    ];
    expect(keys.filter((key) => !dictionary.get(key))).toEqual([]);
  });

  describe('vatSummary', () => {
    it('sums the lines by rate and nature, sorted, without negative zero', () => {
      const rows = vatSummary([
        line({ index: 0, taxRate: 22, netTotal: 10, grossTotal: 12.2 }),
        line({ index: 1, taxRate: 22, netTotal: 5.55, grossTotal: 6.77 }),
        line({ index: 2, taxRate: 0, taxNature: 'N2.2', netTotal: 3, grossTotal: 3 }),
        line({ index: 3, taxRate: 0, taxNature: 'N1', netTotal: -2, grossTotal: -2 }),
        line({ index: 4, taxRate: 0, taxNature: null, netTotal: 1, grossTotal: 1 }),
        line({ index: 5, taxRate: 4, netTotal: 0, grossTotal: 0 }),
      ]);
      expect(rows).toEqual([
        { taxRate: 0, taxNature: null, taxable: 1, tax: 0 },
        { taxRate: 0, taxNature: 'N1', taxable: -2, tax: 0 },
        { taxRate: 0, taxNature: 'N2.2', taxable: 3, tax: 0 },
        { taxRate: 4, taxNature: null, taxable: 0, tax: 0 },
        { taxRate: 22, taxNature: null, taxable: 15.55, tax: 3.42 },
      ]);
      expect(Object.is(rows[1].tax, 0)).toBe(true);
    });

    it('sorts a nature against a missing one in either order', () => {
      const natures = (order: (string | null)[]) => vatSummary(order.map((taxNature, index) => line({ index, taxRate: 0, taxNature }))).map((row) => row.taxNature);
      expect(natures(['N1', null])).toEqual([null, 'N1']);
      expect(natures([null, 'N1'])).toEqual([null, 'N1']);
      expect(natures(['N2', 'N1', null, 'N3'])).toEqual([null, 'N1', 'N2', 'N3']);
    });

    it('is empty without lines', () => {
      expect(vatSummary([])).toEqual([]);
    });
  });

  describe('availableActions', () => {
    it('offers nothing to who cannot write or for an unknown type', () => {
      expect(availableActions(detail({ actions: { resend: true, edit: true, manual: true } }), false)).toEqual([]);
      expect(availableActions(detail({ type: 'mystery' }), true)).toEqual([]);
    });

    it('offers resend and manual as the server says, and no delete for a fiscal type', () => {
      const flags = { hasCreditNote: null, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: null };
      expect(availableActions(detail({ type: 'invoice', flags, actions: { resend: true, edit: false, manual: false } }), true)).toEqual(['resend']);
      expect(availableActions(detail({ type: 'invoice', flags, actions: { resend: false, edit: false, manual: true } }), true)).toEqual(['manual']);
      expect(availableActions(detail({ type: 'invoice', flags, actions: { resend: true, edit: false, manual: true } }), true)).toEqual(['resend', 'manual']);
    });

    it('offers the reset of an invoiced delivery note, and not its delete', () => {
      const flags = { hasCreditNote: null, invoiced: true, orderStatus: null, downloaded: null, movementCreated: null, queueError: null };
      expect(availableActions(detail({ type: 'delivery', flags }), true)).toEqual(['reset']);
    });

    it('offers the delete of a document that is not invoiced and did not move the stock', () => {
      const flags = { hasCreditNote: null, invoiced: false, orderStatus: null, downloaded: null, movementCreated: false, queueError: null };
      expect(availableActions(detail({ type: 'delivery', flags }), true)).toEqual(['delete']);
      expect(availableActions(detail({ type: 'delivery', flags: { ...flags, movementCreated: true } }), true)).toEqual([]);
      expect(availableActions(detail({ type: 'order', flags: { ...flags, invoiced: null } }), true)).toEqual(['delete']);
    });
  });
});
