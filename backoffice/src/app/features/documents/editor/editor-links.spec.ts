import { fakeDocument } from '../../../../testing/documents';
import { conversionsOf, editRoute, newRoute } from './editor-links';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';

describe('newRoute', () => {
  it('opens the editor under the list of the type', () => {
    expect(newRoute(GROUP, 'estimates')).toEqual(['/groups', GROUP, 'documents', 'estimates', 'new']);
  });
});

describe('editRoute', () => {
  const editable = (overrides = {}) => fakeDocument({ actions: { resend: false, edit: true, manual: false }, ...overrides });

  it('opens a fiscal document the server allows to change', () => {
    expect(editRoute(GROUP, editable(), true)).toEqual(['/groups', GROUP, 'documents', 'invoices', DOC, 'edit']);
  });

  it('opens a document that is not fiscal while it is not invoiced', () => {
    const delivery = fakeDocument({ type: 'delivery', actions: null });
    expect(editRoute(GROUP, delivery, true)).toEqual(['/groups', GROUP, 'documents', 'delivery-notes', DOC, 'edit']);
    expect(editRoute(GROUP, fakeDocument({ type: 'delivery', actions: null, flags: { ...delivery.flags, invoiced: true } }), true)).toBeNull();
  });

  it('does not change a supplier order whose goods were loaded into the warehouse', () => {
    const order = fakeDocument({ type: 'order', actions: null });
    expect(editRoute(GROUP, order, true)).toEqual(['/groups', GROUP, 'documents', 'supplier-orders', DOC, 'edit']);
    expect(editRoute(GROUP, fakeDocument({ type: 'order', actions: null, flags: { ...order.flags, movementCreated: true } }), true)).toBeNull();
  });

  it('gives nothing without the permission, to a fiscal document the server forbids, or to a type that is not written by hand', () => {
    expect(editRoute(GROUP, editable(), false)).toBeNull();
    expect(editRoute(GROUP, fakeDocument(), true)).toBeNull();
    expect(editRoute(GROUP, fakeDocument({ actions: null }), true)).toBeNull();
    expect(editRoute(GROUP, fakeDocument({ type: 'passive-invoice' }), true)).toBeNull();
    expect(editRoute(GROUP, fakeDocument({ type: 'unknown' as never }), true)).toBeNull();
  });

  it('changes the credit note of an invoice only when it kept what it took back, and a free one', () => {
    const links = fakeDocument().links;
    const fromDocument = { id: DOC, displayNumber: 'FT 1' } as never;
    const legacy = editable({ type: 'credit-note', links: { ...links, fromDocument } });
    expect(editRoute(GROUP, legacy, true)).toBeNull();
    const kept = editable({ type: 'credit-note', links: { ...links, fromDocument }, credit: { lines: [{ index: 0, qt: 1 }], loadStock: true } });
    expect(editRoute(GROUP, kept, true)).toEqual(['/groups', GROUP, 'documents', 'credit-notes', DOC, 'edit']);
    expect(editRoute(GROUP, editable({ type: 'credit-note' }), true)).toEqual(['/groups', GROUP, 'documents', 'credit-notes', DOC, 'edit']);
  });
});

describe('conversionsOf', () => {
  const flags = (invoiced: boolean | null) => ({ ...fakeDocument().flags, invoiced });

  it('makes an invoice from an estimate or a pro forma that is not invoiced', () => {
    for (const type of ['estimate', 'proforma']) {
      expect(conversionsOf(GROUP, fakeDocument({ type, flags: flags(false) }), true)).toEqual([
        { labelKey: 'DOCUMENTS.EDITOR.CONVERT.TO_INVOICE', route: ['/groups', GROUP, 'documents', 'invoices', 'new'], query: { fromDocumentId: DOC } },
      ]);
    }
  });

  it('makes a deferred invoice from a delivery note that is not invoiced', () => {
    expect(conversionsOf(GROUP, fakeDocument({ type: 'delivery', flags: flags(false) }), true)).toEqual([
      { labelKey: 'DOCUMENTS.EDITOR.CONVERT.DELIVERY_TO_INVOICE', route: ['/groups', GROUP, 'documents', 'invoices', 'new'], query: { deliveryIds: DOC } },
    ]);
  });

  it('makes a credit note from an invoice', () => {
    expect(conversionsOf(GROUP, fakeDocument(), true)).toEqual([
      { labelKey: 'DOCUMENTS.EDITOR.CONVERT.CREDIT_NOTE', route: ['/groups', GROUP, 'documents', 'credit-notes', 'new'], query: { fromDocumentId: DOC } },
    ]);
  });

  it('gives nothing without the permission, for an invoiced source or any other type', () => {
    expect(conversionsOf(GROUP, fakeDocument(), false)).toEqual([]);
    expect(conversionsOf(GROUP, fakeDocument({ type: 'estimate', flags: flags(true) }), true)).toEqual([]);
    expect(conversionsOf(GROUP, fakeDocument({ type: 'delivery', flags: flags(null) }), true)).toEqual([]);
    expect(conversionsOf(GROUP, fakeDocument({ type: 'order' }), true)).toEqual([]);
  });
});
