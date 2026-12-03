import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const SRC = new URL('../../src/', import.meta.url).pathname;

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : [];
  });
}

test('only the CRM module builds CRM paths; the token and the server only check the prefix, and nothing else imports the CRM', () => {
  const files = sources(SRC).map((path) => ({ path: path.slice(SRC.length), text: readFileSync(path, 'utf8') }));
  const mentions = (pattern: RegExp): string[] => files.filter((file) => pattern.test(file.text)).map((file) => file.path).sort();
  // the paths of the CRM
  assert.ok(mentions(/\/crm\//).every((path) => ['auth/internal-token.ts', 'crm/route.ts', 'crm/schema.ts', 'http/server.ts', 'routes.ts'].includes(path)));
  assert.ok(mentions(/CRM_ROUTE_PREFIX/).every((path) => ['auth/internal-token.ts', 'crm/paths.ts', 'crm/route.ts', 'http/server.ts'].includes(path)));
  // nothing outside the CRM imports from it but the composition of the routes
  const importers = mentions(/from '(\.\.?\/)+crm\//).filter((path) => !path.startsWith('crm/'));
  assert.deepEqual(importers, ['routes.ts']);
});
