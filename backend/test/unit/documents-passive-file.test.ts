import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/http/errors.ts';
import { openPassiveFile, readPassiveInvoice, sha256Of, sniff } from '../../src/modules/documents/documents.passive.file.ts';
import { invoiceFile, invoiceXml } from '../helpers/passive-invoice.ts';
import { pemOf, signedFile } from '../helpers/p7m.ts';

/** The opening of the files of the passive invoices: the name against the content, the layers of signature, and the errors of the readers as the fields of the answer. */
const xml = invoiceFile();
const details = (action: () => unknown): [string, unknown] => {
  try {
    action();
  } catch (error) {
    assert.ok(error instanceof AppError);
    return [error.code, (error as AppError & { details?: unknown }).details];
  }
  return assert.fail('accepted');
};

describe('what a file is', () => {
  it('tells XML, binary, Base64 and nothing else apart', () => {
    assert.equal(sniff(xml), 'xml');
    assert.equal(sniff(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(' \r\n\t<a/>')])), 'xml');
    assert.equal(sniff(signedFile(xml)), 'der');
    assert.equal(sniff(pemOf(signedFile(xml))), 'base64');
    assert.equal(sniff(pemOf(signedFile(xml), false)), 'base64');
    assert.equal(sniff(Buffer.from('%PDF-1.7')), null);
    assert.equal(sniff(Buffer.from('abc')), null);
    assert.equal(sniff(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])), null);
    assert.equal(sniff(Buffer.alloc(0)), null);
    assert.equal(sha256Of(Buffer.from('a')), 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });
});

describe('the opening of a file', () => {
  it('opens a plain XML and a signed one, in the three ways a signed file is sent', () => {
    assert.deepEqual([openPassiveFile('Fattura.XML', xml).kind, openPassiveFile('fattura.xml', xml).signature], ['xml', 'none']);
    const signed = signedFile(xml);
    for (const file of [signed, signedFile(xml, { chunks: 200, indefinite: true }), pemOf(signed), pemOf(signed, false)]) {
      const opened = openPassiveFile('IT01234567890_00001.xml.P7M', file);
      assert.deepEqual([opened.kind, opened.signature, opened.xml.equals(xml)], ['p7m', 'notVerified', true]);
    }
    assert.equal(openPassiveFile('a.p7m', signed).kind, 'p7m');
  });

  it('takes off the layers of a file signed more than once, up to three', () => {
    const twice = signedFile(signedFile(xml));
    assert.equal(openPassiveFile('a.xml.p7m', twice).xml.equals(xml), true);
    assert.equal(openPassiveFile('a.xml.p7m', signedFile(signedFile(signedFile(xml)))).xml.equals(xml), true);
    assert.deepEqual(details(() => openPassiveFile('a.xml.p7m', signedFile(signedFile(signedFile(signedFile(xml)))))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.content' }]]);
  });

  it('refuses an empty file, an extension that is not allowed and a content that is not what the name says', () => {
    assert.deepEqual(details(() => openPassiveFile('a.xml', Buffer.alloc(0))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'required' }]]);
    for (const [name, bytes] of [
      ['a.pdf', xml],
      ['a', xml],
      ['a.xml.exe', xml],
      ['a.xml', signedFile(xml)],
      ['a.xml', Buffer.from('%PDF-1.7 not an invoice')],
      ['a.p7m', xml],
      ['a.xml.p7m', Buffer.from('%PDF-1.7 not an invoice')],
    ] as const) {
      assert.deepEqual(details(() => openPassiveFile(name, bytes)), ['UNSUPPORTED_MEDIA_TYPE', undefined], name);
    }
  });

  it('refuses a signed file that cannot be read, with the code of the reader', () => {
    assert.deepEqual(details(() => openPassiveFile('a.p7m', signedFile(xml, { detached: true }))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.detached' }]]);
    assert.deepEqual(details(() => openPassiveFile('a.p7m', Buffer.from([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.malformed' }]]);
    assert.deepEqual(details(() => openPassiveFile('a.p7m', signedFile(xml, { type: '1.2.3.4' }))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.notSignedData' }]]);
    assert.deepEqual(details(() => openPassiveFile('a.p7m', signedFile(Buffer.from('not an invoice')))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.content' }]]);
    assert.deepEqual(details(() => openPassiveFile('a.p7m', Buffer.from('QUJDR'))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.base64' }]]);
    assert.deepEqual(details(() => openPassiveFile('a.p7m', signedFile(signedFile(xml, { detached: true })))), ['VALIDATION_ERROR', [{ field: 'file', issue: 'p7m.content' }]]);
  });
});

describe('the reading of an opened file', () => {
  it('reads the invoice, and turns the errors of the XML reader into the fields of the answer', () => {
    assert.equal(readPassiveInvoice(openPassiveFile('a.xml', xml)).number, 'FT/2026/001');
    const bad = (text: string): unknown => details(() => readPassiveInvoice(openPassiveFile('a.xml', Buffer.from(text))));
    assert.deepEqual(bad('<a><b></a>'), ['VALIDATION_ERROR', [{ field: 'file', issue: 'xml.syntax' }]]);
    assert.deepEqual(bad('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'), ['VALIDATION_ERROR', [{ field: 'file', issue: 'xml.doctype' }]]);
    assert.deepEqual(bad('<?xml version="1.0" encoding="UTF-16"?><a/>'), ['VALIDATION_ERROR', [{ field: 'file', issue: 'xml.encoding' }]]);
    assert.deepEqual(bad('<a/>'), ['VALIDATION_ERROR', [{ field: 'file.root', issue: 'notInvoice' }]]);
  });

  it('reads an invoice in ISO-8859-1 as well', () => {
    const latin = Buffer.from(invoiceXml({ lines: [{ description: 'Caffè perché', total: '1.00' }], declaration: '<?xml version="1.0" encoding="ISO-8859-1"?>' }), 'latin1');
    assert.equal(readPassiveInvoice(openPassiveFile('a.xml', latin)).lines[0]!.description, 'Caffè perché');
  });
});
