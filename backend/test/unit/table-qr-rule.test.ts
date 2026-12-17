import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TABLE_QR_CODE_LENGTH, TABLE_QR_VERSION, dynamicKeyOf, dynamicTag, enc, encodeCode, parseCode, sameTag, staticTag } from '../../src/modules/table-qr/table-qr.rule.ts';

interface Vectors {
  readonly kidHex: string;
  readonly static: ReadonlyArray<{ tableId: string; gen: number; code: string }>;
  readonly dynamic: ReadonlyArray<{ tableId: string; billId: string; code: string }>;
}

const vectors = JSON.parse(readFileSync(new URL('../fixtures/table-qr-vectors.json', import.meta.url), 'utf8')) as Vectors;
const key = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
const kid = Buffer.from(vectors.kidHex, 'hex');

/** The rule written once more, from the words of the specification, with nothing of the implementation. */
function independent(kind: 'static' | 'dynamic', tableId: string, last: string): string {
  const hmac = (secret: Buffer, message: Buffer): Buffer => createHmac('sha256', secret).update(message).digest();
  const field = (text: string): Buffer => {
    const bytes = Buffer.from(text, 'utf8');
    return Buffer.concat([Buffer.from([bytes.length >> 8, bytes.length & 0xff]), bytes]);
  };
  const message = Buffer.concat(['flood-table-qr', '1', kind, kid.toString('base64url'), tableId, last].map(field));
  const derived = hmac(key, Buffer.concat(['flood-table-qr-dynamic-key', '1'].map(field)));
  const tag = hmac(kind === 'dynamic' ? derived : key, message).subarray(0, 16);
  return Buffer.concat([Buffer.from([1]), kid, tag]).toString('base64url');
}

describe('the rule of the QR codes of the tables', () => {
  it('reproduces every public vector, with the implementation and with an independent construction', () => {
    assert.ok(vectors.static.length >= 5 && vectors.dynamic.length >= 5);
    for (const vector of vectors.static) {
      assert.equal(encodeCode(kid, staticTag(key, kid, vector.tableId, vector.gen)), vector.code);
      assert.equal(independent('static', vector.tableId, String(vector.gen)), vector.code);
    }
    for (const vector of vectors.dynamic) {
      assert.equal(encodeCode(kid, dynamicTag(dynamicKeyOf(key), kid, vector.tableId, vector.billId)), vector.code);
      assert.equal(independent('dynamic', vector.tableId, vector.billId), vector.code);
    }
    assert.ok(vectors.static.some((vector) => vector.tableId.length === 40) && vectors.static.some((vector) => vector.gen > 0));
  });

  it('derives the key of the variable codes from K alone, 32 bytes, apart from K and from every tag', () => {
    const derived = dynamicKeyOf(key);
    assert.equal(derived.length, 32);
    assert.equal(derived.toString('base64url'), createHmac('sha256', key).update(Buffer.from('001a666c6f6f642d7461626c652d71722d64796e616d69632d6b6579' + '000131', 'hex')).digest().toString('base64url'));
    assert.notDeepEqual(derived, key);
    assert.notDeepEqual(dynamicKeyOf(randomBytes(32)), derived);
    // A code made with K (the old rule) is not the one made with K_dyn.
    assert.notDeepEqual(dynamicTag(key, kid, 't1', 'b1'), dynamicTag(derived, kid, 't1', 'b1'));
  });

  it('writes a code of 34 characters and reads it back, strictly', () => {
    const code = encodeCode(kid, staticTag(key, kid, 't1', 0));
    assert.equal(code.length, TABLE_QR_CODE_LENGTH);
    const parsed = parseCode(code);
    assert.deepEqual([parsed?.kid.equals(kid), parsed?.tag.equals(staticTag(key, kid, 't1', 0))], [true, true]);
    const bytes = Buffer.from(code, 'base64url');
    const wrongVersion = Buffer.concat([Buffer.from([TABLE_QR_VERSION + 1]), bytes.subarray(1)]).toString('base64url');
    const spareBits = `${code.slice(0, -1)}B`;
    const bad: unknown[] = [undefined, null, 5, '', code.slice(1), `${code}A`, `${code}=`, ` ${code.slice(1)}`, `${code.slice(0, -1)}+`, `${code.slice(0, -1)}.`, wrongVersion, spareBits, { toString: () => code }];
    for (const value of bad) {
      assert.equal(parseCode(value), null, String(value));
    }
  });

  it('keeps the two kinds of tag apart and every input in its own field', () => {
    assert.notDeepEqual(staticTag(key, kid, 't1', 0), dynamicTag(dynamicKeyOf(key), kid, 't1', '0'));
    assert.notDeepEqual(staticTag(key, kid, 't1', 0), staticTag(key, kid, 't1', 1));
    assert.notDeepEqual(staticTag(key, kid, 't1', 0), staticTag(key, kid, 't2', 0));
    assert.notDeepEqual(dynamicTag(dynamicKeyOf(key), kid, 'ab', 'c'), dynamicTag(dynamicKeyOf(key), kid, 'a', 'bc'));
    assert.notDeepEqual(staticTag(key, kid, 't1', 0), staticTag(randomBytes(32), kid, 't1', 0));
    assert.notDeepEqual(staticTag(key, kid, 't1', 0), staticTag(key, randomBytes(8), 't1', 0));
  });

  it('encodes the fields with a length of two bytes and refuses a field that does not fit', () => {
    assert.equal(enc('ab', 'c').toString('hex'), '00026162' + '000163');
    assert.equal(enc('è').toString('hex'), '0002c3a8');
    assert.equal(enc().length, 0);
    assert.equal(enc('x'.repeat(65_535)).length, 65_537);
    assert.throws(() => enc('x'.repeat(65_536)), RangeError);
  });

  it('compares tags in constant time and only when they have the same length', () => {
    const tag = staticTag(key, kid, 't1', 0);
    assert.equal(sameTag(tag, Buffer.from(tag)), true);
    assert.equal(sameTag(tag, staticTag(key, kid, 't1', 1)), false);
    assert.equal(sameTag(tag, tag.subarray(0, 15)), false);
  });
});
