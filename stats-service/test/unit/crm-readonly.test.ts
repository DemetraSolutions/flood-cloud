import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..', 'src');

/** Every source file under a folder. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(folder, entry.name)) : entry.name.endsWith('.ts') ? [join(folder, entry.name)] : []));
}

/** Source without comments and string literals' content kept (the write calls and stages are code, not prose). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the service only reads: no write call and no write stage anywhere in the source', () => {
  const writes = /\.(insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|bulkWrite|replaceOne|findOneAndUpdate|findOneAndDelete|findOneAndReplace|createIndex|createIndexes|dropIndex|drop|renameCollection)\s*\(|\$out\b|\$merge\b/;
  const found = sources(ROOT).filter((file) => writes.test(code(readFileSync(file, 'utf8'))));
  assert.deepEqual(found, []);
  assert.ok(sources(ROOT).length > 20);
});

test('crm_customer_tags is read from one file only', () => {
  const users = sources(ROOT).filter((file) => readFileSync(file, 'utf8').includes("'crm_customer_tags'"));
  assert.deepEqual(users.map((file) => file.slice(ROOT.length + 1)), ['crm/tag-store.ts']);
});
