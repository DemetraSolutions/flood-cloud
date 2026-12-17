import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createTableBillsService } from '../../src/modules/table-bills/table-bills.service.ts';
import type { TableBillsServiceDeps } from '../../src/modules/table-bills/table-bills.service.ts';
import type { TableTarget } from '../../src/modules/table-qr/table-qr.resolver.ts';
import { tableStateKey } from '../../src/modules/store-table-states/store-table-states.document.ts';

const placeId = new ObjectId();
const companyId = new ObjectId();
const target = (over: Partial<TableTarget> = {}): TableTarget =>
  ({ place: { id: placeId.toHexString(), name: 'Locale' }, table: { name: 'T1', roomName: 'Sala' }, mode: 'static', caller: {}, holder: {}, access: {}, placeId, tableId: 't1', billId: null, refOf: (billId: string) => `ref-${billId}`, lineRefOf: (billId: string, id: string) => `${billId}:${id}`, ...over }) as unknown as TableTarget;
const stored = (cloud: Document | undefined, extra: Document = {}): Document => ({ companyId, finalTotalCheckout: 10, products: [{ timestampId: 'a', qt: 1, price: { taxed: 10, discount: 0 } }], payments: [], ...(cloud === undefined ? {} : { floodCloud: cloud }), ...extra });
const cloud = (extra: Document = {}) => ({ key: tableStateKey(placeId, 't1'), billId: 'b1', rev: 3, savedAt: 1000, ...extra });
const service = (documents: Document[], over: Partial<TableBillsServiceDeps> = {}, tgt = target()) =>
  createTableBillsService({ resolver: { resolveTarget: async () => tgt }, reader: { read: async () => documents }, currency: async () => 'EUR', store: async () => ({ online: true, acceptsTablePayments: false, keyId: null }), ...over });
const principal = {} as never;

describe('the service of the bills of the tables', () => {
  it('gives the names as the resolution made them, a table without a bill as open: false, and the lines with the ids the target makes', async () => {
    const { view } = await service([], {}, target({ table: { name: 'T1', roomName: 'R' } })).read(principal, 'code');
    assert.deepEqual([view.place.id, view.table, view.open, view.bill], [placeId.toHexString(), { name: 'T1', roomName: 'R' }, false, null]);
    const read = await service([stored(cloud())]).read(principal, 'code');
    assert.equal(read.view.bill!.lines[0]!.lineId, 'b1:a');
  });

  it('reads the revision, taking a missing or invalid one as zero', async () => {
    for (const [rev, expected] of [[7, 7], [undefined, 0], [-1, 0], [1.5, 0], ['3', 0], [Number.MAX_SAFE_INTEGER + 2, 0]] as const) {
      const { etag } = await service([stored(cloud({ rev }))]).read(principal, 'code');
      assert.equal(etag, `"ref-b1.${expected}"`);
    }
  });

  it('judges the capability and the presence with what the store reports, and the currency of the company', async () => {
    const asked: string[] = [];
    const accepting = await service([stored(cloud())], { store: async (_a, p) => (asked.push(p.toHexString()), { online: true, acceptsTablePayments: true, keyId: null }), currency: async (_h, _a, id) => (asked.push(id.toHexString()), 'USD') }).read(principal, 'code');
    assert.deepEqual([accepting.view.bill!.acceptingPayments, accepting.view.bill!.reason, accepting.view.bill!.currency, asked], [true, null, 'USD', [companyId.toHexString(), placeId.toHexString()]]);
    const offline = await service([stored(cloud())], { store: async () => ({ online: false, acceptsTablePayments: true, keyId: null }) }).read(principal, 'code');
    assert.equal(offline.view.bill!.reason, 'placeOffline');
    assert.equal((await service([stored(cloud())]).read(principal, 'code')).view.bill!.reason, 'notAccepting');
  });

  it('reads the payments of the cloud from the ledger when it is given, and sees none without it', async () => {
    const accepting = { store: async () => ({ online: true, acceptsTablePayments: true, keyId: null }) };
    const seen: string[] = [];
    const ledger = { cloudPaymentIds: new Set<string>(), paidCents: 400, heldCents: 300, quantities: new Map() };
    const { view } = await service([stored(cloud())], { ...accepting, ledger: async (_t, billId) => (seen.push(billId), ledger) }).read(principal, 'code');
    assert.deepEqual([view.bill!.paidCents, view.bill!.heldCents, view.bill!.remainingCents, seen], [400, 300, 300, ['b1']]);
    assert.equal((await service([stored(cloud())], accepting).read(principal, 'code')).view.bill!.paidCents, 0);
  });

  it('uses the euro when the company is unknown, has no currency or a code that is not three capital letters', async () => {
    for (const [document, code] of [[stored(cloud(), { companyId: 'text' }), 'USD'], [stored(cloud()), null], [stored(cloud()), 'usd'], [stored(cloud()), 'EURO']] as const) {
      const { view } = await service([document], { currency: async () => code }).read(principal, 'code');
      assert.equal(view.bill!.currency, 'EUR');
    }
  });

  it('answers a variable code only with the bill it is bound to', async () => {
    const bound = target({ mode: 'dynamic', billId: 'b1' });
    assert.equal((await service([stored(cloud())], {}, bound).read(principal, 'code')).view.open, true);
    const other = await service([stored(cloud({ billId: 'b2' }))], {}, bound).read(principal, 'code');
    assert.deepEqual([other.view.open, other.view.bill, other.etag], [false, null, null]);
    // A bill that is not synced is not compared with the code.
    assert.equal((await service([stored(undefined)], {}, bound).read(principal, 'code')).view.bill!.reason, 'notSynced');
  });

  it('does not take as synced a document with a key that is not a text, a bill id that is not canonical, or a second document', async () => {
    for (const documents of [[stored(cloud({ key: 5 }))], [stored(cloud({ billId: 7 }))], [stored(cloud({ billId: 'has space' }))], [stored(cloud()), stored(undefined)], [stored(null as never)]]) {
      const { view, etag } = await service(documents).read(principal, 'code');
      assert.deepEqual([view.open, view.bill!.reason, view.bill!.ref, etag], [true, 'notSynced', null, null]);
    }
  });
});
