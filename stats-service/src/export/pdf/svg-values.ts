/** A 2D affine transform `[a, b, c, d, e, f]` as in SVG and PDF: `x' = a x + c y + e`, `y' = b x + d y + f`. */
export type Matrix = readonly [number, number, number, number, number, number];

/** The identity transform. */
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** What a `fill` or `stroke` asks for. */
export type Paint =
  | { readonly kind: 'none' }
  /** A color with its own alpha; the channels are 0–1. */
  | { readonly kind: 'color'; readonly r: number; readonly g: number; readonly b: number; readonly a: number }
  /** A reference to a paint server (`url(#id)`). */
  | { readonly kind: 'ref'; readonly id: string }
  /** A value this module does not understand. */
  | { readonly kind: 'invalid' };

const NONE: Paint = { kind: 'none' };
const INVALID: Paint = { kind: 'invalid' };

const NAMED_COLORS: Readonly<Record<string, readonly [number, number, number]>> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  green: [0, 128, 0],
  lime: [0, 255, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  orange: [255, 165, 0],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  purple: [128, 0, 128],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  maroon: [128, 0, 0],
  navy: [0, 0, 128],
  teal: [0, 128, 128],
  olive: [128, 128, 0],
};

function color(r: number, g: number, b: number, a: number): Paint {
  const clamp = (value: number): number => Math.min(1, Math.max(0, value));
  return { kind: 'color', r: clamp(r), g: clamp(g), b: clamp(b), a: clamp(a) };
}

function parseHex(hex: string): Paint {
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) {
    return INVALID;
  }
  const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
  const channel = (index: number): number => parseInt(full.slice(index * 2, index * 2 + 2), 16) / 255;
  return color(channel(0), channel(1), channel(2), full.length === 8 ? channel(3) : 1);
}

/** A number of `rgb()`: 0–255, or a percentage. */
function rgbChannel(token: string): number {
  return token.endsWith('%') ? Number(token.slice(0, -1)) / 100 : Number(token) / 255;
}

function parseFunction(body: string): Paint {
  const parts = body.trim().split(/\s*[,/\s]\s*/);
  if (parts.length < 3 || parts.length > 4) {
    return INVALID;
  }
  const channels = parts.slice(0, 3).map(rgbChannel);
  const alphaToken = parts[3];
  const alpha = alphaToken === undefined ? 1 : alphaToken.endsWith('%') ? Number(alphaToken.slice(0, -1)) / 100 : Number(alphaToken);
  if ([...channels, alpha].some((value) => !Number.isFinite(value))) {
    return INVALID;
  }
  return color(channels[0] as number, channels[1] as number, channels[2] as number, alpha);
}

/**
 * Reads a `fill` or `stroke` value: `none`, `transparent`, hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), `rgb()` and `rgba()`
 * (comma or space separated, numbers or percentages), a few named colors and `url(#id)`. Anything else is `invalid`.
 *
 * @param value The attribute value.
 */
export function parsePaint(value: string): Paint {
  const text = value.trim().toLowerCase();
  if (text === 'none' || text === 'transparent') {
    return NONE;
  }
  if (text.startsWith('#')) {
    return parseHex(text.slice(1));
  }
  const reference = /^url\(\s*#([^)\s]+)\s*\)/.exec(value.trim());
  if (reference !== null) {
    return { kind: 'ref', id: reference[1] as string };
  }
  const call = /^rgba?\(([^)]*)\)$/.exec(text);
  if (call !== null) {
    return parseFunction(call[1] as string);
  }
  const named = NAMED_COLORS[text];
  return named === undefined ? INVALID : color(named[0] / 255, named[1] / 255, named[2] / 255, 1);
}

/**
 * The matrix of `first` applied after `second`: the point goes through `second`, then through `first` (the order of nested SVG
 * transforms, `first` being the outer one).
 */
export function multiply(first: Matrix, second: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

/** The point `(x, y)` through a matrix. */
export function applyMatrix(matrix: Matrix, x: number, y: number): [number, number] {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

/** The numbers of a list (`1 2,3`), or `null` when something else is in it. */
export function parseNumbers(text: string): number[] | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    return [];
  }
  const numbers = trimmed.split(/\s*,\s*|\s+/).map(Number);
  return numbers.some((value) => !Number.isFinite(value)) ? null : numbers;
}

function transformFunction(name: string, args: number[]): Matrix | null {
  const [first, second, third, fourth, fifth, sixth] = args;
  const count = args.length;
  switch (name) {
    case 'matrix':
      return count === 6 ? [first as number, second as number, third as number, fourth as number, fifth as number, sixth as number] : null;
    case 'translate':
      return count === 1 || count === 2 ? [1, 0, 0, 1, first as number, second ?? 0] : null;
    case 'scale':
      return count === 1 || count === 2 ? [first as number, 0, 0, second ?? (first as number), 0, 0] : null;
    case 'rotate': {
      if (count !== 1 && count !== 3) {
        return null;
      }
      const angle = ((first as number) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const cx = second ?? 0;
      const cy = third ?? 0;
      return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
    }
    case 'skewx':
      return count === 1 ? [1, 0, Math.tan(((first as number) * Math.PI) / 180), 1, 0, 0] : null;
    case 'skewy':
      return count === 1 ? [1, Math.tan(((first as number) * Math.PI) / 180), 0, 1, 0, 0] : null;
    default:
      return null;
  }
}

/**
 * Reads a `transform` attribute: a list of `matrix`, `translate`, `scale`, `rotate`, `skewX` and `skewY`, combined left to right as
 * SVG does.
 *
 * @param value The attribute value.
 * @returns The matrix, or `null` when the value is not a valid list.
 */
export function parseTransform(value: string): Matrix | null {
  const item = /\s*([a-zA-Z]+)\s*\(([^)]*)\)\s*,?/y;
  let matrix = IDENTITY;
  let position = 0;
  const text = value.trim();
  if (text === '') {
    return IDENTITY;
  }
  while (position < text.length) {
    item.lastIndex = position;
    const found = item.exec(text);
    if (found === null) {
      return null;
    }
    const args = parseNumbers(found[2] as string);
    const next = args === null ? null : transformFunction((found[1] as string).toLowerCase(), args);
    if (next === null) {
      return null;
    }
    matrix = multiply(matrix, next);
    position = item.lastIndex;
  }
  return matrix;
}

/** A length as a number: `12`, `12px` and `12pt` (points are read as pixels, as SVG does at 72 dpi), `null` otherwise. */
export function parseLength(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const found = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?:px|pt)?\s*$/.exec(value);
  return found === null ? null : Number(found[1]);
}

/** The declarations of a `style` attribute (`a:b;c:d`) by property name, lowercase. */
export function parseStyleAttribute(style: string | undefined): Readonly<Record<string, string>> {
  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const declaration of (style ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon > 0) {
      result[declaration.slice(0, colon).trim().toLowerCase()] = declaration.slice(colon + 1).trim();
    }
  }
  return result;
}

/** A number as a short decimal for a content stream: at most 3 decimals, no exponent, no `-0`, kept within ±1e9. */
export function pdfNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  const trimmed = Math.min(1e9, Math.max(-1e9, value)).toFixed(3).replace(/\.?0+$/, '');
  return trimmed === '-0' ? '0' : trimmed;
}
