import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FrontMatter } from '../front-matter.ts';
import { buildSearchCorpus, capText, flattenInlines, MAX_SEARCH_TEXT } from '../search.ts';
import type { ParsedChapter } from '../validate.ts';
import { ok } from './helpers.ts';

function chapterOf(markdown: string, meta: Partial<FrontMatter> = {}): ParsedChapter {
  const body = ok(markdown, ['pic.png']);
  return {
    file: 'c.md',
    meta: { id: 'c', title: 'Capitolo', order: 1, entries: [], ...meta },
    ...body,
  };
}

test('flattenInlines unwraps every inline type', () => {
  assert.equal(
    flattenInlines([
      { type: 'text', text: 'a ' },
      { type: 'strong', children: [{ type: 'text', text: 'b' }] },
      { type: 'break' },
      { type: 'em', children: [{ type: 'text', text: 'c' }] },
      { type: 'code', text: ' d ' },
      {
        type: 'link',
        target: { kind: 'entry', entry: 'x' },
        children: [{ type: 'text', text: 'e' }],
      },
    ]),
    'a b c d e',
  );
});

test('capText normalizes whitespace and keeps short texts whole', () => {
  assert.equal(capText(['  uno\n due ', '', 'tre\t']), 'uno due tre');
  assert.equal(capText([]), '');
  assert.equal(capText(['a'.repeat(MAX_SEARCH_TEXT)]).length, MAX_SEARCH_TEXT);
});

test('capText cuts at the limit, never in the middle of a surrogate pair', () => {
  // 1998 letters, a space, then the character under test at position 1999 (a pair spans 1999-2000).
  const filler = 'a'.repeat(MAX_SEARCH_TEXT - 2);
  assert.equal(capText(['a'.repeat(MAX_SEARCH_TEXT + 500)]).length, MAX_SEARCH_TEXT);
  // A pair cut in half loses its first half too.
  assert.ok(capText([filler, '\u{1F600}x']) === filler);
  // Another character above the surrogates is kept whole.
  assert.ok(capText([filler, '\uFF21x']) === `${filler} \uFF21`);
  // The cut never leaves trailing whitespace.
  assert.ok(capText([`${filler}a`, 'bbbb']) === `${filler}a`);
});

test('a record per section plus the introduction, with the entries of the section and its chapter', () => {
  const chapter = chapterOf(
    [
      'Introduzione con **grassetto**.',
      '',
      '## Prima',
      '<!-- entries: users, trash -->',
      '',
      'Testo della prima.',
      '',
      '### Dentro',
      '',
      'Testo di dentro.',
      '',
      '## Seconda',
      '',
      'Testo della seconda.',
    ].join('\n'),
    { entries: ['trash', 'places'] },
  );
  assert.deepEqual(buildSearchCorpus([chapter]), {
    records: [
      {
        chapter: 'c',
        chapterTitle: 'Capitolo',
        title: 'Capitolo',
        entries: ['trash', 'places'],
        text: 'Introduzione con grassetto.',
      },
      {
        chapter: 'c',
        chapterTitle: 'Capitolo',
        section: 'prima',
        title: 'Prima',
        entries: ['users', 'trash', 'places'],
        text: 'Testo della prima.',
      },
      {
        chapter: 'c',
        chapterTitle: 'Capitolo',
        section: 'dentro',
        title: 'Dentro',
        entries: ['trash', 'places'],
        text: 'Testo di dentro.',
      },
      {
        chapter: 'c',
        chapterTitle: 'Capitolo',
        section: 'seconda',
        title: 'Seconda',
        entries: ['trash', 'places'],
        text: 'Testo della seconda.',
      },
    ],
  });
});

test('the text covers lists, tables, callouts and images but not code blocks', () => {
  const chapter = chapterOf(
    [
      '## Tutto',
      '',
      '- uno',
      '- due',
      '  - annidato',
      '',
      '| Campo | Valore |',
      '| ----- | ------ |',
      '| a | `b` |',
      '',
      '> [!NOTE]',
      '> dentro la nota',
      '',
      '![Schermata](images/pic.png "Con didascalia")',
      '',
      '![Solo testo alternativo](images/pic.png)',
      '',
      '```',
      'codice nascosto',
      '```',
    ].join('\n'),
  );
  const [intro, all] = buildSearchCorpus([chapter]).records;
  assert.equal(intro?.text, '');
  assert.equal(
    all?.text,
    'uno due annidato Campo Valore a b dentro la nota Schermata Con didascalia Solo testo alternativo',
  );
});

test('a chapter without headings has one record, and chapters keep the order they are given', () => {
  const first = chapterOf('Solo testo.', { id: 'first', title: 'Primo' });
  const second = chapterOf('', { id: 'second', title: 'Secondo' });
  assert.deepEqual(
    buildSearchCorpus([first, second]).records.map((r) => [r.chapter, r.text]),
    [
      ['first', 'Solo testo.'],
      ['second', ''],
    ],
  );
});
