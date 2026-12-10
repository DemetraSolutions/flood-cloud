import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { COMPRESSIBLE_EXTENSIONS, MIN_COMPRESSIBLE_BYTES, precompress } from '../precompress.ts';

describe('precompression of the build', () => {
  let root: string;
  const text = 'const answer = 42;\n'.repeat(400);

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'bo-precompress-'));
    await mkdir(join(root, 'i18n'));
    await writeFile(join(root, 'chunk-D-mVm7Oe.js'), text);
    await writeFile(join(root, 'i18n', 'it.JSON'), JSON.stringify({ words: text }));
    await writeFile(join(root, 'small.js'), 'x'.repeat(MIN_COMPRESSIBLE_BYTES - 1));
    await writeFile(join(root, 'photo.png'), text);
    // Text by extension, but its bytes do not shrink: no variant is written.
    await writeFile(join(root, 'noise.txt'), randomBytes(4096));
    await symlink(join(root, 'chunk-D-mVm7Oe.js'), join(root, 'link.js'));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('writes both variants next to the text assets, smaller than the file and equal to it once expanded', async () => {
    const report = await precompress(root);
    assert.equal(report.files, 3);
    assert.equal(report.variants, 4);
    const js = await readFile(join(root, 'chunk-D-mVm7Oe.js'));
    const br = await readFile(join(root, 'chunk-D-mVm7Oe.js.br'));
    const gz = await readFile(join(root, 'chunk-D-mVm7Oe.js.gz'));
    assert.ok(br.length < js.length && gz.length < js.length);
    assert.deepEqual(brotliDecompressSync(br), js);
    assert.deepEqual(gunzipSync(gz), js);
    const json = await readFile(join(root, 'i18n', 'it.JSON'));
    assert.deepEqual(brotliDecompressSync(await readFile(join(root, 'i18n', 'it.JSON.br'))), json);
    assert.equal(report.originalBytes, js.length + json.length + 4096);
    assert.equal(report.brotliBytes, br.length + (await readFile(join(root, 'i18n', 'it.JSON.br'))).length);
  });

  test('leaves alone small files, other formats, symbolic links, files that do not shrink and its own variants', async () => {
    const again = await precompress(root);
    assert.equal(again.files, 3, 'the variants of the first run are not compressed again');
    assert.deepEqual((await readdir(root)).sort(), ['chunk-D-mVm7Oe.js', 'chunk-D-mVm7Oe.js.br', 'chunk-D-mVm7Oe.js.gz', 'i18n', 'link.js', 'noise.txt', 'photo.png', 'small.js']);
    assert.ok(COMPRESSIBLE_EXTENSIONS.has('.css') && !COMPRESSIBLE_EXTENSIONS.has('.br') && !COMPRESSIBLE_EXTENSIONS.has('.woff2'));
  });

  test('fails when the directory is not there', async () => {
    await assert.rejects(precompress(join(root, 'ghost')), { code: 'ENOENT' });
  });
});
