/**
 * Build step that writes the precompressed variants (`.br`, `.gz`) the static
 * server looks for next to each text asset of the Angular build.
 * @module
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

/** Extensions worth compressing: text formats only (images and fonts are compressed already). */
export const COMPRESSIBLE_EXTENSIONS: ReadonlySet<string> = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest']);

/** Files smaller than this many bytes are left alone: the saving would not pay for the extra header. */
export const MIN_COMPRESSIBLE_BYTES = 1024;

/** What {@link precompress} did. */
export interface PrecompressReport {
  /** Text assets read. */
  readonly files: number;
  /** Variants written (at most two per file). */
  readonly variants: number;
  /** Total size of the files read, in bytes. */
  readonly originalBytes: number;
  /** Total size of the Brotli variants written, in bytes. */
  readonly brotliBytes: number;
}

/**
 * Writes `<file>.br` (Brotli, maximum quality) and `<file>.gz` (gzip, level 9)
 * next to every text asset under a directory, recursively. A variant is
 * written only when it is smaller than the file; symbolic links are not
 * followed and files that are already variants are skipped, so running it
 * twice gives the same result.
 *
 * @param root Directory of the build (`dist/backoffice/browser`).
 * @returns Counters of the work done.
 * @throws If the directory or one of its files cannot be read or written.
 *
 * @example
 * const report = await precompress('dist/backoffice/browser');
 */
export async function precompress(root: string): Promise<PrecompressReport> {
  let files = 0;
  let variants = 0;
  let originalBytes = 0;
  let brotliBytes = 0;
  const pending = [root];
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      if (!entry.isFile() || !COMPRESSIBLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        continue;
      }
      const content = await readFile(path);
      if (content.length < MIN_COMPRESSIBLE_BYTES) {
        continue;
      }
      files += 1;
      originalBytes += content.length;
      const br = await brotli(content, { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: content.length } });
      if (br.length < content.length) {
        await writeFile(`${path}.br`, br);
        variants += 1;
        brotliBytes += br.length;
      }
      const zipped = await gz(content, { level: constants.Z_BEST_COMPRESSION });
      if (zipped.length < content.length) {
        await writeFile(`${path}.gz`, zipped);
        variants += 1;
      }
    }
  }
  return { files, variants, originalBytes, brotliBytes };
}
