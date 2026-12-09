import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Diagnostics } from '../diagnostics.ts';
import { parseFrontMatter, parseList } from '../front-matter.ts';

function run(text: string): { result: ReturnType<typeof parseFrontMatter>; errors: string[] } {
  const diag = new Diagnostics();
  const result = parseFrontMatter('c.md', text.split('\n'), diag);
  return { result, errors: diag.format() };
}

const valid = [
  '---',
  'id: first-chapter',
  'title: Come "usare"',
  'order: 10',
  'entries: [a, b-c]',
  '---',
  'body',
];

test('parses a valid block', () => {
  const { result, errors } = run(valid.join('\n'));
  assert.deepEqual(errors, []);
  assert.deepEqual(result, {
    meta: { id: 'first-chapter', title: 'Come "usare"', order: 10, entries: ['a', 'b-c'] },
    bodyStart: 6,
  });
});

test('parent, quoted title, empty list and blank lines', () => {
  const { result, errors } = run(
    '---\nid: x\n\ntitle: "Quoted: yes"\norder: 0\nparent: first-chapter\nentries: [ ]\n---',
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(result.meta, {
    id: 'x',
    title: 'Quoted: yes',
    order: 0,
    parent: 'first-chapter',
    entries: [],
  });
});

test('single-quoted titles', () => {
  assert.equal(
    run("---\nid: x\ntitle: 'It: ok'\norder: 1\nentries: []\n---").result.meta?.title,
    'It: ok',
  );
});

test('structure errors', () => {
  assert.deepEqual(run('no front matter').errors, [
    'c.md:1: the file must start with a front matter block delimited by --- lines',
  ]);
  assert.deepEqual(run('---\nid: x').errors, [
    'c.md:1: the front matter block is not closed by a --- line',
  ]);
  assert.equal(run('---\nid: x').result.bodyStart, undefined);
});

test('line, key and value errors are all reported', () => {
  const { result, errors } = run(
    [
      '---',
      'id: Bad_Id',
      'id: dup',
      'title: "open',
      'order: -1',
      'parent: Bad Parent',
      'entries: a, b',
      'color: red',
      'not a pair',
      '# comment',
      '---',
    ].join('\n'),
  );
  assert.equal(result.meta, undefined);
  assert.equal(result.bodyStart, 11);
  assert.deepEqual(
    errors,
    [
      'c.md:3: duplicate front matter key "id"',
      'c.md:2: id must be kebab-case (a-z, 0-9, hyphens)'.replace('c.md:2', 'c.md:2'),
      'c.md:4: unterminated quoted title',
      'c.md:5: order must be a non-negative integer',
      'c.md:6: parent must be a chapter id in kebab-case',
      'c.md:7: entries must be a list such as [a, b] or []',
      'c.md:8: unknown front matter key "color"',
      'c.md:9: invalid front matter line, expected "key: value"',
      'c.md:10: invalid front matter line, expected "key: value"',
    ].sort((a, b) => Number(a.split(':')[1]) - Number(b.split(':')[1])),
  );
});

test('missing and empty required keys', () => {
  const { errors } = run('---\ntitle:\n---');
  assert.deepEqual(
    errors,
    [
      'c.md:1: missing or empty front matter key "id"',
      'c.md:2: missing or empty front matter key "title"',
      'c.md:1: missing or empty front matter key "order"',
      'c.md:1: missing front matter key "entries" (use [] for chapters visible to everyone)',
    ].sort((a, b) => Number(a.split(':')[1]) - Number(b.split(':')[1])),
  );
});

test('parseList', () => {
  const fails: string[] = [];
  const fail = (line: number, message: string): void => void fails.push(`${line}:${message}`);
  assert.deepEqual(parseList('[a,b , c]', 3, fail), ['a', 'b', 'c']);
  assert.deepEqual(parseList('[]', 3, fail), []);
  assert.deepEqual(parseList('[company-tab-eInvoicing, stats-dashboard-thisWeek]', 3, fail), [
    'company-tab-eInvoicing',
    'stats-dashboard-thisWeek',
  ]);
  assert.equal(parseList('a', 3, fail), undefined);
  assert.equal(parseList('[a,,b]', 4, fail), undefined);
  assert.equal(parseList('[A]', 5, fail), undefined);
  assert.deepEqual(fails, [
    '3:entries must be a list such as [a, b] or []',
    '4:invalid entry id "": entry ids are kebab-case words (camelCase allowed)',
    '5:invalid entry id "A": entry ids are kebab-case words (camelCase allowed)',
  ]);
});
