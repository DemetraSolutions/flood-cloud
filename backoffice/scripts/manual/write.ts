/**
 * Deterministic output of the built manual: `index.json`, one JSON file per
 * chapter, `search.json` (the corpus of the global search) and the copied images.
 * @module
 */
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ManualChapter,
  ManualChapterMeta,
  ManualIndex,
} from '../../src/app/features/manual/manual.types.ts';
import { buildSearchCorpus } from './search.ts';
import type { ParsedChapter } from './validate.ts';

/**
 * Builds the manual index: chapters sorted by `order` then `id`.
 *
 * @param chapters Validated chapters.
 * @returns The index.
 */
export function buildIndex(chapters: readonly ParsedChapter[]): ManualIndex {
  const metas: ManualChapterMeta[] = chapters.map(({ meta, sections }) => ({
    id: meta.id,
    title: meta.title,
    order: meta.order,
    ...(meta.parent === undefined ? {} : { parent: meta.parent }),
    entries: meta.entries,
    sections,
  }));
  metas.sort((a, b) => a.order - b.order || Number(a.id > b.id) - Number(a.id < b.id));
  return { chapters: metas };
}

/**
 * Writes the manual to `outDir`, replacing whatever was there.
 *
 * @param outDir Output folder (generated, ignored by git).
 * @param imagesDir Source folder of the images.
 * @param imageNames File names to copy from `imagesDir`.
 * @param chapters Validated chapters.
 */
export async function writeManual(
  outDir: string,
  imagesDir: string,
  imageNames: readonly string[],
  chapters: readonly ParsedChapter[],
): Promise<void> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'images'), { recursive: true });
  await writeFile(join(outDir, 'index.json'), toJson(buildIndex(chapters)));
  const ordered = [...chapters].sort(
    (a, b) =>
      a.meta.order - b.meta.order || Number(a.meta.id > b.meta.id) - Number(a.meta.id < b.meta.id),
  );
  // Compact: the corpus is read by every user who opens the search, so it is kept small.
  await writeFile(join(outDir, 'search.json'), `${JSON.stringify(buildSearchCorpus(ordered))}\n`);
  for (const { meta, blocks } of chapters) {
    const chapter: ManualChapter = {
      id: meta.id,
      title: meta.title,
      entries: meta.entries,
      blocks,
    };
    await writeFile(join(outDir, `${meta.id}.json`), toJson(chapter));
  }
  for (const name of imageNames) {
    await copyFile(join(imagesDir, name), join(outDir, 'images', name));
  }
}

function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
