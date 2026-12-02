import { deflateSync } from 'node:zlib';
import type { AlphaState } from './svg-to-pdf.ts';
import { pdfNumber } from './svg-values.ts';

/** One page: the operators of its content stream (ASCII). */
export interface PdfPageSpec {
  readonly content: string;
}

/** Everything {@link writePdf} needs. */
export interface PdfSpec {
  /** Document title (`/Info`). */
  readonly title: string;
  /** Creation date (`/Info`). */
  readonly creationDate: Date;
  /** Size of every page, in points. */
  readonly width: number;
  readonly height: number;
  readonly pages: readonly PdfPageSpec[];
  /** The opacity graphics states the contents use (`/GSn gs`). */
  readonly alphaStates: readonly AlphaState[];
}

/** Object numbers of the fixed objects; the pages follow. */
const CATALOG = 1;
const PAGES = 2;
const FONT_REGULAR = 3;
const FONT_BOLD = 4;
const RESOURCES = 5;
const INFO = 6;
const FIRST_PAGE = 7;

/** `D:YYYYMMDDHHmmSSZ` of an instant, in UTC. */
function pdfDate(date: Date): string {
  const iso = date.toISOString();
  return `D:${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

/** A text string of the document information in UTF-16BE with a byte order mark, as a hexadecimal string. */
function utf16Hex(text: string): string {
  let hex = 'FEFF';
  for (let index = 0; index < text.length; index += 1) {
    hex += text.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0');
  }
  return `<${hex}>`;
}

/**
 * Writes a PDF 1.7 file: a catalog, a flat page tree, two standard fonts (Helvetica and Helvetica-Bold, WinAnsiEncoding, not
 * embedded), one shared resource dictionary with the opacity states, the document information (title, producer, creation date)
 * and one Flate compressed content stream per page; the cross reference table carries the exact byte offset of every object.
 *
 * @param spec Pages and metadata.
 * @returns The bytes of the file.
 */
export function writePdf(spec: PdfSpec): Buffer {
  const header = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const chunks: Buffer[] = [header];
  let length = header.length;
  const offsets: number[] = [];

  const add = (number: number, body: string | Buffer[]): void => {
    offsets[number] = length;
    const parts = typeof body === 'string' ? [Buffer.from(body, 'latin1')] : body;
    const pieces = [Buffer.from(`${number} 0 obj\n`, 'latin1'), ...parts, Buffer.from('\nendobj\n', 'latin1')];
    for (const piece of pieces) {
      chunks.push(piece);
      length += piece.length;
    }
  };

  const pageNumber = (index: number): number => FIRST_PAGE + index * 2;
  const kids = spec.pages.map((_page, index) => `${pageNumber(index)} 0 R`).join(' ');
  const graphicStates = spec.alphaStates
    .map((state) => `/${state.name} << /Type /ExtGState /ca ${pdfNumber(state.fill)} /CA ${pdfNumber(state.stroke)} >>`)
    .join(' ');

  add(CATALOG, `<< /Type /Catalog /Pages ${PAGES} 0 R >>`);
  add(PAGES, `<< /Type /Pages /Kids [${kids}] /Count ${spec.pages.length} >>`);
  add(FONT_REGULAR, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add(FONT_BOLD, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  add(
    RESOURCES,
    `<< /Font << /F1 ${FONT_REGULAR} 0 R /F2 ${FONT_BOLD} 0 R >>${graphicStates === '' ? '' : ` /ExtGState << ${graphicStates} >>`} >>`,
  );
  add(INFO, `<< /Title ${utf16Hex(spec.title)} /Producer (Flood Cloud) /CreationDate (${pdfDate(spec.creationDate)}) >>`);
  const mediaBox = `[0 0 ${pdfNumber(spec.width)} ${pdfNumber(spec.height)}]`;
  spec.pages.forEach((page, index) => {
    const content = pageNumber(index) + 1;
    add(
      pageNumber(index),
      `<< /Type /Page /Parent ${PAGES} 0 R /MediaBox ${mediaBox} /Resources ${RESOURCES} 0 R /Contents ${content} 0 R >>`,
    );
    const stream = deflateSync(Buffer.from(page.content, 'latin1'));
    add(content, [
      Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      stream,
      Buffer.from('\nendstream', 'latin1'),
    ]);
  });

  const size = FIRST_PAGE + spec.pages.length * 2;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let number = 1; number < size; number += 1) {
    table += `${String(offsets[number]).padStart(10, '0')} 00000 n \n`;
  }
  table += `trailer\n<< /Size ${size} /Root ${CATALOG} 0 R /Info ${INFO} 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  chunks.push(Buffer.from(table, 'latin1'));
  return Buffer.concat(chunks);
}
