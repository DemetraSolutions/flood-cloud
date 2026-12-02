import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

// Everything that ends the sessions of a user must end his MCP credentials too: the personal tokens AND the OAuth grants. The services that do it
// take the one revoker (`createMcpCredentialsRevoker`, built once in composition.ts), never a repository: a new kind of credential is then never forgotten by one of them.

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : Promise.resolve(entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []))));
  return nested.flat();
}

describe('the call sites of the revocation of the MCP credentials', () => {
  it('are exactly the known ones, and every one of them is given the revoker of composition.ts, never a repository', async () => {
    const callers: string[] = [];
    for (const file of await filesUnder(SRC)) {
      if (/\bmcpTokens\.(?:revokeAllOfUsers?|deleteAllOfUser)\(/.test(await readFile(file, 'utf8'))) {
        callers.push(relative(SRC, file).split('\\').join('/'));
      }
    }
    assert.deepEqual(callers.sort(), ['modules/auth/auth.service.ts', 'modules/groups/groups.service.ts', 'modules/me/me.service.ts', 'modules/users/users.service.ts'], 'a new place that ends credentials must take McpCredentialsRevoker, and be listed here');
    const composition = await readFile(join(SRC, 'composition.ts'), 'utf8');
    // The four services take it by the name of their dependency...
    assert.equal(composition.match(/\bmcpTokens: mcpCredentials\b/g)?.length, 4);
    // ...and no service is handed one of the repositories under that name (nor by shorthand).
    const withoutReaders = composition.replace(/createStatsRevalidate\(\{[^}]*\}/, '');
    assert.doesNotMatch(withoutReaders, /\bmcpTokens: (?:mcpTokensRepository|oauthGrants)\b/);
    assert.doesNotMatch(composition, /\bmcpTokens(?:,| \})/);
    assert.match(composition, /createMcpCredentialsRevoker\(mcpTokensRepository, oauthGrants\)/);
    // The ones that only read a token (the revalidation of the statistics, the service of the tokens) take the repository on purpose.
    assert.match(composition, /createStatsRevalidate\(\{ sessions, mcpTokens: mcpTokensRepository, oauthGrants,/);
    // The permanent deletion of a whole group (the tool of the purge) goes through the same revoker.
    const purge = await readFile(join(SRC, 'tools/purge-trashed-groups/purge.ts'), 'utf8');
    assert.match(purge, /createMcpCredentialsRevoker\(createMcpTokensRepository\(databases\), createOAuthGrantsRepository\(databases\)\)/);
    assert.match(purge, /mcpCredentials\.deleteAllOfUser\(id, session\)/);
    assert.doesNotMatch(purge, /mcpTokens\.deleteAllOfUser/);
  });
});
