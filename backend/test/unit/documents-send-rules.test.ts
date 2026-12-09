import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { isWithdrawable, queueRecordStateOf } from '../../src/db/queue-record-rules.ts';
import { documentActionsOf, idObjectOf, resendConflictOf, sendStatusOf } from '../../src/modules/documents/documents.send.rules.ts';

const NOW = new Date('2026-12-04T10:00:00Z');
const sale = new ObjectId();

describe('the rules of the send of the fiscal documents', () => {
  it('reads the state of sending and the ids of a stored document', () => {
    assert.deepEqual([sendStatusOf({}), sendStatusOf({ sendStatus: '' }), sendStatusOf({ sendStatus: 4 }), sendStatusOf({ sendStatus: 'rejected' })], [null, null, null, 'rejected']);
    assert.deepEqual([idObjectOf(sale), idObjectOf(sale.toHexString())?.equals(sale), idObjectOf('xyz'), idObjectOf(7), idObjectOf(sale.toHexString().toUpperCase())], [sale, true, null, null, null]);
  });

  it('judges the state of an invoice and says why not, in the order type, state, sale', () => {
    const invoice = (values: Record<string, unknown>) => ({ type: 'invoice', saleId: sale, ...values });
    assert.deepEqual(resendConflictOf({ type: 'delivery', saleId: sale }), { field: 'type', issue: 'notAllowed' });
    // A credit note is a document only: it has no sale to read, and is sent again from the same states as an invoice.
    assert.equal(resendConflictOf({ type: 'credit-note' }), null);
    assert.deepEqual(resendConflictOf({ type: 'credit-note', sendStatus: 'manually' }), { field: 'sendStatus', issue: 'manually' });
    assert.deepEqual(resendConflictOf(invoice({ sendStatus: 'manually' })), { field: 'sendStatus', issue: 'manually' });
    assert.deepEqual(resendConflictOf(invoice({ sendStatus: 'queued' })), { field: 'sendStatus', issue: 'notResendable' });
    assert.deepEqual(resendConflictOf(invoice({ saleId: undefined })), { field: 'saleId', issue: 'missing' });
    for (const status of [undefined, null, '', 'notQueued', 'validationError', 'rejected', 'processingError']) {
      assert.equal(resendConflictOf(invoice({ sendStatus: status })), null, String(status));
    }
  });

  it('offers the actions of a fiscal document from its state and the record of its queue, and none for another type', () => {
    const state = (record: Record<string, unknown>) => queueRecordStateOf(record);
    const invoice = { type: 'invoice', saleId: sale, sendStatus: 'rejected' };
    const none = { logistaExport: false, stockLoad: false };
    assert.deepEqual(documentActionsOf(invoice, null, NOW, true), { resend: true, edit: true, manual: true, ...none });
    assert.deepEqual(documentActionsOf(invoice, state({ worker: { state: 'uploading' } }), NOW, true), { resend: false, edit: false, manual: false, ...none });
    assert.deepEqual(documentActionsOf({ ...invoice, sendStatus: 'manually' }, null, NOW, true), { resend: false, edit: false, manual: false, ...none });
    assert.deepEqual(documentActionsOf({ type: 'credit-note', sendStatus: 'rejected' }, null, NOW, true), { resend: true, edit: true, manual: true, ...none });
    assert.equal(documentActionsOf({ type: 'delivery' }, null, NOW, true), null);
  });

  it('offers a supplier order its two actions: the export when a line has a code, the load when the warehouse is on, nothing was loaded and a product line exists', () => {
    const product = new ObjectId();
    const order = { type: 'order', records: [{ _id: product, code: '1234', qt: 10, freeProduct: false }, { freeProduct: true, qt: 1 }] };
    const base = { resend: false, edit: false, manual: false };
    assert.deepEqual(documentActionsOf(order, null, NOW, true), { ...base, logistaExport: true, stockLoad: true });
    assert.deepEqual(documentActionsOf(order, null, NOW, false), { ...base, logistaExport: true, stockLoad: false });
    assert.deepEqual(documentActionsOf({ ...order, movementCreated: true }, null, NOW, true), { ...base, logistaExport: true, stockLoad: false });
    assert.deepEqual(documentActionsOf({ type: 'order', records: [{ freeProduct: true, qt: 1 }] }, null, NOW, true), { ...base, logistaExport: false, stockLoad: false });
    assert.deepEqual(documentActionsOf({ type: 'order' }, null, NOW, true), { ...base, logistaExport: false, stockLoad: false });
  });

  it('reads a record of the queue: what it has and what it has not, with a worker that is not an object or has no state', () => {
    assert.deepEqual(queueRecordStateOf({}), { uploaded: false, sent: false, hasError: false, retried: false, workerState: null, leaseUntil: null });
    assert.deepEqual(queueRecordStateOf({ hubId: 'H', sent: true, error: { errorCode: 'X' }, worker: { state: 'done', leaseUntil: NOW } }), { uploaded: true, sent: true, hasError: true, retried: false, workerState: 'done', leaseUntil: NOW });
    assert.deepEqual([queueRecordStateOf({ error: { errorCode: '0099' } }).retried, queueRecordStateOf({ error: 'text' }).retried], [true, false]);
    assert.deepEqual([queueRecordStateOf({ error: null, worker: 'x' }).workerState, queueRecordStateOf({ worker: { state: 3, leaseUntil: 'x' } })], ['', { uploaded: false, sent: false, hasError: false, retried: false, workerState: '', leaseUntil: null }]);
    assert.equal(isWithdrawable(queueRecordStateOf({ worker: {} }), 'manual', NOW), false);
  });
});
