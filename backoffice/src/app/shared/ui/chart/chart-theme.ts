import { ChartTheme } from './chart.types';

/** Number of series colors the themes define (`--chart-1` … `--chart-6`). */
export const CHART_PALETTE_SIZE = 6;

/** Colors used when a token is not defined (a page without the stylesheet, a test). */
const FALLBACK = {
  text: '#1a1f29',
  textMuted: '#4a5160',
  border: '#d9dde4',
  surface: '#ffffff',
  heatHigh: '#2457c5',
  heatLow: '#e3ebfb',
  good: '#2e7d4f',
  bad: '#b03a2f',
  fontFamily: 'sans-serif',
  palette: ['#2457c5', '#b8651b', '#2e7d4f', '#b03a8f', '#1f7f8a', '#a8452f'],
} as const;

/**
 * A CSS color as `rgb(r, g, b)`. The design tokens are in OKLCH, which the chart library cannot
 * parse (it lifts and blends colors itself), so the browser converts: the color is painted on a
 * one-pixel canvas and read back (an alpha below 1 is kept as `rgba`). A value that is already hex or `rgb`/`hsl` is returned as it is,
 * and so is any value when there is no 2D canvas.
 *
 * @param css The color, as `getComputedStyle` reports a custom property.
 * @param doc Document that creates the canvas.
 */
export function resolveColor(css: string, doc: Document): string {
  if (/^(#|rgb|hsl)/i.test(css)) {
    return css;
  }
  const context = doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) {
    return css;
  }
  context.fillStyle = '#000000';
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  if (alpha === 255) {
    return `rgb(${red}, ${green}, ${blue})`;
  }
  // A translucent token (the glass borders) keeps its alpha: dropping it would paint a solid line.
  return `rgba(${red}, ${green}, ${blue}, ${Math.round((alpha / 255) * 100) / 100})`;
}

/**
 * Reads the colors of the chart from the design tokens in force on an element (so the theme, light
 * or dark, that applies to it): text, borders, surface, the sequential scale of the heat maps, the colors of a good and a bad change and
 * the series palette `--chart-1` … `--chart-6`.
 *
 * @param host Element whose computed style carries the tokens.
 */
export function readChartTheme(host: HTMLElement): ChartTheme {
  const doc = host.ownerDocument;
  const style = getComputedStyle(host);
  const token = (name: string, fallback: string): string => {
    const value = style.getPropertyValue(name).trim();
    return value === '' ? fallback : resolveColor(value, doc);
  };
  return {
    text: token('--color-text', FALLBACK.text),
    textMuted: token('--color-text-muted', FALLBACK.textMuted),
    border: token('--color-border', FALLBACK.border),
    surface: token('--color-surface', FALLBACK.surface),
    heatHigh: token('--color-primary', FALLBACK.heatHigh),
    heatLow: token('--color-primary-soft', FALLBACK.heatLow),
    good: token('--color-success', FALLBACK.good),
    bad: token('--color-danger', FALLBACK.bad),
    palette: FALLBACK.palette.map((fallback, index) => token(`--chart-${index + 1}`, fallback)),
    fontFamily: style.getPropertyValue('font-family').trim() || FALLBACK.fontFamily,
  };
}
