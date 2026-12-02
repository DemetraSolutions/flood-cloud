import { PDF_FONT_RESOURCE, pdfString, textWidth } from './fonts.ts';
import {
  type Matrix,
  type Paint,
  IDENTITY,
  applyMatrix,
  multiply,
  parseLength,
  parseNumbers,
  parsePaint,
  parseStyleAttribute,
  parseTransform,
  pdfNumber,
} from './svg-values.ts';
import {
  type Segment,
  ellipseSegments,
  parsePath,
  pointsSegments,
  rectSegments,
} from './svg-path.ts';
import { type XmlElement, parseXml } from './xml.ts';

/** Where the drawing goes on a page, in PDF coordinates (origin bottom left, `y` is the bottom edge of the box). */
export interface SvgPlacement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A graphics state of the page resources that sets the fill and stroke opacity. */
export interface AlphaState {
  /** Name in the resources (`/GS1`). */
  readonly name: string;
  readonly fill: number;
  readonly stroke: number;
}

/** The opacity graphics states a document needs, shared by every drawing of it so the names never clash. */
export class AlphaStates {
  readonly #byKey = new Map<string, AlphaState>();

  /**
   * The name of the graphics state for a pair of opacities (rounded to two decimals), created on first use.
   *
   * @param fill Fill opacity, 0–1.
   * @param stroke Stroke opacity, 0–1.
   */
  name(fill: number, stroke: number): string {
    const f = Math.round(fill * 100) / 100;
    const s = Math.round(stroke * 100) / 100;
    const key = `${f}:${s}`;
    let state = this.#byKey.get(key);
    if (state === undefined) {
      state = { name: `GS${this.#byKey.size + 1}`, fill: f, stroke: s };
      this.#byKey.set(key, state);
    }
    return state.name;
  }

  /** Every state created so far. */
  get entries(): readonly AlphaState[] {
    return [...this.#byKey.values()];
  }
}

/** The result of translating a drawing. */
export interface SvgPdfResult {
  /** Operators of a content stream (ASCII). They use the fonts `F1`, `F2` and the graphics states of the {@link AlphaStates}. */
  readonly content: string;
  /** Elements, paints and attributes the translation does not support and left out (gradients on strokes, images, filters…). */
  readonly skipped: number;
}

interface Style {
  readonly fill: Paint;
  readonly stroke: Paint;
  readonly strokeWidth: number;
  readonly fillOpacity: number;
  readonly strokeOpacity: number;
  readonly opacity: number;
  readonly cap: number;
  readonly join: number;
  readonly dash: readonly number[];
  readonly evenOdd: boolean;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly anchor: 'start' | 'middle' | 'end';
}

const ROOT_STYLE: Style = {
  fill: { kind: 'color', r: 0, g: 0, b: 0, a: 1 },
  stroke: { kind: 'none' },
  strokeWidth: 1,
  fillOpacity: 1,
  strokeOpacity: 1,
  opacity: 1,
  cap: 0,
  join: 0,
  dash: [],
  evenOdd: false,
  fontSize: 16,
  bold: false,
  anchor: 'start',
};

/** Distance from the alignment line of `dominant-baseline` down to the baseline, in em, for the metrics of Helvetica. */
const BASELINE_SHIFT: Readonly<Record<string, number>> = {
  central: 0.35,
  middle: 0.26,
  hanging: 0.72,
  'text-before-edge': 0.9,
  'text-top': 0.9,
  ideographic: -0.21,
  'text-after-edge': -0.21,
  'text-bottom': -0.21,
};

/** Strips of a gradient: more than the eye tells apart on a bar of a few points. */
const GRADIENT_STRIPS = 48;

interface Gradient {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly boundingBox: boolean;
  readonly stops: readonly { readonly offset: number; readonly r: number; readonly g: number; readonly b: number }[];
}

interface Solid {
  readonly kind: 'solid';
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly alpha: number;
}

interface Shaded {
  readonly kind: 'gradient';
  readonly gradient: Gradient;
  readonly alpha: number;
}

function rgb(r: number, g: number, b: number): string {
  return `${pdfNumber(r)} ${pdfNumber(g)} ${pdfNumber(b)}`;
}

function isElement(node: XmlElement | string): node is XmlElement {
  return typeof node !== 'string';
}

function textContent(el: XmlElement): string {
  return el.children.map((child) => (isElement(child) ? textContent(child) : child)).join('');
}

/** Translates one drawing; one instance per call. */
class Translator {
  readonly #alphas: AlphaStates;
  readonly #clips = new Map<string, XmlElement>();
  readonly #gradients = new Map<string, XmlElement>();
  readonly #styles = new WeakMap<XmlElement, Readonly<Record<string, string>>>();
  readonly out: string[] = [];
  skipped = 0;

  constructor(alphas: AlphaStates) {
    this.#alphas = alphas;
  }

  /** Records the clip paths and the gradients of the document by id. */
  collect(el: XmlElement): void {
    const id = el.attrs['id'];
    if (id !== undefined) {
      if (el.tag === 'clipPath') {
        this.#clips.set(id, el);
      } else if (el.tag === 'linearGradient') {
        this.#gradients.set(id, el);
      }
    }
    for (const child of el.children) {
      if (isElement(child)) {
        this.collect(child);
      }
    }
  }

  #prop(el: XmlElement, name: string): string | undefined {
    let style = this.#styles.get(el);
    if (style === undefined) {
      style = parseStyleAttribute(el.attrs['style']);
      this.#styles.set(el, style);
    }
    return style[name] ?? el.attrs[name];
  }

  #number(el: XmlElement, name: string, fallback: number): number {
    return parseLength(el.attrs[name]) ?? fallback;
  }

  #unit(el: XmlElement, name: string, fallback: number): number {
    const raw = this.#prop(el, name);
    const value = raw === undefined ? NaN : raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
  }

  #style(el: XmlElement, parent: Style): Style {
    const paint = (name: string, inherited: Paint): Paint => {
      const raw = this.#prop(el, name);
      return raw === undefined || raw === 'inherit' ? inherited : parsePaint(raw);
    };
    const width = parseLength(this.#prop(el, 'stroke-width'));
    const cap = this.#prop(el, 'stroke-linecap');
    const join = this.#prop(el, 'stroke-linejoin');
    const dashRaw = this.#prop(el, 'stroke-dasharray');
    const dash = dashRaw === undefined ? null : dashRaw === 'none' ? [] : parseNumbers(dashRaw);
    const rule = this.#prop(el, 'fill-rule');
    const size = parseLength(this.#prop(el, 'font-size'));
    const weight = this.#prop(el, 'font-weight');
    const anchor = this.#prop(el, 'text-anchor');
    return {
      fill: paint('fill', parent.fill),
      stroke: paint('stroke', parent.stroke),
      strokeWidth: width ?? parent.strokeWidth,
      fillOpacity: this.#unit(el, 'fill-opacity', parent.fillOpacity),
      strokeOpacity: this.#unit(el, 'stroke-opacity', parent.strokeOpacity),
      opacity: parent.opacity * this.#unit(el, 'opacity', 1),
      cap: cap === undefined ? parent.cap : cap === 'round' ? 1 : cap === 'square' ? 2 : 0,
      join: join === undefined ? parent.join : join === 'round' ? 1 : join === 'bevel' ? 2 : 0,
      dash: dash === null || dash.some((value) => value < 0) ? parent.dash : dash,
      evenOdd: rule === undefined ? parent.evenOdd : rule === 'evenodd',
      fontSize: size ?? parent.fontSize,
      bold: weight === undefined ? parent.bold : weight === 'bold' || weight === 'bolder' || Number(weight) >= 600,
      anchor: anchor === 'middle' || anchor === 'end' || anchor === 'start' ? anchor : parent.anchor,
    };
  }

  /** The matrix of the `transform` attribute (identity when there is none or it is invalid, which counts as skipped). */
  #matrix(el: XmlElement): Matrix {
    const raw = el.attrs['transform'];
    if (raw === undefined) {
      return IDENTITY;
    }
    const matrix = parseTransform(raw);
    if (matrix === null) {
      this.skipped += 1;
      return IDENTITY;
    }
    return matrix;
  }

  #path(segments: readonly Segment[], matrix: Matrix = IDENTITY): string {
    const point = (x: number, y: number): string => {
      const [tx, ty] = applyMatrix(matrix, x, y);
      return `${pdfNumber(tx)} ${pdfNumber(ty)}`;
    };
    return segments
      .map((segment) => {
        switch (segment.op) {
          case 'M':
            return `${point(segment.x, segment.y)} m`;
          case 'L':
            return `${point(segment.x, segment.y)} l`;
          case 'C':
            return `${point(segment.x1, segment.y1)} ${point(segment.x2, segment.y2)} ${point(segment.x, segment.y)} c`;
          case 'Z':
            return 'h';
        }
      })
      .join('\n');
  }

  /** Emits the clip of a `clip-path="url(#id)"` attribute, in the user space of the element (the `q` is the caller's). */
  #clip(el: XmlElement): void {
    const raw = el.attrs['clip-path'];
    if (raw === undefined || raw === 'none') {
      return;
    }
    const reference = /^url\(\s*#([^)\s]+)\s*\)/.exec(raw);
    const clip = reference === null ? undefined : this.#clips.get(reference[1] as string);
    if (clip === undefined) {
      this.skipped += 1;
      return;
    }
    const parts: string[] = [];
    for (const child of clip.children) {
      if (isElement(child)) {
        const segments = this.#shape(child);
        if (segments !== null) {
          parts.push(this.#path(segments, this.#matrix(child)));
        }
      }
    }
    this.out.push(parts.length === 0 ? '0 0 0 0 re' : parts.join('\n'), 'W n');
  }

  /** The geometry of a basic shape, `null` when the element is not one or draws nothing. */
  #shape(el: XmlElement): Segment[] | null {
    switch (el.tag) {
      case 'path': {
        const parsed = parsePath(el.attrs['d'] ?? '');
        if (!parsed.valid) {
          this.skipped += 1;
        }
        return parsed.segments.length === 0 ? null : [...parsed.segments];
      }
      case 'rect': {
        const width = this.#number(el, 'width', 0);
        const height = this.#number(el, 'height', 0);
        const rxRaw = parseLength(el.attrs['rx']);
        const ryRaw = parseLength(el.attrs['ry']);
        const rx = rxRaw ?? ryRaw ?? 0;
        const ry = ryRaw ?? rxRaw ?? 0;
        return width > 0 && height > 0 ? rectSegments(this.#number(el, 'x', 0), this.#number(el, 'y', 0), width, height, rx, ry) : null;
      }
      case 'circle': {
        const r = this.#number(el, 'r', 0);
        return r > 0 ? ellipseSegments(this.#number(el, 'cx', 0), this.#number(el, 'cy', 0), r, r) : null;
      }
      case 'ellipse': {
        const rx = this.#number(el, 'rx', 0);
        const ry = this.#number(el, 'ry', 0);
        return rx > 0 && ry > 0 ? ellipseSegments(this.#number(el, 'cx', 0), this.#number(el, 'cy', 0), rx, ry) : null;
      }
      case 'line':
        return [
          { op: 'M', x: this.#number(el, 'x1', 0), y: this.#number(el, 'y1', 0) },
          { op: 'L', x: this.#number(el, 'x2', 0), y: this.#number(el, 'y2', 0) },
        ];
      case 'polyline':
      case 'polygon': {
        const points = parseNumbers(el.attrs['points'] ?? '');
        if (points === null) {
          this.skipped += 1;
          return null;
        }
        const segments = pointsSegments(points, el.tag === 'polygon');
        return segments.length === 0 ? null : segments;
      }
      default:
        return null;
    }
  }

  #gradient(id: string): Gradient | null {
    const el = this.#gradients.get(id);
    if (el === undefined) {
      return null;
    }
    if (el.attrs['gradientTransform'] !== undefined) {
      this.skipped += 1;
    }
    const stops: { offset: number; r: number; g: number; b: number }[] = [];
    for (const child of el.children) {
      if (isElement(child) && child.tag === 'stop') {
        const color = parsePaint(this.#prop(child, 'stop-color') ?? 'black');
        if (color.kind === 'color') {
          const previous = stops[stops.length - 1]?.offset ?? 0;
          stops.push({ offset: Math.max(previous, this.#unit(child, 'offset', 0)), r: color.r, g: color.g, b: color.b });
        }
      }
    }
    if (stops.length === 0) {
      return null;
    }
    const boundingBox = el.attrs['gradientUnits'] !== 'userSpaceOnUse';
    return {
      x1: this.#unit2(el, 'x1', 0),
      y1: this.#unit2(el, 'y1', 0),
      x2: this.#unit2(el, 'x2', 1),
      y2: this.#unit2(el, 'y2', 0),
      boundingBox,
      stops,
    };
  }

  /** A gradient coordinate: a number, or a percentage as a fraction. */
  #unit2(el: XmlElement, name: string, fallback: number): number {
    const raw = el.attrs[name];
    const value = raw === undefined ? NaN : raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
    return Number.isFinite(value) ? value : fallback;
  }

  #fillOf(style: Style): Solid | Shaded | null {
    const alpha = style.fillOpacity * style.opacity;
    const paint = style.fill;
    if (paint.kind === 'color') {
      return paint.a * alpha > 0 ? { kind: 'solid', r: paint.r, g: paint.g, b: paint.b, alpha: paint.a * alpha } : null;
    }
    if (paint.kind === 'ref') {
      const gradient = this.#gradient(paint.id);
      if (gradient !== null) {
        return alpha > 0 ? { kind: 'gradient', gradient, alpha } : null;
      }
    }
    if (paint.kind !== 'none') {
      this.skipped += 1;
    }
    return null;
  }

  #strokeOf(style: Style): Solid | null {
    const paint = style.stroke;
    if (paint.kind === 'color') {
      const alpha = paint.a * style.strokeOpacity * style.opacity;
      return alpha > 0 && style.strokeWidth > 0 ? { kind: 'solid', r: paint.r, g: paint.g, b: paint.b, alpha } : null;
    }
    if (paint.kind !== 'none') {
      this.skipped += 1;
    }
    return null;
  }

  #strokeParameters(style: Style): string {
    const dash = style.dash.length === 0 ? '[] 0 d' : `[${style.dash.map(pdfNumber).join(' ')}] 0 d`;
    return `${pdfNumber(style.strokeWidth)} w ${style.cap} J ${style.join} j\n${dash}`;
  }

  #alpha(fill: number, stroke: number): void {
    if (fill < 1 || stroke < 1) {
      this.out.push(`/${this.#alphas.name(fill, stroke)} gs`);
    }
  }

  #color(fill: Solid, stroke: boolean): string {
    return `${rgb(fill.r, fill.g, fill.b)} ${stroke ? 'RG' : 'rg'}`;
  }

  /** The colors of a gradient painted as strips over the box of the shape, clipped by the path already in force. */
  #strips(gradient: Gradient, segments: readonly Segment[]): void {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const segment of segments) {
      if (segment.op === 'C') {
        xs.push(segment.x1, segment.x2, segment.x);
        ys.push(segment.y1, segment.y2, segment.y);
      } else if (segment.op !== 'Z') {
        xs.push(segment.x);
        ys.push(segment.y);
      }
    }
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const width = Math.max(...xs) - left;
    const height = Math.max(...ys) - top;
    if (gradient.boundingBox && (width <= 0 || height <= 0)) {
      this.skipped += 1;
      return;
    }
    const { x1, y1, x2, y2, stops } = gradient;
    const length = Math.hypot(x2 - x1, y2 - y1);
    const last = stops[stops.length - 1] as Gradient['stops'][number];
    this.out.push('q');
    if (gradient.boundingBox) {
      this.out.push(`${pdfNumber(width)} 0 0 ${pdfNumber(height)} ${pdfNumber(left)} ${pdfNumber(top)} cm`);
    }
    if (length < 1e-9) {
      this.out.push(`${rgb(last.r, last.g, last.b)} rg`, `${pdfNumber(left - 1)} ${pdfNumber(top - 1)} ${pdfNumber(width + 2)} ${pdfNumber(height + 2)} re f`);
    } else {
      const extent = gradient.boundingBox ? 2 : 4 * (width + height + Math.abs(x1) + Math.abs(y1) + Math.abs(x2) + Math.abs(y2) + Math.abs(left) + Math.abs(top)) + 1;
      const pad = extent / length;
      const nx = (-(y2 - y1) / length) * extent;
      const ny = ((x2 - x1) / length) * extent;
      for (let index = 0; index < GRADIENT_STRIPS; index += 1) {
        const from = index === 0 ? -pad : index / GRADIENT_STRIPS;
        const to = index === GRADIENT_STRIPS - 1 ? 1 + pad : (index + 1.5) / GRADIENT_STRIPS;
        const color = this.#stopColor(stops, (index + 0.5) / GRADIENT_STRIPS);
        const ax = x1 + from * (x2 - x1);
        const ay = y1 + from * (y2 - y1);
        const bx = x1 + to * (x2 - x1);
        const by = y1 + to * (y2 - y1);
        this.out.push(
          `${rgb(color[0], color[1], color[2])} rg`,
          `${pdfNumber(ax + nx)} ${pdfNumber(ay + ny)} m ${pdfNumber(bx + nx)} ${pdfNumber(by + ny)} l ${pdfNumber(bx - nx)} ${pdfNumber(by - ny)} l ${pdfNumber(ax - nx)} ${pdfNumber(ay - ny)} l f`,
        );
      }
    }
    this.out.push('Q');
  }

  #stopColor(stops: Gradient['stops'], t: number): [number, number, number] {
    const first = stops[0] as Gradient['stops'][number];
    if (t <= first.offset) {
      return [first.r, first.g, first.b];
    }
    for (let index = 1; index < stops.length; index += 1) {
      const next = stops[index] as Gradient['stops'][number];
      if (t <= next.offset) {
        const previous = stops[index - 1] as Gradient['stops'][number];
        const span = next.offset - previous.offset;
        const k = (t - previous.offset) / span;
        return [previous.r + (next.r - previous.r) * k, previous.g + (next.g - previous.g) * k, previous.b + (next.b - previous.b) * k];
      }
    }
    const last = stops[stops.length - 1] as Gradient['stops'][number];
    return [last.r, last.g, last.b];
  }

  #drawShape(el: XmlElement, style: Style): void {
    const segments = this.#shape(el);
    if (segments === null) {
      return;
    }
    const fill = el.tag === 'line' ? null : this.#fillOf(style);
    const stroke = this.#strokeOf(style);
    if (fill === null && stroke === null) {
      return;
    }
    const matrix = this.#matrix(el);
    this.out.push('q');
    if (matrix !== IDENTITY) {
      this.out.push(`${matrix.map(pdfNumber).join(' ')} cm`);
    }
    this.#clip(el);
    this.#alpha(fill?.alpha ?? 1, stroke?.alpha ?? 1);
    const path = this.#path(segments);
    const rule = style.evenOdd ? '*' : '';
    if (fill?.kind === 'gradient') {
      this.out.push(path, `W${rule} n`);
      this.#strips(fill.gradient, segments);
      if (stroke !== null) {
        this.out.push(this.#color(stroke, true), this.#strokeParameters(style), path, 'S');
      }
    } else {
      if (fill !== null) {
        this.out.push(this.#color(fill, false));
      }
      if (stroke !== null) {
        this.out.push(this.#color(stroke, true), this.#strokeParameters(style));
      }
      const operator = fill !== null && stroke !== null ? `B${rule}` : fill !== null ? `f${rule}` : 'S';
      this.out.push(path, operator);
    }
    this.out.push('Q');
  }

  /** One run of text at a position; returns its advance. */
  #run(text: string, x: number, y: number, baseline: string | undefined, style: Style): number {
    const font = style.bold ? 'bold' : 'regular';
    const width = textWidth(text, font, style.fontSize);
    const fill = this.#fillOf(style);
    if (fill === null || fill.kind !== 'solid') {
      this.skipped += fill === null ? 0 : 1;
      return width;
    }
    const shift = BASELINE_SHIFT[baseline ?? ''] ?? 0;
    const left = style.anchor === 'middle' ? x - width / 2 : style.anchor === 'end' ? x - width : x;
    this.#alpha(fill.alpha, 1);
    this.out.push(
      'BT',
      `/${PDF_FONT_RESOURCE[font]} ${pdfNumber(style.fontSize)} Tf`,
      this.#color(fill, false),
      `1 0 0 -1 ${pdfNumber(left)} ${pdfNumber(y + shift * style.fontSize)} Tm`,
      `${pdfString(text)} Tj`,
      'ET',
    );
    return width;
  }

  #drawText(el: XmlElement, style: Style): void {
    const matrix = this.#matrix(el);
    this.out.push('q');
    if (matrix !== IDENTITY) {
      this.out.push(`${matrix.map(pdfNumber).join(' ')} cm`);
    }
    this.#clip(el);
    let penX = this.#number(el, 'x', 0);
    let penY = this.#number(el, 'y', 0);
    const baseline = this.#prop(el, 'dominant-baseline');
    const clean = (text: string): string => text.replace(/\s+/g, ' ');
    const only = el.children.length === 1;
    for (const child of el.children) {
      if (typeof child === 'string') {
        const text = only ? clean(child).trim() : clean(child);
        if (text.trim() !== '') {
          penX += this.#run(text, penX, penY, baseline, style);
        }
      } else if (child.tag === 'tspan') {
        const childStyle = this.#style(child, style);
        const x = parseLength(child.attrs['x']) ?? penX + this.#number(child, 'dx', 0);
        const y = parseLength(child.attrs['y']) ?? penY + this.#number(child, 'dy', 0);
        const text = clean(textContent(child)).trim();
        penX = x;
        penY = y;
        if (text !== '') {
          penX += this.#run(text, x, y, this.#prop(child, 'dominant-baseline') ?? baseline, childStyle);
        }
      } else {
        this.skipped += 1;
      }
    }
    this.out.push('Q');
  }

  walk(el: XmlElement, parent: Style): void {
    const style = this.#style(el, parent);
    switch (el.tag) {
      case 'svg':
      case 'g': {
        const matrix = this.#matrix(el);
        this.out.push('q');
        if (matrix !== IDENTITY) {
          this.out.push(`${matrix.map(pdfNumber).join(' ')} cm`);
        }
        this.#clip(el);
        for (const child of el.children) {
          if (isElement(child)) {
            this.walk(child, style);
          }
        }
        this.out.push('Q');
        break;
      }
      case 'path':
      case 'rect':
      case 'circle':
      case 'ellipse':
      case 'line':
      case 'polyline':
      case 'polygon':
        this.#drawShape(el, style);
        break;
      case 'text':
        this.#drawText(el, style);
        break;
      case 'defs':
      case 'clipPath':
      case 'linearGradient':
      case 'style':
      case 'title':
      case 'desc':
      case 'metadata':
        break;
      default:
        this.skipped += 1;
    }
  }
}

/**
 * Translates the SVG that ECharts writes in server side rendering into the operators of a PDF content stream, as vectors: paths
 * (with arcs, quadratics and shorthands as Béziers), basic shapes, text in Helvetica, solid colors and opacities, dashes, caps and
 * joins, nested transforms, clip paths and linear gradients (painted as strips). The SVG has the y axis down: the result flips it
 * into the box. What the translation does not support (radial gradients, images, filters, unknown elements) is left out and counted,
 * never an error.
 *
 * @param svg The SVG document; its size or `viewBox` is scaled to the box.
 * @param placement The box on the page.
 * @param alphas The opacity states of the document, to which the drawing adds its own.
 * @returns The operators and how many things were left out.
 * @throws XmlParseError When the document is malformed or over a limit.
 * @throws Error When the root is not an `svg` element or it has no size.
 */
export function svgToPdf(svg: string, placement: SvgPlacement, alphas: AlphaStates): SvgPdfResult {
  const root = parseXml(svg);
  if (root.tag !== 'svg') {
    throw new Error('The document is not an SVG');
  }
  const viewBox = parseNumbers(root.attrs['viewBox'] ?? '');
  const box =
    viewBox !== null && viewBox.length === 4
      ? { x: viewBox[0] as number, y: viewBox[1] as number, width: viewBox[2] as number, height: viewBox[3] as number }
      : { x: 0, y: 0, width: parseLength(root.attrs['width']) ?? 0, height: parseLength(root.attrs['height']) ?? 0 };
  if (!(box.width > 0 && box.height > 0)) {
    throw new Error('The SVG has no size');
  }
  const translator = new Translator(alphas);
  translator.collect(root);
  const scaleX = placement.width / box.width;
  const scaleY = placement.height / box.height;
  translator.out.push(
    'q',
    `${pdfNumber(placement.x)} ${pdfNumber(placement.y)} ${pdfNumber(placement.width)} ${pdfNumber(placement.height)} re W n`,
    `${pdfNumber(scaleX)} 0 0 ${pdfNumber(-scaleY)} ${pdfNumber(placement.x - box.x * scaleX)} ${pdfNumber(placement.y + placement.height + box.y * scaleY)} cm`,
  );
  translator.walk(root, ROOT_STYLE);
  translator.out.push('Q');
  return { content: translator.out.join('\n'), skipped: translator.skipped };
}
