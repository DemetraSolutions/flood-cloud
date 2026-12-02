import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanLabel, pickName } from '../../src/semantic/reference.ts';
import { parseTimeSlots } from '../../src/semantic/scope.ts';

test('pickName: a text, the language asked for, else the first text', () => {
  assert.equal(pickName('Pizza', 'it'), 'Pizza');
  assert.equal(pickName('', 'it'), null);
  assert.equal(pickName({ it: 'Pizza', en: 'Pizza EN' }, 'en'), 'Pizza EN');
  assert.equal(pickName({ de: 'Pizza DE', it: 'Pizza' }, 'fr'), 'Pizza DE');
  assert.equal(pickName({ en: '', fr: 'Pizza FR' }, 'en'), 'Pizza FR');
  assert.equal(pickName({ en: 5 }, 'en'), null);
  assert.equal(pickName({}, 'en'), null);
  for (const nothing of [null, undefined, 5, true]) {
    assert.equal(pickName(nothing, 'it'), null);
  }
});

test('parseTimeSlots keeps the valid slots, in order, and ignores the rest', () => {
  assert.deepEqual(
    parseTimeSlots([{ start: 9, end: 12 }, { start: 22, end: 2 }, { start: 24, end: 3 }, { start: 1.5, end: 3 }, { start: '9', end: 12 }, { start: -1, end: 3 }, null, 'x', 7]),
    [
      { start: 9, end: 12 },
      { start: 22, end: 2 },
    ],
  );
  assert.deepEqual(parseTimeSlots(undefined), []);
  assert.deepEqual(parseTimeSlots({ start: 9, end: 12 }), []);
});

test('labels from the configuration: control and bidi characters removed, trimmed, cut to 80 characters, nothing left is no label', () => {
  assert.equal(cleanLabel('  Cassa‮ 1\u0000\n '), 'Cassa 1');
  assert.equal(cleanLabel('‎\u0001 '), null);
  assert.equal(cleanLabel('x'.repeat(100)), 'x'.repeat(80));
  assert.equal(cleanLabel(`${'a'.repeat(79)}😀b`), `${'a'.repeat(79)}😀`);
  assert.equal(cleanLabel(`${'a'.repeat(79)} b`), 'a'.repeat(79));
  assert.equal(pickName('Sala⁦', 'it'), 'Sala');
  assert.equal(pickName('\u0001', 'it'), null);
  assert.equal(pickName({ it: 'Pizze‮', en: 'x' }, 'it'), 'Pizze');
  assert.equal(pickName({ it: '\u0001', en: 'Pizza\u0007' }, 'it'), 'Pizza');
  assert.equal(pickName({ de: '\u0001' }, 'it'), null);
});
