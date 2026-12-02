import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IDENTITY,
  applyMatrix,
  multiply,
  parseLength,
  parseNumbers,
  parsePaint,
  parseStyleAttribute,
  parseTransform,
  pdfNumber,
  type Matrix,
} from '../../src/export/pdf/svg-values.ts';

function near(actual: readonly number[], expected: readonly number[], epsilon = 1e-9): void {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.ok(Math.abs(value - (expected[index] as number)) < epsilon, `${value} != ${expected[index]}`));
}

describe('parsePaint', () => {
  it('reads none, transparent and references', () => {
    assert.deepEqual(parsePaint('none'), { kind: 'none' });
    assert.deepEqual(parsePaint(' Transparent '), { kind: 'none' });
    assert.deepEqual(parsePaint('url(#zr0-g1)'), { kind: 'ref', id: 'zr0-g1' });
    assert.deepEqual(parsePaint('url( #a ) none'), { kind: 'ref', id: 'a' });
  });

  it('reads hex colors of 3, 4, 6 and 8 digits', () => {
    assert.deepEqual(parsePaint('#fff'), { kind: 'color', r: 1, g: 1, b: 1, a: 1 });
    assert.deepEqual(parsePaint('#0008'), { kind: 'color', r: 0, g: 0, b: 0, a: 0x88 / 255 });
    assert.deepEqual(parsePaint('#ff0000'), { kind: 'color', r: 1, g: 0, b: 0, a: 1 });
    assert.deepEqual(parsePaint('#00ff0080'), { kind: 'color', r: 0, g: 1, b: 0, a: 128 / 255 });
    assert.equal(parsePaint('#12').kind, 'invalid');
    assert.equal(parsePaint('#ggg').kind, 'invalid');
  });

  it('reads rgb() and rgba() in the forms ECharts and CSS use', () => {
    assert.deepEqual(parsePaint('rgb(255, 0, 51)'), { kind: 'color', r: 1, g: 0, b: 0.2, a: 1 });
    assert.deepEqual(parsePaint('rgba(0,0,255,0.5)'), { kind: 'color', r: 0, g: 0, b: 1, a: 0.5 });
    assert.deepEqual(parsePaint('rgb(0 128 255 / 50%)'), { kind: 'color', r: 0, g: 128 / 255, b: 1, a: 0.5 });
    assert.deepEqual(parsePaint('rgb(100%, 0%, 50%)'), { kind: 'color', r: 1, g: 0, b: 0.5, a: 1 });
    assert.deepEqual(parsePaint('rgb(300, -5, 0)'), { kind: 'color', r: 1, g: 0, b: 0, a: 1 });
    assert.equal(parsePaint('rgb(1,2)').kind, 'invalid');
    assert.equal(parsePaint('rgb(1,2,3,4,5)').kind, 'invalid');
    assert.equal(parsePaint('rgb(a,b,c)').kind, 'invalid');
    assert.equal(parsePaint('rgba(1,2,3,x)').kind, 'invalid');
  });

  it('reads the named colors it knows and refuses others', () => {
    assert.deepEqual(parsePaint('Black'), { kind: 'color', r: 0, g: 0, b: 0, a: 1 });
    assert.deepEqual(parsePaint('white'), { kind: 'color', r: 1, g: 1, b: 1, a: 1 });
    assert.equal(parsePaint('currentColor').kind, 'invalid');
    assert.equal(parsePaint('hsl(1,2%,3%)').kind, 'invalid');
  });
});

describe('matrices', () => {
  it('multiplies in the order of nested transforms', () => {
    const translate: Matrix = [1, 0, 0, 1, 10, 20];
    const scale: Matrix = [2, 0, 0, 3, 0, 0];
    assert.deepEqual(applyMatrix(multiply(translate, scale), 1, 1), [12, 23]);
    assert.deepEqual(applyMatrix(multiply(scale, translate), 1, 1), [22, 63]);
    assert.deepEqual(multiply(IDENTITY, scale), scale);
  });
});

describe('parseNumbers', () => {
  it('reads lists separated by spaces and commas', () => {
    assert.deepEqual(parseNumbers(' 1, 2 3,4.5 -6e1 '), [1, 2, 3, 4.5, -60]);
    assert.deepEqual(parseNumbers('  '), []);
    assert.equal(parseNumbers('1 x'), null);
  });
});

describe('parseTransform', () => {
  it('reads every function', () => {
    assert.deepEqual(parseTransform('matrix(1,2,3,4,5,6)'), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(parseTransform('translate(5)'), [1, 0, 0, 1, 5, 0]);
    assert.deepEqual(parseTransform('translate(5 6)'), [1, 0, 0, 1, 5, 6]);
    assert.deepEqual(parseTransform('scale(2)'), [2, 0, 0, 2, 0, 0]);
    assert.deepEqual(parseTransform('scale(2, 3)'), [2, 0, 0, 3, 0, 0]);
    near(parseTransform('rotate(90)') as Matrix, [0, 1, -1, 0, 0, 0]);
    near(parseTransform('skewX(45)') as Matrix, [1, 0, 1, 1, 0, 0]);
    near(parseTransform('skewY(45)') as Matrix, [1, 1, 0, 1, 0, 0]);
    assert.deepEqual(parseTransform(''), IDENTITY);
  });

  it('rotates about a center: the center stays', () => {
    const matrix = parseTransform('rotate(90, 10, 20)') as Matrix;
    near(applyMatrix(matrix, 10, 20), [10, 20]);
    near(applyMatrix(matrix, 11, 20), [10, 21]);
  });

  it('combines a list left to right', () => {
    const matrix = parseTransform('translate(10,0) scale(2)') as Matrix;
    assert.deepEqual(applyMatrix(matrix, 1, 1), [12, 2]);
    assert.ok(parseTransform('translate(1)  ,scale(2)') !== null);
  });

  it('refuses a wrong count of arguments, unknown functions and garbage', () => {
    for (const bad of [
      'matrix(1,2,3,4,5)', 'translate(1,2,3)', 'translate()', 'scale(1,2,3)', 'scale()', 'rotate(1,2)', 'skewX(1,2)', 'skewY()',
      'wobble(1)', 'translate(a)', 'translate(1) junk', 'junk',
    ]) {
      assert.equal(parseTransform(bad), null, bad);
    }
  });
});

describe('small readers', () => {
  it('reads lengths', () => {
    assert.equal(parseLength('12'), 12);
    assert.equal(parseLength(' 1.5px '), 1.5);
    assert.equal(parseLength('-.5pt'), -0.5);
    assert.equal(parseLength('1e1'), 10);
    assert.equal(parseLength('50%'), null);
    assert.equal(parseLength('abc'), null);
    assert.equal(parseLength(undefined), null);
  });

  it('reads the declarations of a style attribute', () => {
    assert.deepEqual({ ...parseStyleAttribute('font-size:12px; Font-Family : Helvetica ;;bad;:x') }, {
      'font-size': '12px',
      'font-family': 'Helvetica',
    });
    assert.deepEqual({ ...parseStyleAttribute(undefined) }, {});
  });

  it('writes numbers short, finite and without exponents', () => {
    assert.equal(pdfNumber(0), '0');
    assert.equal(pdfNumber(-0.0004), '0');
    assert.equal(pdfNumber(100), '100');
    assert.equal(pdfNumber(10), '10');
    assert.equal(pdfNumber(0.5), '0.5');
    assert.equal(pdfNumber(12.3456), '12.346');
    assert.equal(pdfNumber(-3.2), '-3.2');
    assert.equal(pdfNumber(1e21), '1000000000');
    assert.equal(pdfNumber(Number.NaN), '0');
    assert.equal(pdfNumber(Number.POSITIVE_INFINITY), '0');
  });
});
