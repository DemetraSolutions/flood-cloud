import { PassThrough } from 'node:stream';
import type { Response } from 'express';
import { readXlsxSheets } from '../../src/shared/xlsx/reader.ts';
import type { CellValue } from '../../src/shared/xlsx/reader.ts';

/** A response that collects the bytes it is sent, with the status and the headers. */
export interface SinkResponse {
  readonly res: Response;
  readonly status: number[];
  readonly headers: Record<string, string>;
  /** The bytes written so far. */
  bytes(): Buffer;
}

/**
 * A response for the tests of the exports: `locals` are merged in, every byte written is kept.
 *
 * @param locals What the controller reads from `res.locals` (the principal, the access, the validated input).
 */
export function sinkResponse(locals: Record<string, unknown> = {}): SinkResponse {
  const sink = new PassThrough();
  const status: number[] = [];
  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  sink.on('data', (chunk: Buffer) => chunks.push(chunk));
  const res = Object.assign(sink, { locals, status: (code: number) => (status.push(code), sink), setHeader: (name: string, value: string) => (headers[name] = value) }) as unknown as Response;
  return { res, status, headers, bytes: () => Buffer.concat(chunks) };
}

/** The rows of the worksheets of an XLSX file, by name: header first, each cell as the file holds it (empty text is `null`). */
export function sheetsOf(file: Buffer, names: readonly string[]): Record<string, readonly (readonly CellValue[])[]> {
  const found = readXlsxSheets(file, names);
  return Object.fromEntries(names.map((name) => [name, found.get(name)!.rows.map((row) => row.cells)]));
}
