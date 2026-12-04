import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { buildManual, MAX_CHAPTERS, MAX_FILE_BYTES, run, type ProcessLike } from '../build.ts';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const entry = fileURLToPath(new URL('../build-manual.ts', import.meta.url));

const chapter = (id: string, extra = '', body = ''): string =>
  `---\nid: ${id}\ntitle: ${id}\norder: 1\nentries: []\n${extra}---\n${body}\n`;

interface Sandbox {
  manualDir: string;
  outDir: string;
  build: () => ReturnType<typeof buildManual>;
}

/** Creates a temporary manual folder with the given files (relative path to content). */
async function sandbox(files: Record<string, string | Buffer>): Promise<Sandbox> {
  const root = await mkdtemp(join(tmpdir(), 'manual-'));
  const manualDir = join(root, 'manual');
  const outDir = join(root, 'out');
  await mkdir(manualDir);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(manualDir, name, '..'), { recursive: true });
    await writeFile(join(manualDir, name), content);
  }
  return { manualDir, outDir, build: () => buildManual({ manualDir, outDir }) };
}

async function failing(files: Record<string, string | Buffer>): Promise<readonly string[]> {
  const box = await sandbox(files);
  const result = await box.build();
  assert.equal(result.chapters, 0);
  await assert.rejects(stat(box.outDir), { code: 'ENOENT' });
  return result.errors;
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(dir, { recursive: true })).sort()) {
    const info = await stat(join(dir, name));
    if (info.isFile()) out[name] = (await readFile(join(dir, name))).toString('base64');
  }
  return out;
}

test('builds the valid fixture: index, chapters and images', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'manual-out-'));
  const result = await buildManual({ manualDir: join(fixtures, 'valid'), outDir });
  assert.deepEqual(result, { errors: [], chapters: 2 });
  assert.deepEqual(await readdir(outDir, { recursive: true }).then((l) => l.sort()), [
    'guide.json',
    'images',
    'images/pixel.png',
    'index.json',
    'rules.json',
    'search.json',
  ]);
  const index = JSON.parse(await readFile(join(outDir, 'index.json'), 'utf8'));
  assert.deepEqual(
    index.chapters.map((c: { id: string; order: number; parent?: string }) => [
      c.id,
      c.order,
      c.parent,
    ]),
    [
      ['rules', 10, 'guide'],
      ['guide', 20, undefined],
    ],
  );
  assert.deepEqual(index.chapters[1].sections, [
    { id: 'prima-parte', title: 'Prima parte', level: 2, entries: ['create-product'] },
    { id: 'dettaglio', title: 'Dettaglio', level: 3, entries: [] },
  ]);
  assert.deepEqual(
    index.chapters[0].sections.map((s: { id: string }) => s.id),
    ['prima-parte', 'prima-parte-2'],
  );
  const guide = JSON.parse(await readFile(join(outDir, 'guide.json'), 'utf8'));
  assert.equal(guide.title, 'Guida: primi passi');
  assert.deepEqual(guide.entries, ['products']);
  assert.deepEqual(
    guide.blocks.map((b: { type: string }) => b.type),
    ['paragraph', 'heading', 'paragraph', 'list', 'callout', 'table', 'image', 'heading', 'code'],
  );
  assert.deepEqual(guide.blocks[6], {
    type: 'image',
    src: 'images/pixel.png',
    alt: 'Schermata',
    caption: 'Una schermata',
  });
  assert.deepEqual(
    await readFile(join(outDir, 'images', 'pixel.png')),
    await readFile(join(fixtures, 'valid', 'images', 'pixel.png')),
  );
  assert.ok((await readFile(join(outDir, 'index.json'), 'utf8')).endsWith('}\n'));
  // The search corpus follows the order of the index (rules before guide) and is compact.
  const corpusText = await readFile(join(outDir, 'search.json'), 'utf8');
  assert.ok(corpusText.endsWith('}\n') && !corpusText.includes('\n  '));
  const corpus = JSON.parse(corpusText);
  assert.deepEqual(
    corpus.records.map((r: { chapter: string; section?: string }) => [r.chapter, r.section]),
    [
      ['rules', undefined],
      ['rules', 'prima-parte'],
      ['rules', 'prima-parte-2'],
      ['guide', undefined],
      ['guide', 'prima-parte'],
      ['guide', 'dettaglio'],
    ],
  );
  assert.deepEqual(corpus.records[4].entries, ['create-product', 'products']);
  assert.ok(!corpus.records[5].text.includes('verbatim'));
});

test('the output is deterministic and replaces stale files', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'manual-out-'));
  const options = { manualDir: join(fixtures, 'valid'), outDir };
  await buildManual(options);
  const first = await snapshot(outDir);
  await writeFile(join(outDir, 'stale.json'), '{}');
  await buildManual(options);
  assert.deepEqual(await snapshot(outDir), first);
});

test('chapters with the same order are sorted by id; CRLF files and a missing images folder are fine', async () => {
  const box = await sandbox({
    'b.md': chapter('b').replace(/\n/g, '\r\n'),
    'a.md': chapter('a', '', 'text\r\nmore'),
  });
  const result = await box.build();
  assert.deepEqual(result, { errors: [], chapters: 2 });
  const index = JSON.parse(await readFile(join(box.outDir, 'index.json'), 'utf8'));
  assert.deepEqual(
    index.chapters.map((c: { id: string }) => c.id),
    ['a', 'b'],
  );
  const a = JSON.parse(await readFile(join(box.outDir, 'a.json'), 'utf8'));
  assert.deepEqual(a.blocks, [
    { type: 'paragraph', inlines: [{ type: 'text', text: 'text more' }] },
  ]);
});

test('an empty manual builds an empty index', async () => {
  const box = await sandbox({});
  assert.deepEqual(await box.build(), { errors: [], chapters: 0 });
  assert.deepEqual(JSON.parse(await readFile(join(box.outDir, 'index.json'), 'utf8')), {
    chapters: [],
  });
});

test('a missing manual folder is an error', async () => {
  const result = await buildManual({
    manualDir: join(tmpdir(), 'no-such-manual-folder'),
    outDir: 'x',
  });
  assert.deepEqual(result.errors, ['.:1: the manual folder does not exist']);
});

test('unexpected I/O errors are propagated', async () => {
  const box = await sandbox({ 'file.txt': 'x' });
  await assert.rejects(
    buildManual({ manualDir: join(box.manualDir, 'file.txt'), outDir: box.outDir }),
    {
      code: 'ENOTDIR',
    },
  );
});

test('unexpected entries in the manual folder', async () => {
  const errors = await failing({
    'README.txt': 'x',
    'sub/inner.md': chapter('inner'),
    'ok.md': chapter('ok'),
    images: 'a file named images',
  });
  assert.deepEqual(errors, [
    'README.txt:1: unexpected entry: the manual folder holds only .md chapters and images/',
    'images:1: unexpected entry: the manual folder holds only .md chapters and images/',
    'sub:1: unexpected entry: the manual folder holds only .md chapters and images/',
  ]);
});

test('too many chapters', async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i <= MAX_CHAPTERS; i++) files[`c${i}.md`] = '';
  assert.deepEqual(await failing(files), [
    `.:1: too many chapters: ${MAX_CHAPTERS + 1} (maximum ${MAX_CHAPTERS})`,
  ]);
  const limit: Record<string, string> = {};
  for (let i = 0; i < MAX_CHAPTERS; i++) limit[`c${i}.md`] = chapter(`c${i}`);
  const box = await sandbox(limit);
  assert.equal((await box.build()).chapters, MAX_CHAPTERS);
});

test('files over 256 KiB are rejected', async () => {
  const big = `${chapter('big')}${'x'.repeat(MAX_FILE_BYTES)}`;
  assert.deepEqual(await failing({ 'big.md': big }), ['big.md:1: the file is larger than 256 KiB']);
  const exact = chapter('exact');
  const filler = 'a'.repeat(MAX_FILE_BYTES - Buffer.byteLength(exact));
  const box = await sandbox({ 'exact.md': exact + filler });
  assert.equal((await box.build()).chapters, 1);
});

test('the file name must match the id', async () => {
  assert.deepEqual(await failing({ 'other.md': chapter('real') }), [
    'other.md:1: the file name must match the chapter id: expected real.md',
  ]);
});

test('duplicate ids, missing and nested parents', async () => {
  assert.deepEqual(
    await failing({
      'a.md': chapter('a'),
      'b.md': chapter('a'),
    }),
    [
      'b.md:1: the file name must match the chapter id: expected a.md',
      'b.md:1: duplicate chapter id "a" (already used by a.md)',
    ],
  );
  assert.deepEqual(
    await failing({
      'a.md': chapter('a', 'parent: nowhere\n'),
    }),
    ['a.md:1: parent chapter "nowhere" does not exist'],
  );
  assert.deepEqual(
    await failing({
      'a.md': chapter('a'),
      'b.md': chapter('b', 'parent: a\n'),
      'c.md': chapter('c', 'parent: b\n'),
      'd.md': chapter('d', 'parent: d\n'),
    }),
    [
      'c.md:1: parent chapter "b" is itself nested: chapters go two levels deep at most',
      'd.md:1: parent chapter "d" is itself nested: chapters go two levels deep at most',
    ],
  );
});

test('links to missing chapters and sections', async () => {
  assert.deepEqual(
    await failing({
      'a.md': chapter(
        'a',
        '',
        '## Real\n\n[x](manual:ghost) [y](manual:a#real) [z](manual:a#fake)\n[w](entry:anything)',
      ),
    }),
    [
      'a.md:9: link to a missing chapter "ghost"',
      'a.md:9: link to a missing section "fake" in chapter "a"',
    ],
  );
});

test('missing and forbidden images', async () => {
  assert.deepEqual(
    await failing({
      'a.md': chapter('a', '', '![x](images/gone.png)\n![y](images/vector.svg)'),
      'images/vector.svg': '<svg/>',
      'images/bad name.png': 'x',
      'images/nested/inner.png': 'x',
      'images/ok.png': 'x',
    }),
    [
      'a.md:7: image not found: images/gone.png',
      'a.md:8: image type not allowed (only png, jpg, jpeg, webp; no SVG)',
      'images/bad name.png:1: not allowed: images are png, jpg, jpeg, webp files with simple names (no SVG, no folders)',
      'images/nested:1: not allowed: images are png, jpg, jpeg, webp files with simple names (no SVG, no folders)',
      'images/vector.svg:1: not allowed: images are png, jpg, jpeg, webp files with simple names (no SVG, no folders)',
    ],
  );
});

test('every error is collected, across files, sorted by file and line', async () => {
  const errors = await failing({
    'a.md': chapter(
      'a',
      '',
      '# Bad title\n\n<div>x</div>\n\n[x](https://example.com)\n\n```\nunclosed',
    ),
    'b.md': '---\nid: b\ncolor: red\n---\nbody',
    'c.md': 'no front matter',
    'd.md': '---\nid: d',
  });
  assert.deepEqual(errors, [
    'a.md:7: a level-1 heading is reserved for the title in the front matter; use ##',
    'a.md:9: raw HTML and autolinks are not allowed',
    'a.md:9: raw HTML and autolinks are not allowed',
    'a.md:11: unsupported link: only manual:<chapter>#<section> and entry:<id> are allowed (no external or relative URLs)',
    'a.md:13: unclosed code fence',
    'b.md:1: missing or empty front matter key "title"',
    'b.md:1: missing or empty front matter key "order"',
    'b.md:1: missing front matter key "entries" (use [] for chapters visible to everyone)',
    'b.md:3: unknown front matter key "color"',
    'c.md:1: the file must start with a front matter block delimited by --- lines',
    'd.md:1: the front matter block is not closed by a --- line',
  ]);
});

function fakeProcess(): { proc: ProcessLike; out: string[]; err: string[]; exits: number[] } {
  const out: string[] = [];
  const err: string[] = [];
  const exits: number[] = [];
  return {
    proc: {
      stdout: { write: (line) => out.push(line) },
      stderr: { write: (line) => err.push(line) },
      exit: (code) => exits.push(code),
    },
    out,
    err,
    exits,
  };
}

test('run prints a summary on success and exits non-zero on errors', async () => {
  const good = await mkdtemp(join(tmpdir(), 'manual-root-'));
  await mkdir(join(good, 'manual'));
  await writeFile(join(good, 'manual', 'a.md'), chapter('a'));
  const ok = fakeProcess();
  await run(ok.proc, good);
  assert.deepEqual(ok.out, ['Manual built: 1 chapter(s)\n']);
  assert.deepEqual(ok.exits, []);
  assert.ok((await stat(join(good, 'public', 'manual', 'index.json'))).isFile());

  const bad = await mkdtemp(join(tmpdir(), 'manual-root-'));
  const failed = fakeProcess();
  await run(failed.proc, bad);
  assert.deepEqual(failed.err, [
    '.:1: the manual folder does not exist\n',
    'Manual build failed: 1 error(s)\n',
  ]);
  assert.deepEqual(failed.exits, [1]);
  await rm(good, { recursive: true });
});

test('the entry point builds the real manual', async () => {
  const child = spawn(process.execPath, [entry], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  const [code] = (await once(child, 'close')) as [number];
  assert.equal(code, 0);
  assert.match(out, /^Manual built: \d+ chapter\(s\)\n$/);
});
