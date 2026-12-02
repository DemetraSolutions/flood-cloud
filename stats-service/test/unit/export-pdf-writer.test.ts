import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { writePdf } from '../../src/export/pdf/writer.ts';

/** Reads a PDF this writer made: the objects by number from the cross reference table, checking every offset. */
function parse(file: Buffer): { objects: Map<number, string>; trailer: string; streams: string[] } {
  const text = file.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.7\n%'));
  assert.ok(text.endsWith('%%EOF\n'));
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
  assert.equal(text.slice(startxref, startxref + 5), 'xref\n');
  const header = /^xref\n0 (\d+)\n/.exec(text.slice(startxref));
  const size = Number(header?.[1]);
  const entries = text.slice(startxref + (header?.[0].length ?? 0)).split('\n');
  assert.equal(entries[0], '0000000000 65535 f ');
  const objects = new Map<number, string>();
  const offsets = new Map<number, number>();
  for (let number = 1; number < size; number += 1) {
    const entry = entries[number] as string;
    assert.match(entry, /^\d{10} 00000 n $/);
    assert.equal(entry.length, 19);
    const offset = Number(entry.slice(0, 10));
    const marker = `${number} 0 obj\n`;
    assert.equal(text.slice(offset, offset + marker.length), marker, `object ${number}`);
    offsets.set(number, offset + marker.length);
    objects.set(number, text.slice(offset + marker.length, text.indexOf('\nendobj\n', offset)));
  }
  const streams: string[] = [];
  for (const [number, object] of objects) {
    const found = /^<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(object);
    if (found !== null) {
      const length = Number(found[1]);
      const start = (offsets.get(number) as number) + found[0].length;
      assert.equal(file.subarray(start + length, start + length + 10).toString('latin1'), '\nendstream');
      streams.push(inflateSync(file.subarray(start, start + length)).toString('latin1'));
    }
  }
  return { objects, trailer: text.slice(text.indexOf('trailer\n'), text.indexOf('startxref')), streams };
}

const base = { title: 'Vendite €', creationDate: new Date('2026-11-30T10:15:30Z'), width: 595.28, height: 841.89 };

describe('writePdf', () => {
  it('writes a well-formed file with exact offsets, fonts, info and one stream per page', () => {
    const file = writePdf({ ...base, pages: [{ content: '0 0 m 10 10 l S' }, { content: 'BT (é) Tj ET' }], alphaStates: [] });
    const { objects, trailer, streams } = parse(file);
    assert.equal(objects.size, 10);
    assert.equal(objects.get(1), '<< /Type /Catalog /Pages 2 0 R >>');
    assert.equal(objects.get(2), '<< /Type /Pages /Kids [7 0 R 9 0 R] /Count 2 >>');
    assert.equal(objects.get(3), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    assert.equal(objects.get(4), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    assert.equal(objects.get(5), '<< /Font << /F1 3 0 R /F2 4 0 R >> >>');
    assert.equal(
      objects.get(6),
      '<< /Title <FEFF00560065006E0064006900740065002020AC> /Producer (Flood Cloud) /CreationDate (D:20261130101530Z) >>',
    );
    assert.equal(objects.get(7), '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources 5 0 R /Contents 8 0 R >>');
    assert.equal(objects.get(9), '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources 5 0 R /Contents 10 0 R >>');
    assert.equal(trailer, 'trailer\n<< /Size 11 /Root 1 0 R /Info 6 0 R >>\n');
    assert.deepEqual(streams, ['0 0 m 10 10 l S', 'BT (é) Tj ET']);
  });

  it('declares the opacity states in the resources', () => {
    const file = writePdf({
      ...base,
      pages: [{ content: '' }],
      alphaStates: [
        { name: 'GS1', fill: 0.5, stroke: 1 },
        { name: 'GS2', fill: 1, stroke: 0.25 },
      ],
    });
    assert.equal(
      parse(file).objects.get(5),
      '<< /Font << /F1 3 0 R /F2 4 0 R >> /ExtGState << /GS1 << /Type /ExtGState /ca 0.5 /CA 1 >> /GS2 << /Type /ExtGState /ca 1 /CA 0.25 >> >> >>',
    );
  });

  it('writes a document with no page', () => {
    const { objects } = parse(writePdf({ ...base, pages: [], alphaStates: [] }));
    assert.equal(objects.get(2), '<< /Type /Pages /Kids [] /Count 0 >>');
  });
});
