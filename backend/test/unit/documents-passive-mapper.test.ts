import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { documentDetail } from '../../src/modules/documents/documents.mapper.ts';

/** The passive section of the detail reads whatever is stored without trusting it: the odd shapes of a document edited by hand. */
const detailOf = (passive: unknown) =>
  documentDetail(
    { _id: new ObjectId(), type: 'passive-invoice', number: 'FT/1', floodCloud: { passive }, records: [] },
    { operators: new Map(), language: null, issues: null, original: null, creditNotes: [], lastError: null, saleVisible: false },
  );

describe('the passive section of a document detail', () => {
  it('reads a complete section as it is', () => {
    const product = new ObjectId();
    const { passive } = detailOf({ kind: 'p7m', signature: 'notVerified', documentType: 'TD01', stockLoaded: true, fileId: new ObjectId(), matches: [{ line: 2, productId: product, by: 'barcode' }], issues: [{ field: 'lines.0', code: 'x', severity: 'error' }] });
    assert.deepEqual([passive?.kind, passive?.signature, passive?.stockLoaded, passive?.hasFile], ['p7m', 'notVerified', true, true]);
    assert.deepEqual(passive?.matches, [{ line: 2, productId: product.toHexString(), by: 'barcode' }]);
    assert.deepEqual(passive?.issues, [{ field: 'lines.0', code: 'x', severity: 'error' }]);
  });

  it('reads an unknown or damaged section as empty', () => {
    const { passive } = detailOf({ kind: 'zip', signature: 'maybe', matches: [null, 5, { line: 'x' }], issues: [null, { severity: 'fatal' }] });
    assert.deepEqual([passive?.kind, passive?.signature, passive?.stockLoaded, passive?.hasFile], [null, null, false, false]);
    assert.deepEqual(passive?.matches, [{ line: 0, productId: null, by: null }, { line: 0, productId: null, by: null }, { line: 0, productId: null, by: null }]);
    assert.deepEqual(passive?.issues, [{ field: '', code: '', severity: 'warning' }, { field: '', code: '', severity: 'warning' }]);
    assert.equal(detailOf(undefined).passive?.kind, null);
  });
});
