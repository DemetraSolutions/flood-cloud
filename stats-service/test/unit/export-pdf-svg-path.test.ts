import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  arcToSegments,
  ellipseSegments,
  parsePath,
  pointsSegments,
  rectSegments,
  type Segment,
} from '../../src/export/pdf/svg-path.ts';

type Curve = Extract<Segment, { op: 'C' }>;

function bezier(from: [number, number], c: Curve, t: number): [number, number] {
  const u = 1 - t;
  return [
    u ** 3 * from[0] + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t ** 3 * c.x,
    u ** 3 * from[1] + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t ** 3 * c.y,
  ];
}

function approx(actual: number, expected: number, epsilon = 1e-3): void {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
}

describe('parsePath', () => {
  it('reads absolute and relative lines, with implicit repetition and Z', () => {
    const { segments, valid } = parsePath('M10 20 30 40 l5,5 h10 v-10 H0 V0 z m1 1 2 2');
    assert.equal(valid, true);
    assert.deepEqual(segments, [
      { op: 'M', x: 10, y: 20 },
      { op: 'L', x: 30, y: 40 },
      { op: 'L', x: 35, y: 45 },
      { op: 'L', x: 45, y: 45 },
      { op: 'L', x: 45, y: 35 },
      { op: 'L', x: 0, y: 35 },
      { op: 'L', x: 0, y: 0 },
      { op: 'Z' },
      { op: 'M', x: 11, y: 21 },
      { op: 'L', x: 13, y: 23 },
    ]);
  });

  it('reads compact numbers', () => {
    const { segments } = parsePath('M1-2.5.5-1e1L.5.5');
    assert.deepEqual(segments, [
      { op: 'M', x: 1, y: -2.5 },
      { op: 'L', x: 0.5, y: -10 },
      { op: 'L', x: 0.5, y: 0.5 },
    ]);
  });

  it('reads cubics and the shorthand S, reflecting the previous handle only after a cubic', () => {
    const { segments } = parsePath('M0 0 C1 1 2 2 3 3 S5 5 6 6 s1 1 2 2 M0 0 S1 1 2 2');
    assert.deepEqual(segments[1], { op: 'C', x1: 1, y1: 1, x2: 2, y2: 2, x: 3, y: 3 });
    assert.deepEqual(segments[2], { op: 'C', x1: 4, y1: 4, x2: 5, y2: 5, x: 6, y: 6 });
    assert.deepEqual(segments[3], { op: 'C', x1: 7, y1: 7, x2: 7, y2: 7, x: 8, y: 8 });
    assert.deepEqual(segments[5], { op: 'C', x1: 0, y1: 0, x2: 1, y2: 1, x: 2, y: 2 });
  });

  it('raises quadratics to cubics and reflects for T only after a quadratic', () => {
    const { segments } = parsePath('M0 0 Q3 3 6 0 T12 0 t6 0 L0 0 T1 1');
    const [, q, t, relative, , afterLine] = segments as Curve[];
    assert.deepEqual(q, { op: 'C', x1: 2, y1: 2, x2: 4, y2: 2, x: 6, y: 0 });
    // T reflects (3,3) through (6,0): control (9,-3)
    assert.deepEqual(t, { op: 'C', x1: 8, y1: -2, x2: 10, y2: -2, x: 12, y: 0 });
    // t after T reflects (9,-3) through (12,0): control (15,3)
    assert.deepEqual(relative, { op: 'C', x1: 14, y1: 2, x2: 16, y2: 2, x: 18, y: 0 });
    assert.deepEqual([afterLine?.x1, afterLine?.y1, afterLine?.x, afterLine?.y], [0, 0, 1, 1]);
    approx(afterLine?.x2 as number, 1 / 3);
    approx(afterLine?.y2 as number, 1 / 3);
  });

  it('reads arcs, also with compact flags', () => {
    const spaced = parsePath('M0 0 A1 1 0 0 1 2 0');
    const compact = parsePath('M0 0a1 1 0 012 0');
    assert.equal(spaced.valid, true);
    assert.equal(compact.valid, true);
    assert.deepEqual(compact.segments, spaced.segments);
    assert.equal(spaced.segments.length, 3);
  });

  it('keeps what it read before an error and says it was not valid', () => {
    for (const bad of ['L1 1', 'M0 0 X', 'M0 0 L1', 'M0 0 z 5 5', 'M0 0 #', 'M0 0 A1 1 0 2 1 2 0', 'M0 0 A1 1 0 1', 'M 0 0 L 1 1 z1']) {
      assert.equal(parsePath(bad).valid, false, bad);
    }
    assert.deepEqual(parsePath('M0 0 L1 1 L2'), { segments: [{ op: 'M', x: 0, y: 0 }, { op: 'L', x: 1, y: 1 }], valid: false });
    assert.deepEqual(parsePath(''), { segments: [], valid: true });
    assert.deepEqual(parsePath('  '), { segments: [], valid: true });
  });

  it('refuses path data that is too long', () => {
    assert.deepEqual(parsePath(`M0 0${' L1 1'.repeat(250_000)}`), { segments: [], valid: false });
  });
});

describe('arcToSegments', () => {
  it('draws nothing from a point to itself and a line when a radius is zero', () => {
    assert.deepEqual(arcToSegments(1, 1, 5, 5, 0, false, false, 1, 1), []);
    assert.deepEqual(arcToSegments(0, 0, 0, 5, 0, false, true, 3, 3), [{ op: 'L', x: 3, y: 3 }]);
    assert.deepEqual(arcToSegments(0, 0, 5, 0, 0, false, true, 3, 3), [{ op: 'L', x: 3, y: 3 }]);
  });

  it('draws a half circle as two curves whose points lie on the circle', () => {
    const arc = arcToSegments(0, 0, 1, 1, 0, false, true, 2, 0) as Curve[];
    assert.equal(arc.length, 2);
    let from: [number, number] = [0, 0];
    for (const curve of arc) {
      for (const t of [0.25, 0.5, 0.75, 1]) {
        const [x, y] = bezier(from, curve, t);
        approx(Math.hypot(x - 1, y), 1);
      }
      from = [curve.x, curve.y];
    }
    approx(arc[1]?.x as number, 2);
    // sweep = 1 turns in the positive angle direction (clockwise with y down): from the left it goes over the top, y < 0
    approx(arc[0]?.y as number, -1);
  });

  it('goes the other way with the other sweep flag', () => {
    const arc = arcToSegments(0, 0, 1, 1, 0, false, false, 2, 0) as Curve[];
    approx(arc[0]?.y as number, 1);
  });

  it('picks the large or the small arc', () => {
    const small = arcToSegments(0, 0, 1, 1, 0, false, true, 1, 1) as Curve[];
    const large = arcToSegments(0, 0, 1, 1, 0, true, true, 1, 1) as Curve[];
    assert.equal(small.length, 1);
    assert.equal(large.length, 3);
    approx(Math.hypot((large[0] as Curve).x - 1, (large[0] as Curve).y), 1);
    approx(Math.hypot((small[0] as Curve).x - 0, (small[0] as Curve).y - 1), 1);
  });

  it('scales radii that are too small up to reach the end point', () => {
    const arc = arcToSegments(0, 0, 0.1, 0.1, 0, false, true, 2, 0) as Curve[];
    assert.equal(arc.length, 2);
    approx(arc[1]?.x as number, 2);
    const [x, y] = bezier([0, 0], arc[0] as Curve, 1);
    approx(Math.hypot(x - 1, y), 1);
  });

  it('handles a rotated ellipse: every point of the curves satisfies its equation', () => {
    const [cx, cy, rx, ry, degrees] = [5, 5, 4, 2, 30];
    const phi = (degrees * Math.PI) / 180;
    const at = (theta: number): [number, number] => [
      cx + rx * Math.cos(theta) * Math.cos(phi) - ry * Math.sin(theta) * Math.sin(phi),
      cy + rx * Math.cos(theta) * Math.sin(phi) + ry * Math.sin(theta) * Math.cos(phi),
    ];
    const start = at(0.3);
    const end = at(0.3 + 2.5);
    const arc = arcToSegments(start[0], start[1], rx, ry, degrees, false, true, end[0], end[1]) as Curve[];
    assert.equal(arc.length, 2);
    let from = start;
    for (const curve of arc) {
      for (const t of [0.2, 0.5, 0.8, 1]) {
        const [x, y] = bezier(from, curve, t);
        const u = (x - cx) * Math.cos(phi) + (y - cy) * Math.sin(phi);
        const v = -(x - cx) * Math.sin(phi) + (y - cy) * Math.cos(phi);
        approx((u * u) / (rx * rx) + (v * v) / (ry * ry), 1, 2e-3);
      }
      from = [curve.x, curve.y];
    }
    approx(from[0], end[0]);
    approx(from[1], end[1]);
  });
});

describe('shapes', () => {
  it('writes a rectangle, rounded or not', () => {
    assert.deepEqual(rectSegments(1, 2, 3, 4, 0, 0), [
      { op: 'M', x: 1, y: 2 },
      { op: 'L', x: 4, y: 2 },
      { op: 'L', x: 4, y: 6 },
      { op: 'L', x: 1, y: 6 },
      { op: 'Z' },
    ]);
    assert.deepEqual(rectSegments(0, 0, 4, 4, 2, 0), rectSegments(0, 0, 4, 4, 0, 0));
    const rounded = rectSegments(0, 0, 10, 6, 100, 100);
    assert.equal(rounded.filter((s) => s.op === 'C').length, 4);
    assert.deepEqual(rounded[0], { op: 'M', x: 5, y: 0 });
    assert.deepEqual(rounded[2], { op: 'C', x1: 5 + 0.5522847498 * 5, y1: 0, x2: 10, y2: 3 - 0.5522847498 * 3, x: 10, y: 3 });
  });

  it('writes an ellipse of four curves through its extremes', () => {
    const e = ellipseSegments(10, 20, 4, 2);
    assert.deepEqual(e[0], { op: 'M', x: 14, y: 20 });
    assert.deepEqual(
      e.filter((s): s is Curve => s.op === 'C').map((c) => [c.x, c.y]),
      [[10, 22], [6, 20], [10, 18], [14, 20]],
    );
    assert.deepEqual(e[5], { op: 'Z' });
  });

  it('writes a list of points, closed for a polygon', () => {
    assert.deepEqual(pointsSegments([0, 0, 1, 1, 2], false), [
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 1, y: 1 },
    ]);
    assert.deepEqual(pointsSegments([0, 0, 1, 1], true).at(-1), { op: 'Z' });
    assert.deepEqual(pointsSegments([], true), []);
  });
});
