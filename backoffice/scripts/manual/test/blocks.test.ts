import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ManualBlock, ManualInline } from '../../../src/app/features/manual/manual.types.ts';
import { MAX_NESTING, slugify } from '../blocks.ts';
import { ok, parse } from './helpers.ts';

const t = (text: string): ManualInline => ({ type: 'text', text });
const p = (text: string): ManualBlock => ({ type: 'paragraph', inlines: [t(text)] });

function firstError(markdown: string, images: string[] = []): string {
  const { errors } = parse(markdown, images);
  assert.ok(errors.length > 0, `expected an error for: ${markdown}`);
  return errors[0] as string;
}

test('slugify', () => {
  assert.equal(slugify('Come si cancella un Prodotto?'), 'come-si-cancella-un-prodotto');
  assert.equal(slugify('Però, già più'), 'pero-gia-piu');
  assert.equal(slugify('  -- A/B --  '), 'a-b');
  assert.equal(slugify('???'), 'section');
});

test('paragraphs, blank lines and soft/hard breaks', () => {
  const { blocks } = ok('First line\nsecond line\n\n\n  \nThird  \nline\\\nend');
  assert.deepEqual(blocks, [
    p('First line second line'),
    {
      type: 'paragraph',
      inlines: [t('Third'), { type: 'break' }, t('line'), { type: 'break' }, t('end')],
    },
  ]);
  assert.deepEqual(ok('').blocks, []);
});

test('headings, ids, deduplication and the sections index', () => {
  const { blocks, sections } = ok(
    ['## Uno', '### Sotto', '#### Fondo', '## Uno', '## Uno', '## Uno 2', '## Più **forte**'].join(
      '\n',
    ),
  );
  assert.deepEqual(
    sections.map((s) => [s.id, s.level, s.title]),
    [
      ['uno', 2, 'Uno'],
      ['sotto', 3, 'Sotto'],
      ['fondo', 4, 'Fondo'],
      ['uno-2', 2, 'Uno'],
      ['uno-3', 2, 'Uno'],
      ['uno-2-2', 2, 'Uno 2'],
      ['piu-forte', 2, 'Più forte'],
    ],
  );
  assert.deepEqual(blocks[0], {
    type: 'heading',
    level: 2,
    id: 'uno',
    inlines: [t('Uno')],
    entries: [],
  });
});

test('heading entries comment', () => {
  const { blocks, sections } = ok(
    '## A\n<!-- entries: products, create-product -->\ntext\n## B\n<!--entries:x-->',
  );
  assert.deepEqual(sections[0]?.entries, ['products', 'create-product']);
  assert.deepEqual(sections[1]?.entries, ['x']);
  assert.equal(blocks.length, 3);
  assert.match(firstError('## A\n<!-- entries: -->'), /1?2?.*entries comment must list/);
  assert.match(firstError('## A\n<!-- entries: Bad Id -->'), /search entry ids/);
});

test('heading errors', () => {
  assert.match(firstError('# Title'), /t\.md:1: .*reserved for the title/);
  assert.match(firstError('##### Deep'), /## to ####/);
  assert.match(firstError('##'), /no text/);
  assert.match(firstError('## A\n#### Jump'), /t\.md:2: heading level jumps from h2 to h4/);
  assert.match(firstError('### First'), /jumps from h1 to h3/);
  assert.match(firstError('- ## inside list'), /top level/);
  assert.match(firstError('> [!NOTE]\n> text\n> ## inside'), /top level/);
  // errors do not break the following valid headings
  const { sections, errors } = parse('# bad\n## good');
  assert.equal(errors.length, 1);
  assert.equal(sections.length, 1);
  // going back up in level is fine
  assert.deepEqual(parse('## a\n### b\n## c').errors, []);
  assert.deepEqual(parse('#hashtag is text').errors, []);
});

test('misplaced entries comment and HTML comments', () => {
  assert.match(firstError('text\n\n<!-- entries: a -->'), /right after a heading/);
  assert.match(firstError('<!-- a comment -->'), /HTML comments are not allowed/);
  assert.match(firstError('<div>x</div>'), /raw HTML/);
  assert.match(firstError('text\n<!-- x -->'), /HTML comments are not allowed/);
});

test('fenced code', () => {
  const { blocks } = ok('```bash\nline 1\n\n  <b>&raw\n```\nafter');
  assert.deepEqual(blocks, [{ type: 'code', text: 'line 1\n\n  <b>&raw' }, p('after')]);
  assert.deepEqual(ok('```\n```').blocks, [{ type: 'code', text: '' }]);
  assert.match(firstError('para\n```\nnever closed'), /t\.md:2: unclosed code fence/);
  assert.deepEqual(ok('```inline``` code').blocks[0]?.type, 'paragraph');
});

test('lists, nesting and loose items', () => {
  const { blocks } = ok(
    [
      '- a',
      '- b',
      '  continues',
      '  - nested 1',
      '    - deep',
      '  - nested 2',
      '',
      '- c',
      '',
      '    more',
      '1. one',
      '2. two',
    ].join('\n'),
  );
  assert.deepEqual(blocks, [
    {
      type: 'list',
      ordered: false,
      items: [
        [p('a')],
        [
          p('b continues'),
          {
            type: 'list',
            ordered: false,
            items: [
              [p('nested 1'), { type: 'list', ordered: false, items: [[p('deep')]] }],
              [p('nested 2')],
            ],
          },
        ],
        [p('c'), p('more')],
      ],
    },
    { type: 'list', ordered: true, items: [[p('one')], [p('two')]] },
  ]);
});

test('lists: markers, ordered nesting and end of list', () => {
  const { blocks } = ok('* star\n\n1. first\n   - bullet\n2. second\n\ntext');
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['list', 'list', 'paragraph'],
  );
  assert.deepEqual(
    ok('- a\n## H').blocks.map((b) => b.type),
    ['list', 'heading'],
  );
  assert.deepEqual(
    ok('- a\n> [!TIP]\n> x').blocks.map((b) => b.type),
    ['list', 'callout'],
  );
  assert.deepEqual(ok('-no space').blocks, [p('-no space')]);
  assert.deepEqual(
    ok('- a\n\n\nparagraph').blocks.map((b) => b.type),
    ['list', 'paragraph'],
  );
});

test('list with a paragraph then a list without a blank line, and an empty item', () => {
  const { blocks } = ok('text\n- item\n-  \n');
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['paragraph', 'list'],
  );
});

test('list errors', () => {
  assert.match(firstError('- a\nlazy'), /t\.md:2: continuation lines .* indented/);
  assert.match(firstError('- a\n\tindented with a tab'), /indented/);
  assert.match(firstError('  - indented list'), /unexpected indentation/);
  const deep = Array.from({ length: MAX_NESTING + 2 }, (_, k) => `${' '.repeat(2 * k)}- x`).join(
    '\n',
  );
  assert.match(firstError(deep), /nested too deeply/);
  const okDeep = Array.from({ length: MAX_NESTING }, (_, k) => `${' '.repeat(2 * k)}- x`).join(
    '\n',
  );
  assert.deepEqual(parse(okDeep).errors, []);
});

test('callouts', () => {
  const { blocks } = ok(
    '> [!NOTE]\n> First\n>\n> - item\n\n> [!warning]'.replace(
      '[!warning]',
      '[!WARNING]\n> Careful',
    ) + '\n\n> [!TIP]\n> > [!NOTE]\n> > inner',
  );
  assert.deepEqual(blocks[0], {
    type: 'callout',
    kind: 'note',
    blocks: [p('First'), { type: 'list', ordered: false, items: [[p('item')]] }],
  });
  assert.deepEqual(blocks[1], { type: 'callout', kind: 'warning', blocks: [p('Careful')] });
  assert.deepEqual(blocks[2], {
    type: 'callout',
    kind: 'tip',
    blocks: [{ type: 'callout', kind: 'note', blocks: [p('inner')] }],
  });
  assert.match(firstError('> plain quote'), /must be a callout/);
  assert.match(firstError('> [!DANGER]\n> x'), /must be a callout/);
  assert.match(firstError('> [!NOTE]'), /t\.md:1: the callout is empty/);
  const deep = Array.from({ length: MAX_NESTING + 2 }, (_, k) => `${'> '.repeat(k + 1)}[!NOTE]`)
    .concat(`${'> '.repeat(MAX_NESTING + 2)}x`)
    .join('\n');
  assert.ok(parse(deep).errors.some((e) => /nested too deeply/.test(e)));
});

test('tables with alignment, escaped pipes and inline content', () => {
  const { blocks } = ok(
    [
      '| Name | Qty | Price | Note |',
      '|:--|:-:|--:|---|',
      '| **a** | 1 | `2` | x \\| y |',
      'b | 2 | 3 | |',
      '',
    ].join('\n'),
  );
  assert.deepEqual(blocks, [
    {
      type: 'table',
      align: ['left', 'center', 'right', null],
      header: [[t('Name')], [t('Qty')], [t('Price')], [t('Note')]],
      rows: [
        [
          [{ type: 'strong', children: [t('a')] }],
          [t('1')],
          [{ type: 'code', text: '2' }],
          [t('x | y')],
        ],
        [[t('b')], [t('2')], [t('3')], []],
      ],
    },
  ]);
  assert.deepEqual(
    ok('a|b\n-|-\n1|2\nafter a table').blocks.map((b) => b.type),
    ['table', 'paragraph'],
  );
  assert.deepEqual(
    ok('text\na | b\n--|--\n1 | 2').blocks.map((b) => b.type),
    ['paragraph', 'table'],
  );
  assert.deepEqual(
    ok('| a |\n|---|\n| x \\\\| |').blocks.map((b) => b.type),
    ['table'],
  );
});

test('table errors', () => {
  assert.match(firstError('a | b\n--|--|--\n1|2'), /different column counts/);
  assert.match(
    firstError('a | b\n--|--\n1|2|3'),
    /t\.md:3: the row has 3 cells but the table has 2/,
  );
  assert.deepEqual(ok('a | b is plain text').blocks.length, 1);
  assert.match(firstError('a | b\n---'), /setext/);
});

test('images', () => {
  const { blocks } = ok(
    '![Schermata](images/shot.PNG "La schermata")\n![Foto](images/a.jpeg)\n![Web](images/b.webp "")',
    ['shot.PNG', 'a.jpeg', 'b.webp'],
  );
  assert.deepEqual(blocks, [
    { type: 'image', src: 'images/shot.PNG', alt: 'Schermata', caption: 'La schermata' },
    { type: 'image', src: 'images/a.jpeg', alt: 'Foto' },
    { type: 'image', src: 'images/b.webp', alt: 'Web' },
  ]);
  assert.match(firstError('![ ](images/a.png)', ['a.png']), /alt text/);
  assert.match(firstError('![x](images/missing.png)'), /image not found: images\/missing.png/);
  assert.match(firstError('![x](images/a.svg)', ['a.svg']), /no SVG/);
  assert.match(firstError('![x](images/noext)', ['noext']), /image type not allowed/);
  assert.match(firstError('![x](https://x.y/a.png)'), /images\/<file>/);
  assert.match(firstError('![x](a.png)'), /images\/<file>/);
  assert.match(firstError('![x](images/../a.png)'), /images\/<file>/);
  assert.match(firstError('![x](images/a.png) trailing'), /invalid image/);
  assert.match(firstError('![x]'), /invalid image/);
});

test('forbidden constructs', () => {
  assert.match(firstError('Title\n====='), /t\.md:2: setext/);
  assert.match(firstError('Title\n-----'), /setext/);
  assert.match(firstError('---'), /horizontal rules/);
  assert.match(firstError('* * *'), /horizontal rules/);
  assert.match(firstError('___'), /horizontal rules/);
  assert.match(firstError('[^1]: note'), /footnotes/);
  assert.match(firstError('text [^1]'), /footnotes/);
  assert.match(firstError('[ref]: https://example.com'), /reference link definitions/);
  assert.match(firstError('see [text][ref]'), /reference links/);
  assert.match(firstError('[a](https://example.com)'), /unsupported link/);
  assert.match(firstError('    indented code'), /unexpected indentation/);
  assert.match(firstError('a\n\n   b'), /t\.md:3: unexpected indentation/);
  assert.match(firstError('text <b>bold</b>'), /raw HTML/);
});

test('inline errors report the line inside a paragraph', () => {
  const { errors } = parse('line one\nline <b> two\nthree');
  assert.equal(errors.length, 1);
  assert.match(errors[0] as string, /^t\.md:2: raw HTML/);
});

test('links are collected with their line', () => {
  const { links } = ok(
    'text\n\n- [a](manual:x#y)\n\n| [b](entry:z) |\n|---|\n| [c](manual:w) |\n\n## [d](manual:v)',
  );
  assert.deepEqual(
    links.map((l) => [l.line, l.target]),
    [
      [3, { kind: 'chapter', chapter: 'x', section: 'y' }],
      [5, { kind: 'entry', entry: 'z' }],
      [7, { kind: 'chapter', chapter: 'w' }],
      [9, { kind: 'chapter', chapter: 'v' }],
    ],
  );
});

test('interrupting constructs end a paragraph', () => {
  const { blocks } = ok(
    'text\n```\ncode\n```\ntext\n## H\ntext\n> [!NOTE]\n> n\ntext\n![a](images/a.png)\ntext\n- l',
    ['a.png'],
  );
  assert.deepEqual(
    blocks.map((b) => b.type),
    [
      'paragraph',
      'code',
      'paragraph',
      'heading',
      'paragraph',
      'callout',
      'paragraph',
      'image',
      'paragraph',
      'list',
    ],
  );
});
