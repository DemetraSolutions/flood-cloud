/** One step of a path in absolute coordinates, after arcs, quadratics and shorthands became cubic Béziers. */
export type Segment =
  | { readonly op: 'M' | 'L'; readonly x: number; readonly y: number }
  | {
      readonly op: 'C';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly op: 'Z' };

/** The last control point of a curve, kept for the reflection of `S` (cubic) and `T` (quadratic). */
interface ControlPoint {
  readonly kind: 'c' | 'q';
  readonly x: number;
  readonly y: number;
}

/** The result of reading a path. */
export interface ParsedPath {
  readonly segments: readonly Segment[];
  /** `false` when the data stopped at something that is not a valid command (the segments before it are kept, as SVG renders). */
  readonly valid: boolean;
}

const SEPARATORS = /[\s,]*/y;
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const ARGUMENT_COUNT: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
/** The longest path data read, in characters. */
const MAX_PATH_LENGTH = 1_000_000;

/**
 * Converts an elliptical arc (SVG endpoint parametrization) to cubic Béziers of at most a quarter turn each, following the
 * conversion of the SVG implementation notes (F.6.5).
 *
 * @param x0 Start x.
 * @param y0 Start y.
 * @param rx Radius x.
 * @param ry Radius y.
 * @param rotation Rotation of the ellipse in degrees.
 * @param large The `large-arc-flag`.
 * @param sweep The `sweep-flag`.
 * @param x End x.
 * @param y End y.
 * @returns The curves (a line when a radius is zero).
 */
export function arcToSegments(
  x0: number,
  y0: number,
  rx: number,
  ry: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  x: number,
  y: number,
): Segment[] {
  if (x0 === x && y0 === y) {
    return [];
  }
  let radiusX = Math.abs(rx);
  let radiusY = Math.abs(ry);
  if (radiusX === 0 || radiusY === 0) {
    return [{ op: 'L', x, y }];
  }
  const phi = (rotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (x0 - x) / 2;
  const dy = (y0 - y) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  const lambda = (x1p * x1p) / (radiusX * radiusX) + (y1p * y1p) / (radiusY * radiusY);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    radiusX *= scale;
    radiusY *= scale;
  }
  const rx2 = radiusX * radiusX;
  const ry2 = radiusY * radiusY;
  const numerator = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const denominator = rx2 * y1p * y1p + ry2 * x1p * x1p;
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator));
  const cxp = (factor * radiusX * y1p) / radiusY;
  const cyp = (-factor * radiusY * x1p) / radiusX;
  const cx = cosPhi * cxp - sinPhi * cyp + (x0 + x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y0 + y) / 2;
  const startAngle = Math.atan2((y1p - cyp) / radiusY, (x1p - cxp) / radiusX);
  const endAngle = Math.atan2((-y1p - cyp) / radiusY, (-x1p - cxp) / radiusX);
  let delta = endAngle - startAngle;
  if (sweep && delta < 0) {
    delta += 2 * Math.PI;
  } else if (!sweep && delta > 0) {
    delta -= 2 * Math.PI;
  }
  const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / count;
  const handle = (4 / 3) * Math.tan(step / 4);
  const point = (angle: number): [number, number] => [
    cx + radiusX * Math.cos(angle) * cosPhi - radiusY * Math.sin(angle) * sinPhi,
    cy + radiusX * Math.cos(angle) * sinPhi + radiusY * Math.sin(angle) * cosPhi,
  ];
  const derivative = (angle: number): [number, number] => [
    -radiusX * Math.sin(angle) * cosPhi - radiusY * Math.cos(angle) * sinPhi,
    -radiusX * Math.sin(angle) * sinPhi + radiusY * Math.cos(angle) * cosPhi,
  ];
  const segments: Segment[] = [];
  for (let index = 0; index < count; index += 1) {
    const from = startAngle + index * step;
    const to = from + step;
    const [px, py] = point(from);
    const [dpx, dpy] = derivative(from);
    const [qx, qy] = index === count - 1 ? [x, y] : point(to);
    const [dqx, dqy] = derivative(to);
    segments.push({ op: 'C', x1: px + handle * dpx, y1: py + handle * dpy, x2: qx - handle * dqx, y2: qy - handle * dqy, x: qx, y: qy });
  }
  return segments;
}

/** Reads the numbers of one command; `null` when the data ends or breaks inside it. Flags of an arc are one digit each. */
function readArguments(d: string, start: number, count: number, command: string): { values: number[]; end: number } | null {
  const values: number[] = [];
  let position = start;
  for (let index = 0; index < count; index += 1) {
    SEPARATORS.lastIndex = position;
    SEPARATORS.exec(d);
    position = SEPARATORS.lastIndex;
    if (command === 'a' && (index === 3 || index === 4)) {
      const flag = d[position];
      if (flag !== '0' && flag !== '1') {
        return null;
      }
      values.push(Number(flag));
      position += 1;
    } else {
      NUMBER.lastIndex = position;
      const found = NUMBER.exec(d);
      if (found === null) {
        return null;
      }
      values.push(Number(found[0]));
      position = NUMBER.lastIndex;
    }
  }
  return { values, end: position };
}

/**
 * Reads the `d` attribute of a path: `M L H V C S Q T A Z`, absolute and relative, with the implicit repetition of arguments. The
 * result has only absolute `M`, `L`, `C` and `Z`; a quadratic is raised to a cubic, `S` and `T` reflect the previous handle and
 * an arc becomes cubics ({@link arcToSegments}).
 *
 * @param d The path data.
 */
export function parsePath(d: string): ParsedPath {
  const segments: Segment[] = [];
  if (d.length > MAX_PATH_LENGTH) {
    return { segments, valid: false };
  }
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  /** Last control point, to reflect for `S` (cubic) and `T` (quadratic). */
  let lastControl: ControlPoint | null = null;
  let position = 0;
  let command = '';
  let first = true;
  for (;;) {
    SEPARATORS.lastIndex = position;
    SEPARATORS.exec(d);
    position = SEPARATORS.lastIndex;
    if (position >= d.length) {
      return { segments, valid: true };
    }
    const char = d[position] as string;
    const lower = char.toLowerCase();
    if (/[a-zA-Z]/.test(char)) {
      if (ARGUMENT_COUNT[lower] === undefined || (first && lower !== 'm')) {
        return { segments, valid: false };
      }
      command = char;
      position += 1;
      if (lower === 'z') {
        segments.push({ op: 'Z' });
        x = startX;
        y = startY;
        lastControl = null;
        continue;
      }
    } else if (command === '' || command.toLowerCase() === 'z') {
      return { segments, valid: false };
    }
    first = false;
    const kind = command.toLowerCase();
    const read = readArguments(d, position, ARGUMENT_COUNT[kind] as number, kind);
    if (read === null) {
      return { segments, valid: false };
    }
    position = read.end;
    const v = read.values as [number, number, number, number, number, number, number];
    const relative = command === kind;
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    let control: ControlPoint | null = null;
    switch (kind) {
      case 'm':
        x = v[0] + ox;
        y = v[1] + oy;
        startX = x;
        startY = y;
        segments.push({ op: 'M', x, y });
        command = relative ? 'l' : 'L';
        break;
      case 'l':
        x = v[0] + ox;
        y = v[1] + oy;
        segments.push({ op: 'L', x, y });
        break;
      case 'h':
        x = v[0] + ox;
        segments.push({ op: 'L', x, y });
        break;
      case 'v':
        y = v[0] + oy;
        segments.push({ op: 'L', x, y });
        break;
      case 'c':
      case 's': {
        const reflected: [number, number] = lastControl?.kind === 'c' ? [2 * x - lastControl.x, 2 * y - lastControl.y] : [x, y];
        const [x1, y1]: [number, number] = kind === 'c' ? [v[0] + ox, v[1] + oy] : reflected;
        const offset = kind === 'c' ? 2 : 0;
        const x2 = (v[offset] as number) + ox;
        const y2 = (v[offset + 1] as number) + oy;
        const ex = (v[offset + 2] as number) + ox;
        const ey = (v[offset + 3] as number) + oy;
        segments.push({ op: 'C', x1, y1, x2, y2, x: ex, y: ey });
        control = { kind: 'c', x: x2, y: y2 };
        x = ex;
        y = ey;
        break;
      }
      case 'q':
      case 't': {
        const reflected: [number, number] = lastControl?.kind === 'q' ? [2 * x - lastControl.x, 2 * y - lastControl.y] : [x, y];
        const [qx, qy]: [number, number] = kind === 'q' ? [v[0] + ox, v[1] + oy] : reflected;
        const ex = (kind === 'q' ? v[2] : v[0]) + ox;
        const ey = (kind === 'q' ? v[3] : v[1]) + oy;
        segments.push({
          op: 'C',
          x1: x + (2 / 3) * (qx - x),
          y1: y + (2 / 3) * (qy - y),
          x2: ex + (2 / 3) * (qx - ex),
          y2: ey + (2 / 3) * (qy - ey),
          x: ex,
          y: ey,
        });
        control = { kind: 'q', x: qx, y: qy };
        x = ex;
        y = ey;
        break;
      }
      default: {
        const ex = v[5] + ox;
        const ey = v[6] + oy;
        segments.push(...arcToSegments(x, y, v[0], v[1], v[2], v[3] === 1, v[4] === 1, ex, ey));
        x = ex;
        y = ey;
        break;
      }
    }
    lastControl = control;
  }
}

/** A rectangle, optionally with rounded corners, as segments. */
export function rectSegments(x: number, y: number, width: number, height: number, rx: number, ry: number): Segment[] {
  const radiusX = Math.min(Math.max(rx, 0), width / 2);
  const radiusY = Math.min(Math.max(ry, 0), height / 2);
  if (radiusX === 0 || radiusY === 0) {
    return [
      { op: 'M', x, y },
      { op: 'L', x: x + width, y },
      { op: 'L', x: x + width, y: y + height },
      { op: 'L', x, y: y + height },
      { op: 'Z' },
    ];
  }
  const k = 0.5522847498;
  const right = x + width;
  const bottom = y + height;
  return [
    { op: 'M', x: x + radiusX, y },
    { op: 'L', x: right - radiusX, y },
    { op: 'C', x1: right - radiusX + k * radiusX, y1: y, x2: right, y2: y + radiusY - k * radiusY, x: right, y: y + radiusY },
    { op: 'L', x: right, y: bottom - radiusY },
    { op: 'C', x1: right, y1: bottom - radiusY + k * radiusY, x2: right - radiusX + k * radiusX, y2: bottom, x: right - radiusX, y: bottom },
    { op: 'L', x: x + radiusX, y: bottom },
    { op: 'C', x1: x + radiusX - k * radiusX, y1: bottom, x2: x, y2: bottom - radiusY + k * radiusY, x, y: bottom - radiusY },
    { op: 'L', x, y: y + radiusY },
    { op: 'C', x1: x, y1: y + radiusY - k * radiusY, x2: x + radiusX - k * radiusX, y2: y, x: x + radiusX, y },
    { op: 'Z' },
  ];
}

/** An ellipse as four cubic Béziers. */
export function ellipseSegments(cx: number, cy: number, rx: number, ry: number): Segment[] {
  const k = 0.5522847498;
  return [
    { op: 'M', x: cx + rx, y: cy },
    { op: 'C', x1: cx + rx, y1: cy + k * ry, x2: cx + k * rx, y2: cy + ry, x: cx, y: cy + ry },
    { op: 'C', x1: cx - k * rx, y1: cy + ry, x2: cx - rx, y2: cy + k * ry, x: cx - rx, y: cy },
    { op: 'C', x1: cx - rx, y1: cy - k * ry, x2: cx - k * rx, y2: cy - ry, x: cx, y: cy - ry },
    { op: 'C', x1: cx + k * rx, y1: cy - ry, x2: cx + rx, y2: cy - k * ry, x: cx + rx, y: cy },
    { op: 'Z' },
  ];
}

/** The segments of a list of points (`polyline` and `polygon`), closed for a polygon. */
export function pointsSegments(points: readonly number[], closed: boolean): Segment[] {
  const segments: Segment[] = [];
  for (let index = 0; index + 1 < points.length; index += 2) {
    segments.push({ op: index === 0 ? 'M' : 'L', x: points[index] as number, y: points[index + 1] as number });
  }
  if (closed && segments.length > 0) {
    segments.push({ op: 'Z' });
  }
  return segments;
}
