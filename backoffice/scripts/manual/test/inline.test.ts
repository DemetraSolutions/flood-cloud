import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ManualInline,
  ManualLinkTarget,
} from '../../../src/app/features/manual/manual.types.ts';
import { parseInlines, parseLinkTarget, plainText } from '../inline.ts';

function run(text: string): {
  nodes: ManualInline[];
  errors: { offset: number; message: string }[];
  links: { target: ManualLinkTarget; offset: number }[];
} {
  const errors: { offset: number; message: string }[] = [];
  const links: { target: ManualLinkTarget; offset: number }[] = [];
  const nodes = parseInlines(text, {
    error: (offset, message) => errors.push({ offset, message }),
    link: (target, offset) => links.push({ target, offset }),
  });
  return { nodes, errors, links };
}

const t = (text: string): ManualInline => ({ type: 'text', text });

test('plain text and punctuation', () => {
  assert.deepEqual(run('Hello, world & 2 < 3 ! 5 * 6').nodes, [t('Hello, world & 2 < 3 ! 5 * 6')]);
  assert.deepEqual(run('').nodes, []);
  assert.deepEqual(run('end <').nodes, [t('end <')]);
});

test('strong, em and nesting', () => {
  assert.deepEqual(run('a **b** c').nodes, [
    t('a '),
    { type: 'strong', children: [t('b')] },
    t(' c'),
  ]);
  assert.deepEqual(run('*x* and _y_').nodes, [
    { type: 'em', children: [t('x')] },
    t(' and '),
    { type: 'em', children: [t('y')] },
  ]);
  assert.deepEqual(run('**a *b* c**').nodes, [
    {
      type: 'strong',
      children: [t('a '), { type: 'em', children: [t('b')] }, t(' c')],
    },
  ]);
  assert.deepEqual(run('*a **b** c*').nodes, [
    {
      type: 'em',
      children: [t('a '), { type: 'strong', children: [t('b')] }, t(' c')],
    },
  ]);
});

test('unmatched or non-flanking delimiters are literal', () => {
  assert.deepEqual(run('**open').nodes, [t('**open')]);
  assert.deepEqual(run('*open').nodes, [t('*open')]);
  assert.deepEqual(run('** x **').nodes, [t('** x **')]);
  assert.deepEqual(run('****').nodes, [t('****')]);
  assert.deepEqual(run('2 * 3 * 4').nodes, [t('2 * 3 * 4')]);
  assert.deepEqual(run('*a *').nodes, [t('*a *')]);
  assert.deepEqual(run('snake_case_name').nodes, [t('snake_case_name')]);
  assert.deepEqual(run('_open').nodes, [t('_open')]);
  assert.deepEqual(run('a_b_ c').nodes, [t('a_b_ c')]);
  assert.deepEqual(run('trailing *').nodes, [t('trailing *')]);
});

test('underscore emphasis closes only at a word boundary', () => {
  assert.deepEqual(run('_a_b_').nodes, [{ type: 'em', children: [t('a_b')] }]);
  assert.deepEqual(run('(_a_)').nodes, [t('('), { type: 'em', children: [t('a')] }, t(')')]);
});

test('double underscore is an error', () => {
  const { nodes, errors } = run('__x__');
  assert.equal(errors.length, 2);
  assert.match(errors[0]?.message ?? '', /\*\*text\*\*/);
  assert.deepEqual(nodes, [t('__x__')]);
});

test('code spans', () => {
  assert.deepEqual(run('use `a b` now').nodes, [
    t('use '),
    { type: 'code', text: 'a b' },
    t(' now'),
  ]);
  assert.deepEqual(run('`` a`b ``').nodes, [{ type: 'code', text: 'a`b' }]);
  assert.deepEqual(run('` `').nodes, [{ type: 'code', text: ' ' }]);
  assert.deepEqual(run('`a\nb`').nodes, [{ type: 'code', text: 'a b' }]);
  assert.deepEqual(run('`**not strong**`').nodes, [{ type: 'code', text: '**not strong**' }]);
  assert.deepEqual(run('``x`').nodes, [t('``x`')]);
  assert.deepEqual(run('`a``b` `c`').nodes, [
    { type: 'code', text: 'a``b' },
    t(' '),
    { type: 'code', text: 'c' },
  ]);
});

test('emphasis delimiters inside code spans are ignored', () => {
  assert.deepEqual(run('*a `*` b*').nodes, [
    { type: 'em', children: [t('a '), { type: 'code', text: '*' }, t(' b')] },
  ]);
  assert.deepEqual(run('*a `x').nodes, [t('*a `x')]);
});

test('escapes and hard breaks', () => {
  assert.deepEqual(run('\\*lit\\* \\[x\\] \\\\').nodes, [t('*lit* [x] \\')]);
  assert.deepEqual(run('a\\qb').nodes, [t('a\\qb')]);
  assert.deepEqual(run('end\\').nodes, [t('end\\')]);
  assert.deepEqual(run('*a\\*b*').nodes, [{ type: 'em', children: [t('a*b')] }]);
  assert.deepEqual(run('a  \nb').nodes, [t('a'), { type: 'break' }, t('b')]);
  assert.deepEqual(run('a\\\nb').nodes, [t('a'), { type: 'break' }, t('b')]);
  assert.deepEqual(run('a \nb').nodes, [t('a b')]);
  assert.deepEqual(run('a\nb').nodes, [t('a b')]);
});

test('links to chapters, sections and entries', () => {
  const { nodes, errors, links } = run(
    'See [the **manual**](manual:intro#start), [it](manual:intro) and [go](entry:products).',
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(nodes, [
    t('See '),
    {
      type: 'link',
      target: { kind: 'chapter', chapter: 'intro', section: 'start' },
      children: [t('the '), { type: 'strong', children: [t('manual')] }],
    },
    t(', '),
    { type: 'link', target: { kind: 'chapter', chapter: 'intro' }, children: [t('it')] },
    t(' and '),
    { type: 'link', target: { kind: 'entry', entry: 'products' }, children: [t('go')] },
    t('.'),
  ]);
  assert.deepEqual(
    links.map((l) => l.target),
    [
      { kind: 'chapter', chapter: 'intro', section: 'start' },
      { kind: 'chapter', chapter: 'intro' },
      { kind: 'entry', entry: 'products' },
    ],
  );
  assert.equal(links[0]?.offset, 4);
  assert.deepEqual(run('[`a]`](entry:x) [b\\]](entry:y)').errors, []);
});

test('parseLinkTarget', () => {
  assert.deepEqual(parseLinkTarget('manual:a-b#c-d'), {
    kind: 'chapter',
    chapter: 'a-b',
    section: 'c-d',
  });
  assert.deepEqual(parseLinkTarget('entry:x1'), { kind: 'entry', entry: 'x1' });
  assert.deepEqual(parseLinkTarget('entry:company-tab-eInvoicing'), {
    kind: 'entry',
    entry: 'company-tab-eInvoicing',
  });
  assert.equal(parseLinkTarget('entry:Products'), undefined);
  for (const bad of [
    'https://example.com',
    'http://x',
    'javascript:alert(1)',
    'data:text/html,x',
    'images/a.png',
    '/relative',
    '#anchor',
    'mailto:a@b.c',
    'manual:',
    'manual:Bad',
    'manual:a#',
    'manual:a#B',
    'manual:a#b#c',
    'entry:',
    'entry:Bad Id',
    '',
  ]) {
    assert.equal(parseLinkTarget(bad), undefined, bad);
  }
});

test('forbidden links are errors and stay literal text', () => {
  for (const bad of [
    '[x](https://example.com)',
    '[x](javascript:alert(1))',
    '[x](images/a.png)',
    '[x](manual:Bad)',
  ]) {
    const { nodes, errors, links } = run(bad);
    assert.equal(errors.length, 1, bad);
    assert.match(errors[0]?.message ?? '', /unsupported link/);
    assert.deepEqual(nodes, [t(bad)]);
    assert.deepEqual(links, []);
  }
});

test('other link problems', () => {
  assert.match(run('[x][ref]').errors[0]?.message ?? '', /reference links/);
  assert.match(run('[x]').errors[0]?.message ?? '', /bare brackets/);
  assert.match(run('[x] y').errors[0]?.message ?? '', /bare brackets/);
  assert.match(run('see [x').errors[0]?.message ?? '', /unmatched/);
  assert.match(run('[^1]').errors[0]?.message ?? '', /footnotes/);
  assert.match(run('[x](entry:a').errors[0]?.message ?? '', /unterminated/);
  assert.match(run('[ ](entry:a)').errors[0]?.message ?? '', /needs a text/);
  assert.match(run('[x [y](entry:a)](entry:b)').errors[0]?.message ?? '', /unmatched/);
  assert.match(run('![alt](images/a.png)').errors[0]?.message ?? '', /alone on their own line/);
});

test('an unterminated link inside emphasis does not read past the emphasis', () => {
  const { errors } = run('*[x* y](entry:a)');
  assert.match(errors[0]?.message ?? '', /unterminated|bare|unmatched/);
});

test('raw HTML and autolinks are errors, plain angle brackets are text', () => {
  for (const bad of [
    '<b>x</b>',
    '<script>',
    '</div>',
    '<!-- c -->',
    '<?php',
    '<https://x.y>',
    'a <br> b',
  ]) {
    const { errors } = run(bad);
    assert.ok(errors.length >= 1, bad);
    assert.match(errors[0]?.message ?? '', /raw HTML/);
  }
  assert.deepEqual(run('1 < 2 > 0 <3').errors, []);
});

test('plainText flattens inline content', () => {
  const nodes = run('a **b `c` [d](entry:e)** *f*  \ng').nodes;
  assert.equal(plainText(nodes), 'a b c d f g');
});
