import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { createZip, ZIP_MAX_ENTRIES } from '../../src/modules/documents/documents.zip.ts';
import { readZip } from '../helpers/documents.ts';

const moment = new Date('2026-12-02T10:11:12.000Z');

describe('createZip', () => {
  it('writes an archive any reader opens: names, contents, checksums, deflate for text and store for what does not shrink', () => {
    const text = Buffer.from('<xml>'.repeat(200), 'utf8');
    const tiny = Buffer.from('a', 'utf8');
    const zip = createZip([{ name: 'IT01234567890_00001.xml', data: text }, { name: 'è.txt', data: tiny }, { name: 'empty.txt', data: Buffer.alloc(0) }], moment);
    const entries = readZip(zip);
    assert.deepEqual(entries.map((entry) => [entry.name, entry.method, entry.data.length]), [['IT01234567890_00001.xml', 8, 1000], ['è.txt', 0, 1], ['empty.txt', 0, 0]]);
    assert.deepEqual(entries[0]!.data, text);
    assert.equal(entries[0]!.checksum, crc32(text));
    assert.equal(createZip([], moment).length, 22);
    assert.deepEqual(readZip(createZip([], moment)), []);
  });

  it('is accepted by the unzip of the system, when it has one', (context) => {
    const directory = mkdtempSync(join(tmpdir(), 'zip-'));
    try {
      const file = join(directory, 'a.zip');
      writeFileSync(file, createZip([{ name: 'a.xml', data: Buffer.from('<a>'.repeat(300)) }, { name: 'è b.txt', data: Buffer.from('x') }], moment));
      const run = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
      if (run.error !== undefined) {
        context.skip('unzip is not installed');
        return;
      }
      assert.equal(run.status, 0, run.stdout);
      assert.match(run.stdout, /No errors detected/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('never goes before 1980 in the date of the entries', () => {
    const zip = createZip([{ name: 'a.txt', data: Buffer.from('x') }], new Date('1970-01-01T00:00:00.000Z'));
    assert.equal(zip.readUInt16LE(12) >> 9, 0);
    const later = createZip([{ name: 'a.txt', data: Buffer.from('x') }], moment);
    assert.equal((later.readUInt16LE(12) >> 9) + 1980, 2026);
  });

  it('refuses names that could write outside the folder or that make no sense, and more entries than the limit', () => {
    const data = Buffer.from('x');
    for (const name of ['', 'a/b.xml', 'a\\b.xml', '..', '../x.xml', '.', 'a\u0000b', 'a\nb', 'x'.repeat(256), 'é'.repeat(128)]) {
      assert.throws(() => createZip([{ name, data }], moment), RangeError, JSON.stringify(name));
    }
    assert.throws(() => createZip([{ name: 'a.xml', data }, { name: 'a.xml', data }], moment), RangeError);
    assert.throws(() => createZip(Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, index) => ({ name: `${String(index)}.xml`, data })), moment), RangeError);
    assert.equal(readZip(createZip(Array.from({ length: ZIP_MAX_ENTRIES }, (_, index) => ({ name: `${String(index)}.xml`, data })), moment)).length, ZIP_MAX_ENTRIES);
  });
});
