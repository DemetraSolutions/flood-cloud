import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The folder of the backoffice application sources, as the monorepo has it next to this service. */
export const BACKOFFICE_APP = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../../backoffice/src/app');

/** Whether the backoffice sources are there (the service can be built from its own folder alone). */
export const HAS_BACKOFFICE_APP = existsSync(BACKOFFICE_APP);

/** A reference to a guide found in a source of the backoffice. */
export interface GuideReference {
  /** The file, relative to the application folder. */
  readonly file: string;
  /** The guide id written there. */
  readonly id: string;
}

/**
 * The guide ids a source file refers to: `guide: '<id>'` in TypeScript and `guide="<id>"` in a template.
 *
 * @param text The content of the file.
 * @returns The ids, in order of appearance.
 */
export function guideIdsIn(text: string): string[] {
  return [...text.matchAll(/\bguide:\s*'([^']*)'/g), ...text.matchAll(/\bguide="([^"]*)"/g)].map((match) => match[1] as string);
}

/**
 * Every reference to a guide in the sources of the backoffice (TypeScript and templates, not the specs).
 *
 * @returns The references.
 */
export function backofficeGuideReferences(): GuideReference[] {
  const found: GuideReference[] = [];
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (/\.(ts|html)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')) {
        for (const id of guideIdsIn(readFileSync(path, 'utf8'))) {
          found.push({ file: path.slice(BACKOFFICE_APP.length + 1), id });
        }
      }
    }
  };
  walk(BACKOFFICE_APP);
  return found;
}
