import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pdfString, textWidth, toWinAnsi } from '../../src/export/pdf/fonts.ts';

describe('toWinAnsi', () => {
  it('keeps printable ASCII and Latin-1', () => {
    assert.deepEqual([...toWinAnsi('Az 09~')], [0x41, 0x7a, 0x20, 0x30, 0x39, 0x7e]);
    assert.deepEqual([...toWinAnsi('é ÿ')], [0xe9, 0xa0, 0xff]);
  });

  it('maps the euro sign and the other characters of 0x80-0x9F', () => {
    assert.deepEqual([...toWinAnsi('€')], [0x80]);
    const pairs: [string, number][] = [
      ['‚', 0x82], ['ƒ', 0x83], ['„', 0x84], ['…', 0x85], ['†', 0x86], ['‡', 0x87], ['ˆ', 0x88],
      ['‰', 0x89], ['Š', 0x8a], ['‹', 0x8b], ['Œ', 0x8c], ['Ž', 0x8e], ['‘', 0x91], ['’', 0x92],
      ['“', 0x93], ['”', 0x94], ['•', 0x95], ['–', 0x96], ['—', 0x97], ['˜', 0x98], ['™', 0x99],
      ['š', 0x9a], ['›', 0x9b], ['œ', 0x9c], ['ž', 0x9e], ['Ÿ', 0x9f],
    ];
    for (const [char, byte] of pairs) {
      assert.deepEqual([...toWinAnsi(char)], [byte], char);
    }
  });

  it('turns anything else into a question mark, one per character', () => {
    assert.equal(Buffer.from(toWinAnsi('a日\n\u007f\u0085\u{1f600}b')).toString('latin1'), 'a?????' + 'b');
    assert.equal(toWinAnsi('').length, 0);
  });
});

describe('textWidth', () => {
  it('sums the Helvetica advance widths', () => {
    assert.equal(textWidth('Hello', 'regular', 10), 22.78);
    assert.equal(textWidth('A', 'bold', 10), 7.22);
    assert.equal(textWidth(' ', 'regular', 1000), 278);
    assert.equal(textWidth('', 'bold', 12), 0);
  });

  it('measures what is drawn: the euro sign, accents and the question mark of a lost character', () => {
    assert.equal(textWidth('€', 'regular', 1000), 556);
    assert.equal(textWidth('è', 'bold', 1000), 556);
    assert.equal(textWidth('日', 'regular', 1000), textWidth('?', 'regular', 1000));
    assert.equal(textWidth('…', 'regular', 1000), 1000);
  });

  it('has a positive width for every character WinAnsi can write, in both fonts', () => {
    const chars = [...Array(0x7f - 0x20).keys()].map((i) => String.fromCharCode(0x20 + i));
    for (let code = 0xa0; code <= 0xff; code += 1) {
      chars.push(String.fromCharCode(code));
    }
    for (const char of chars) {
      assert.ok(textWidth(char, 'regular', 1000) > 0, char);
      assert.ok(textWidth(char, 'bold', 1000) > 0, char);
    }
    assert.ok(textWidth('W', 'regular', 1) > textWidth('i', 'regular', 1));
  });
});

describe('pdfString', () => {
  it('escapes the delimiters and writes high bytes as octal', () => {
    assert.equal(pdfString('a(b)c\\d'), '(a\\(b\\)c\\\\d)');
    assert.equal(pdfString('€ é'), '(\\200 \\351)');
    assert.equal(pdfString('\n'), '(?)');
    assert.equal(pdfString(''), '()');
  });
});
