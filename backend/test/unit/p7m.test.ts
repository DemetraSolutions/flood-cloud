import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DerError, MAX_DER_DEPTH, childrenOf, oidOf, readNode } from '../../src/shared/cms/der.ts';
import { MAX_CONTENT_CHUNKS, P7mError, decodeBase64File, readP7m } from '../../src/shared/cms/p7m.ts';
import { DATA_OID, indefinite, lengthOf, oid, pemOf, signedFile, tlv } from '../helpers/p7m.ts';

const CONTENT = Buffer.from('<?xml version="1.0"?><a>invoice</a>');
const refused = (action: () => unknown, Class: typeof P7mError | typeof DerError, code: string) =>
  assert.throws(action, (error: unknown) => error instanceof Class && error.code === code && !error.message.includes('invoice'));

describe('the reader of ASN.1', () => {
  it('reads nodes with a short, a long and an indefinite length', () => {
    const short = readNode(tlv(0x04, Buffer.from('ab')), 0, 4, 0);
    assert.deepEqual([short.tagClass, short.constructed, short.tag, short.contentStart, short.contentEnd, short.next], [0, false, 4, 2, 4, 4]);
    const body = Buffer.alloc(300, 1);
    const long = readNode(tlv(0x04, body), 0, 304, 0);
    assert.deepEqual([long.contentStart, long.contentEnd, long.next], [4, 304, 304]);
    const open = indefinite(0x30, tlv(0x02, Buffer.from([1])));
    const node = readNode(open, 0, open.length, 0);
    assert.deepEqual([node.constructed, node.contentStart, node.contentEnd, node.next], [true, 2, 5, 7]);
    assert.equal(childrenOf(open, node, 0, 1).length, 1);
    // More children than the caller accepts is refused at the first one too many.
    const two = indefinite(0x30, tlv(0x02, Buffer.from([1])), tlv(0x02, Buffer.from([2])));
    assert.equal(childrenOf(two, readNode(two, 0, two.length, 0), 0, 2).length, 2);
    refused(() => childrenOf(two, readNode(two, 0, two.length, 0), 0, 1), DerError, 'structure');
    assert.equal(lengthOf(0x7f).length, 1);
    assert.equal(lengthOf(0x80).length, 2);
  });

  it('refuses every length, tag and nesting that does not fit', () => {
    refused(() => readNode(Buffer.from([0x30]), 0, 1, 0), DerError, 'truncated');
    refused(() => readNode(Buffer.from([0x04, 0x05, 1]), 0, 3, 0), DerError, 'truncated');
    refused(() => readNode(Buffer.from([0x04, 0x82, 0]), 0, 3, 0), DerError, 'truncated');
    refused(() => readNode(Buffer.from([0x04, 0x85, 1, 1, 1, 1, 1]), 0, 7, 0), DerError, 'length');
    refused(() => readNode(Buffer.from([0x04, 0x80, 0, 0]), 0, 4, 0), DerError, 'length');
    refused(() => readNode(Buffer.from([0x1f, 0x81, 0x01, 0x00]), 0, 4, 0), DerError, 'tag');
    refused(() => readNode(Buffer.from([0x30, 0x80, 0x04, 0x00]), 0, 4, 0), DerError, 'truncated');
    refused(() => readNode(Buffer.from([0x30, 0x80]), 0, 2, 0), DerError, 'truncated');
    refused(() => readNode(Buffer.from([0x04, 0x00]), 0, 2, MAX_DER_DEPTH + 1), DerError, 'depth');
    // An indefinite node nested deeper than the limit.
    let nested: Buffer = Buffer.alloc(0);
    for (let level = 0; level < MAX_DER_DEPTH + 2; level += 1) {
      nested = indefinite(0x30, nested);
    }
    refused(() => readNode(nested, 0, nested.length, 0), DerError, 'depth');
    refused(() => childrenOf(Buffer.from([0x04, 0x00]), readNode(Buffer.from([0x04, 0x00]), 0, 2, 0), 0, 1), DerError, 'structure');
  });

  it('decodes object identifiers and refuses what is not one', () => {
    const node = (bytes: Buffer) => readNode(bytes, 0, bytes.length, 0);
    assert.equal(oidOf(oid(DATA_OID), node(oid(DATA_OID))), DATA_OID);
    assert.equal(oidOf(oid('2.999.3'), node(oid('2.999.3'))), '2.999.3');
    assert.equal(oidOf(oid('0.9'), node(oid('0.9'))), '0.9');
    assert.equal(oidOf(oid('1.2.840.113549'), node(oid('1.2.840.113549'))), '1.2.840.113549');
    for (const bytes of [tlv(0x04, Buffer.from([1])), tlv(0x06), tlv(0x06, Buffer.from([0x2a, 0x86])), tlv(0x06, Buffer.alloc(65, 1)), tlv(0x06, Buffer.from([0x2a, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x01])), tlv(0x26, tlv(0x06, Buffer.from([1])))]) {
      refused(() => oidOf(bytes, node(bytes)), DerError, 'oid');
    }
  });
});

describe('the content of a signed file', () => {
  it('takes it from DER, from BER with indefinite lengths and chunks, and from Base64 with or without armour', () => {
    for (const options of [{}, { chunks: 7 }, { indefinite: true }, { indefinite: true, chunks: 5 }]) {
      const file = signedFile(CONTENT, options);
      assert.deepEqual(readP7m(file, 1000), CONTENT, JSON.stringify(options));
      assert.deepEqual(readP7m(pemOf(file), 1000), CONTENT);
      assert.deepEqual(readP7m(pemOf(file, false), 1000), CONTENT);
    }
    // Padding of zeros after the structure is tolerated.
    assert.deepEqual(readP7m(Buffer.concat([signedFile(CONTENT), Buffer.alloc(3)]), 1000), CONTENT);
    // Chunks that are themselves constructed.
    const nested = tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30, tlv(0x02, Buffer.from([1])), tlv(0x31), tlv(0x30, oid(DATA_OID), tlv(0xa0, tlv(0x24, tlv(0x24, tlv(0x04, CONTENT))))))));
    assert.deepEqual(readP7m(nested, 1000), CONTENT);
  });

  it('refuses a file that is not Base64, not signed data, detached, not a structure, with trailing bytes or too large', () => {
    refused(() => readP7m(Buffer.from(''), 100), P7mError, 'base64');
    refused(() => readP7m(Buffer.from('not base64 at all!'), 100), P7mError, 'base64');
    refused(() => readP7m(Buffer.from('QUJD'), 100), P7mError, 'malformed');
    refused(() => readP7m(Buffer.from('QUJDRA'), 100), P7mError, 'base64');
    refused(() => readP7m(Buffer.from('QU=DRA=='), 100), P7mError, 'base64');
    refused(() => readP7m(signedFile(CONTENT, { type: '1.2.840.113549.1.7.1' }), 1000), P7mError, 'notSignedData');
    refused(() => readP7m(signedFile(CONTENT, { detached: true }), 1000), P7mError, 'detached');
    refused(() => readP7m(signedFile(CONTENT), 5), P7mError, 'tooLarge');
    refused(() => readP7m(signedFile(CONTENT, { chunks: 4 }), 10), P7mError, 'tooLarge');
    refused(() => readP7m(Buffer.concat([signedFile(CONTENT), Buffer.from([1])]), 1000), P7mError, 'trailing');
    refused(() => readP7m(tlv(0x31), 100), P7mError, 'base64');
    refused(() => readP7m(pemOf(tlv(0x31, tlv(0x04))), 100), P7mError, 'malformed');
    refused(() => readP7m(Buffer.from([0x30, 0x80, 0x00, 0x00]), 100), P7mError, 'malformed');
    // Truncations of a good file at every length are malformed (never another error, never a crash).
    const good = signedFile(CONTENT, { indefinite: true, chunks: 6 });
    for (let size = 1; size < good.length; size += 1) {
      assert.throws(() => readP7m(good.subarray(0, size), 1000), (error: unknown) => error instanceof P7mError, `truncated at ${String(size)}`);
    }
  });

  it('refuses a structure whose parts are not those of signed data', () => {
    const version = tlv(0x02, Buffer.from([1]));
    const digests = tlv(0x31);
    const encapsulated = (...parts: Buffer[]) => tlv(0x30, oid(DATA_OID), ...parts);
    const wrap = (...signedParts: Buffer[]) => tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30, ...signedParts)));
    const cases: Buffer[] = [
      tlv(0x30),
      tlv(0x30, oid('1.2.840.113549.1.7.2')),
      tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0x30)),
      tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0)),
      tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30), tlv(0x30))),
      tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x04, Buffer.from([1])))),
      wrap(),
      wrap(version, digests),
      wrap(digests, version, encapsulated()),
      wrap(version, digests, tlv(0x04)),
      wrap(version, digests, tlv(0x30)),
      wrap(version, digests, tlv(0x30, oid(DATA_OID), tlv(0xa0, tlv(0x04)), tlv(0x04))),
      wrap(version, digests, encapsulated(tlv(0x04, Buffer.from('x')))),
      wrap(version, digests, encapsulated(tlv(0xa0))),
      wrap(version, digests, encapsulated(tlv(0xa0, tlv(0x04), tlv(0x04)))),
      wrap(version, digests, encapsulated(tlv(0xa0, tlv(0x02, Buffer.from([1]))))),
      wrap(version, digests, encapsulated(tlv(0xa0, tlv(0x24, tlv(0x02, Buffer.from([1])))))),
      wrap(version, digests, tlv(0x30, tlv(0x04), tlv(0xa0, tlv(0x04)))),
    ];
    for (const [index, file] of cases.entries()) {
      assert.throws(() => readP7m(file, 100), (error: unknown) => error instanceof P7mError && error.code !== 'detached', `case ${String(index)}`);
    }
    // Constructed octet strings nested past the limit.
    let deep = tlv(0x04, CONTENT);
    for (let level = 0; level < MAX_DER_DEPTH + 2; level += 1) {
      deep = tlv(0x24, deep);
    }
    refused(() => readP7m(tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30, version, digests, encapsulated(tlv(0xa0, deep))))), 1000), P7mError, 'malformed');
    assert.equal(decodeBase64File(Buffer.from('QUJD')).toString(), 'ABC');
  });

  it('refuses a structure made of more nodes than a signed file has, before they cost memory', () => {
    const version = tlv(0x02, Buffer.from([1]));
    const digests = tlv(0x31);
    const signedOf = (...encapsulatedParts: Buffer[]) => (...extra: Buffer[]) => tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30, version, digests, tlv(0x30, oid(DATA_OID), ...encapsulatedParts), ...extra)));
    const octets = (...chunks: Buffer[]) => tlv(0xa0, tlv(0x24, ...chunks));
    const empty = (count: number): Buffer => Buffer.alloc(count * 2, Buffer.from([0x04, 0x00]));
    // The content in as many chunks as the budget allows is read; one more chunk is refused, at the first level or deeper.
    assert.deepEqual(readP7m(signedOf(octets(empty(MAX_CONTENT_CHUNKS - 1), tlv(0x04, CONTENT)))(), CONTENT.length + 10), CONTENT);
    refused(() => readP7m(signedOf(octets(empty(MAX_CONTENT_CHUNKS), tlv(0x04, CONTENT)))(), CONTENT.length + 10), P7mError, 'malformed');
    refused(() => readP7m(signedOf(octets(tlv(0x24, empty(MAX_CONTENT_CHUNKS - 1)), tlv(0x24, empty(2))))(), 100), P7mError, 'malformed');
    // Millions of empty nodes after the parts of SignedData, beside the content or around it.
    const filler = Buffer.alloc(2_000_000, Buffer.from([0x05, 0x00]));
    const plain = tlv(0xa0, tlv(0x04, CONTENT));
    refused(() => readP7m(signedOf(plain)(tlv(0xa0), tlv(0xa1), tlv(0x31), filler), 100), P7mError, 'malformed');
    assert.deepEqual(readP7m(signedOf(plain)(tlv(0xa0), tlv(0xa1), tlv(0x31)), 100), CONTENT);
    refused(() => readP7m(signedOf(plain, filler)(), 100), P7mError, 'malformed');
    refused(() => readP7m(signedOf(tlv(0xa0, tlv(0x04, CONTENT), filler))(), 100), P7mError, 'malformed');
    refused(() => readP7m(tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30, version, digests, tlv(0x30, oid(DATA_OID), plain))), filler), 100), P7mError, 'malformed');
    refused(() => readP7m(tlv(0x30, oid('1.2.840.113549.1.7.2'), tlv(0xa0, tlv(0x30, version, digests, tlv(0x30, oid(DATA_OID), plain)), filler)), 100), P7mError, 'malformed');
  });
});
