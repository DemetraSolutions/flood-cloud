import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { COLLECTIONS } from '../../src/db/collections.ts';
import { ensureIndexes } from '../../src/db/indexes.ts';
import { createOAuthGrantsRepository } from '../../src/modules/mcp-oauth/oauth-grants.repository.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';

const USER_ID = fixtureId('user', 5);
const NOW = Date.parse('2026-12-01T10:00:00.000Z');

describe('the repository of the grants on its own', () => {
  it('writes without a session when it is given none, and does not mistake another duplicate key for a taken place', async () => {
    const ctx = await openTestDatabases();
    try {
      await ensureIndexes(ctx.databases, COLLECTIONS);
      const repository = createOAuthGrantsRepository(ctx.databases);
      const base = { userId: USER_ID, clientId: 'c', clientName: 'n', redirectUri: 'u', codeChallenge: 'x', resource: 'r', scope: 's', createdAt: new Date(NOW), expiresAt: new Date(NOW + 86_400_000), codeExpiresAt: new Date(NOW + 60_000), createdBySessionId: new ObjectId(), credentialFingerprint: 'f' };
      assert.notEqual(await repository.create({ ...base, codeHash: 'same' }), null);
      await assert.rejects(repository.create({ ...base, codeHash: 'same' }), (error) => (error as { code?: number }).code === 11000);
      assert.equal(await repository.revokeAllOfUser(USER_ID, 'x', new Date(NOW)), 1);
      assert.equal(await repository.deleteAllOfUser(USER_ID), 1);
      assert.equal(await repository.findByCodeHash('same'), null);
      assert.equal(await repository.findById(new ObjectId()), null);
    } finally {
      await ctx.cleanup();
    }
  });
});
