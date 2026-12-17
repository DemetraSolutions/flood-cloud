import { tryEncodeQr } from './qr-encoder';

/** Light modules around the symbol, as the standard requires. */
export const QUIET_ZONE = 4;

/** The drawing of a QR Code: one path of rectangles and the side of the square it is drawn in. */
export interface QrDrawing {
  /** The `d` attribute of the single path that holds every dark module. */
  readonly path: string;
  /** Side of the drawing in modules, quiet zone included. */
  readonly side: number;
}

/**
 * The drawing of a QR Code: the dark modules as one path (one rectangle per run of dark modules in
 * a row) inside a quiet zone of four modules.
 *
 * @param value The text to encode (UTF-8).
 * @returns The drawing, or `null` when the text does not fit in the largest symbol.
 */
export function qrDrawing(value: string): QrDrawing | null {
  const symbol = tryEncodeQr(value);
  if (symbol === null) {
    return null;
  }
  const path = symbol.modules
    .flatMap((row, y) =>
      darkRuns(row).map(
        ([x, length]) => `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${length}v1h-${length}z`,
      ),
    )
    .join('');
  return { path, side: symbol.modules.length + 2 * QUIET_ZONE };
}

/**
 * A QR Code as a standalone SVG file (white background, black modules), built from the matrix:
 * nothing is read from the page and nothing but numbers and the fixed markup goes in.
 *
 * @param value The text to encode (UTF-8).
 * @returns The text of the SVG file, or `null` when the text does not fit.
 */
export function qrSvgMarkup(value: string): string | null {
  const drawing = qrDrawing(value);
  if (drawing === null) {
    return null;
  }
  const { path, side } = drawing;
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="${side * 8}" height="${side * 8}" shape-rendering="crispEdges">` +
    `<rect width="${side}" height="${side}" fill="#fff"/>` +
    `<path d="${path}" fill="#000"/></svg>\n`
  );
}

/** Runs of dark modules in a row as `[first column, length]` pairs. */
function darkRuns(row: readonly boolean[]): [number, number][] {
  const runs: [number, number][] = [];
  row.forEach((dark, x) => {
    if (!dark) {
      return;
    }
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] + last[1] === x) {
      last[1]++;
    } else {
      runs.push([x, 1]);
    }
  });
  return runs;
}
