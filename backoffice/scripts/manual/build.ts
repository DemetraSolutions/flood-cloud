/**
 * Build of the in-app user manual.
 *
 * Reads `manual/*.md` (one Markdown file per chapter) and `manual/images/`,
 * validates everything and writes `public/manual/index.json`,
 * `public/manual/<id>.json` and `public/manual/images/*`, which the app loads
 * on demand and draws with Angular templates (the tree is data, never HTML).
 *
 * Accepted Markdown subset: see {@link parseBody} and {@link parseInlines}.
 * Search entry ids (`entries` and `entry:` links) are NOT validated here: the
 * search index is Angular code, so the app specs validate them.
 * @module
 */
import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IMAGE_EXTENSIONS, parseBody } from './blocks.ts';
import { Diagnostics } from './diagnostics.ts';
import { parseFrontMatter } from './front-matter.ts';
import { validateChapters, type ParsedChapter } from './validate.ts';
import { writeManual } from './write.ts';

/** Maximum size of a chapter file. */
export const MAX_FILE_BYTES = 256 * 1024;

/** Maximum number of chapters. */
export const MAX_CHAPTERS = 500;

/** Where to read and where to write. */
export interface BuildOptions {
  /** Folder with the chapter files and `images/`. */
  readonly manualDir: string;
  /** Output folder (replaced on success, untouched on errors). */
  readonly outDir: string;
}

/** Outcome of {@link buildManual}. */
export interface BuildResult {
  /** `file:line: message` lines; empty on success. */
  readonly errors: readonly string[];
  /** Chapters written. */
  readonly chapters: number;
}

/**
 * Builds the manual. All errors are collected; nothing is written if there is any.
 *
 * @param options Input and output folders.
 * @returns The errors, or the number of chapters written.
 * @throws On unexpected I/O failures (anything but a missing folder).
 */
export async function buildManual(options: BuildOptions): Promise<BuildResult> {
  const diag = new Diagnostics();
  const entries = await listDir(options.manualDir);
  if (entries === undefined) {
    diag.report('.', 1, 'the manual folder does not exist');
    return { errors: diag.format(), chapters: 0 };
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'images' && entry.isDirectory()) continue;
    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(entry.name);
    } else {
      diag.report(
        entry.name,
        1,
        'unexpected entry: the manual folder holds only .md chapters and images/',
      );
    }
  }
  if (files.length > MAX_CHAPTERS) {
    diag.report('.', 1, `too many chapters: ${files.length} (maximum ${MAX_CHAPTERS})`);
    return { errors: diag.format(), chapters: 0 };
  }

  const imagesDir = join(options.manualDir, 'images');
  const hasImages = entries.some((entry) => entry.name === 'images' && entry.isDirectory());
  const imageNames = hasImages ? await readImages(imagesDir, diag) : [];
  const imageSet = new Set(imageNames);

  const chapters: ParsedChapter[] = [];
  for (const file of files) {
    const bytes = await readFile(join(options.manualDir, file));
    if (bytes.length > MAX_FILE_BYTES) {
      diag.report(file, 1, `the file is larger than ${MAX_FILE_BYTES / 1024} KiB`);
      continue;
    }
    const lines = bytes.toString('utf8').split(/\r?\n/);
    const { meta, bodyStart } = parseFrontMatter(file, lines, diag);
    if (bodyStart === undefined) continue;
    const body = parseBody(file, lines.slice(bodyStart), bodyStart + 1, imageSet, diag);
    if (meta === undefined) continue;
    if (file !== `${meta.id}.md`) {
      diag.report(file, 1, `the file name must match the chapter id: expected ${meta.id}.md`);
    }
    chapters.push({ file, meta, ...body });
  }
  validateChapters(chapters, diag);
  if (diag.failed) return { errors: diag.format(), chapters: 0 };

  await writeManual(options.outDir, imagesDir, imageNames, chapters);
  return { errors: [], chapters: chapters.length };
}

/** Lists the valid image files (sorted); reports the others. */
async function readImages(dir: string, diag: Diagnostics): Promise<string[]> {
  const found = (await listDir(dir)) as Dirent[];
  const names: string[] = [];
  for (const entry of found) {
    const extension = entry.name.slice(entry.name.lastIndexOf('.') + 1).toLowerCase();
    if (
      !entry.isFile() ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry.name) ||
      !IMAGE_EXTENSIONS.includes(extension)
    ) {
      diag.report(
        `images/${entry.name}`,
        1,
        `not allowed: images are ${IMAGE_EXTENSIONS.join(', ')} files with simple names (no SVG, no folders)`,
      );
    } else {
      names.push(entry.name);
    }
  }
  return names;
}

/** Directory entries sorted by name, or `undefined` if the folder does not exist. */
async function listDir(dir: string): Promise<Dirent[] | undefined> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.sort((a, b) => Number(a.name > b.name) - Number(a.name < b.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** The subset of `process` used by {@link run}, injectable for tests. */
export interface ProcessLike {
  readonly stdout: { write(line: string): unknown };
  readonly stderr: { write(line: string): unknown };
  exit(code: number): void;
}

/**
 * Command-line behaviour: builds, prints the errors or a summary, and exits
 * with code 1 on errors.
 *
 * @param proc Process-like object (usually `process`).
 * @param root The backoffice folder (contains `manual/` and `public/`).
 */
export async function run(proc: ProcessLike, root: string): Promise<void> {
  const result = await buildManual({
    manualDir: join(root, 'manual'),
    outDir: join(root, 'public', 'manual'),
  });
  if (result.errors.length > 0) {
    for (const line of result.errors) proc.stderr.write(`${line}\n`);
    proc.stderr.write(`Manual build failed: ${result.errors.length} error(s)\n`);
    proc.exit(1);
  } else {
    proc.stdout.write(`Manual built: ${result.chapters} chapter(s)\n`);
  }
}
