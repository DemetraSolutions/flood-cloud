import { readdirSync, readFileSync } from 'node:fs';

/** Flattens the dictionary into `KEY.PATH -> text`. */
function flatten(node: Record<string, unknown>, prefix = ''): Record<string, string> {
  return Object.entries(node).reduce<Record<string, string>>((all, [key, value]) => {
    if (typeof value === 'object' && value !== null) {
      return { ...all, ...flatten(value as Record<string, unknown>, `${prefix}${key}.`) };
    }
    return { ...all, [`${prefix}${key}`]: String(value) };
  }, {});
}

describe('texts of the warehouse', () => {
  it('has no placeholder left open in a text a template shows without parameters', () => {
    const dictionary = flatten(JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')) as Record<string, unknown>);
    const folder = `${process.cwd()}/src/app/features/warehouse`;
    const open: string[] = [];
    for (const file of readdirSync(folder, { withFileTypes: true, recursive: true }).map((entry) => entry.name).filter((name) => name.endsWith('.html'))) {
      const html = readFileSync(`${folder}/${file}`, 'utf8');
      for (const match of html.matchAll(/'(WAREHOUSE\.[A-Z0-9_.]+)' \| t(?!\s*:)/g)) {
        if (/\{\w+\}/.test(dictionary[match[1]] ?? '')) {
          open.push(`${file}: ${match[1]}`);
        }
      }
    }
    expect(open).toEqual([]);
  });
});
