import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { billRef, enc, lineRef } from '../../src/modules/table-qr/table-qr.rule.ts';

describe('the reference of a bill', () => {
  const key = Buffer.alloc(32, 7);
  it('is the HMAC-SHA256 under the key of the place over the encoded domain, table and bill, cut at 16 bytes', () => {
    const expected = createHmac('sha256', key).update(enc('flood-table-bill', 't1', 'bill-1')).digest().subarray(0, 16).toString('base64url');
    assert.equal(billRef(key, 't1', 'bill-1'), expected);
    assert.equal(expected.length, 22);
    assert.match(expected, /^[A-Za-z0-9_-]{22}$/);
  });

  it('depends on the key, the table and the bill, with no ambiguity between the fields', () => {
    const refs = new Set([billRef(key, 't1', 'b'), billRef(key, 't2', 'b'), billRef(key, 't1', 'c'), billRef(Buffer.alloc(32, 8), 't1', 'b'), billRef(key, 't', '1b'), billRef(key, 't1b', '')]);
    assert.equal(refs.size, 6);
    assert.equal(billRef(key, 't1', 'b'), billRef(key, 't1', 'b'));
  });
});

describe('the id of a line', () => {
  const key = Buffer.alloc(32, 7);
  it('is the HMAC under the key over the domain, table, bill and line, and depends on every one of them', () => {
    const expected = createHmac('sha256', key).update(enc('flood-table-bill-line', 't1', 'b', 'l1')).digest().subarray(0, 16).toString('base64url');
    assert.equal(lineRef(key, 't1', 'b', 'l1'), expected);
    const ids = new Set([lineRef(key, 't1', 'b', 'l1'), lineRef(key, 't2', 'b', 'l1'), lineRef(key, 't1', 'c', 'l1'), lineRef(key, 't1', 'b', 'l2'), lineRef(Buffer.alloc(32, 8), 't1', 'b', 'l1'), lineRef(key, 't1', 'bl', '1'), billRef(key, 't1', 'b')]);
    assert.equal(ids.size, 7);
  });
});
