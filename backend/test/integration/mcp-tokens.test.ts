import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MongoServerError, ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { startMcpWorld } from '../helpers/mcp.ts';
import type { McpWorld } from '../helpers/mcp.ts';
import { createUsersRepository } from '../../src/modules/users/users.repository.ts';
import { createMcpTokensRepository } from '../../src/modules/mcp-tokens/mcp-tokens.repository.ts';
import { MAX_MCP_TOKENS_PER_USER } from '../../src/db/mcp-tokens-schema.ts';

const DAY = 86_400_000;
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const code = (reply: { body: any }): string | undefined => reply.body?.error?.code;

let w: McpWorld;
before(async () => {
  w = await startMcpWorld();
});
after(async () => {
  await w.close();
});

describe('POST /v1/me/mcp-tokens', () => {
  it('creates a token for a group administrator: 201, the secret once, only its hash stored, no-store, an event without the secret', async () => {
    const user = await w.newUser();
    const before = Date.now();
    const created = await w.create(user.id, { name: '  Claude desktop  ' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.headers.get('cache-control'), 'no-store');
    const data = created.body.data;
    assert.match(data.token, /^fc_mcp_[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(Object.keys(data).sort(), ['createdAt', 'customerTrends', 'expiresAt', 'id', 'lastUsedAt', 'name', 'prefix', 'token']);
    assert.equal(data.name, 'Claude desktop');
    assert.equal(data.prefix, data.token.slice(0, 11));
    assert.equal(data.lastUsedAt, null);
    const lifetime = Date.parse(data.expiresAt) - Date.parse(data.createdAt);
    assert.equal(lifetime, 30 * DAY, 'the default lifetime is 30 days');
    assert.ok(Date.parse(data.createdAt) >= before - 5000);
    const [stored] = await w.stored({ userId: user.id });
    assert.equal(stored!['hash'], sha256(data.token));
    assert.equal(JSON.stringify(stored).includes(data.token), false, 'the secret is nowhere in the database');
    assert.equal(stored!['groupId'], undefined, 'no group is stored for the authorization');
    assert.equal(typeof stored!['createdBySessionId'], 'object');
    assert.equal(stored!['revokedAt'], null);
    assert.ok((stored!['purgeAt'] as Date).getTime() > (stored!['expiresAt'] as Date).getTime());
    const [event] = w.entries('mcp.tokenCreated').filter((entry) => entry.resource?.id === data.id);
    assert.deepEqual([event!.outcome, event!.metadata, event!.actor.role], ['success', { name: 'Claude desktop', expiresInDays: 30, customerTrends: false, keyHint: data.prefix.slice(7) }, 'SA']);
    assert.equal(JSON.stringify(w.world.office.activity.entries).includes(data.token), false, 'the activity log never holds the secret');
    assert.equal(JSON.stringify(w.world.office.logEvents).includes(data.token), false, 'nor the logs');
  });

  it('takes 7, 30 and 90 days and nothing else', async () => {
    const user = await w.newUser();
    for (const days of [7, 90]) {
      const created = await w.create(user.id, { expiresInDays: days });
      assert.equal(Date.parse(created.body.data.expiresAt) - Date.parse(created.body.data.createdAt), days * DAY);
    }
    const odd = await w.newUser();
    for (const expiresInDays of [0, 1, 15, 365, 30.5, '30', null]) {
      const refused = await w.create(odd.id, { expiresInDays });
      assert.equal(refused.status, 422, String(expiresInDays));
      assert.equal(refused.body.error.details[0].field, 'expiresInDays');
    }
  });

  it('validates the name, the password and the shape of the body with 422', async () => {
    const user = await w.newUser();
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ name: '' }, 'name'],
      [{ name: '   ' }, 'name'],
      [{ name: 'x'.repeat(61) }, 'name'],
      [{ name: 'tab\there' }, 'name'],
      [{ name: 'rtl‮name' }, 'name'],
      [{ name: 5 }, 'name'],
      [{ password: '' }, 'password'],
      [{ password: undefined }, 'password'],
      [{ extra: 1 }, 'extra'],
    ];
    for (const [body, field] of bad) {
      const refused = await w.create(user.id, body);
      assert.equal(refused.status, 422, JSON.stringify(body));
      assert.ok(refused.body.error.details.some((detail: { field: string }) => detail.field.endsWith(field)), JSON.stringify(refused.body));
    }
    assert.equal((await w.create(user.id, { name: 'x'.repeat(60) })).status, 201);
    assert.deepEqual(await w.stored({ userId: user.id, name: '' }), []);
  });

  it('answers the same 403 to a wrong password and to every role that is not a group administrator, and stores nothing', async () => {
    const wrong = await w.create((await w.newUser()).id, { password: 'wrong-password-123' });
    assert.equal(wrong.status, 403);
    assert.equal(code(wrong), 'FORBIDDEN');
    const group = w.world.group(0);
    const others: Array<[string, ObjectId]> = [
      ['PSA', w.world.office.cluster.psa],
      ['D', w.world.office.cluster.dealerA],
      ['CA', group.ca],
      ['PA', group.pa],
    ];
    for (const [role, actor] of others) {
      const reply = await w.create(actor);
      assert.equal(reply.status, 403, role);
      assert.deepEqual(reply.body, wrong.body, `${role} gets exactly the answer of a wrong password`);
    }
    assert.deepEqual(await w.stored({ userId: { $in: others.map(([, id]) => id) } }), []);
    assert.equal(w.entries('auth.passwordCheckFailed').length >= 1, true);
  });

  it('verifies the password against the scrypt credentials of a user who has signed in: the right one creates, a wrong one is the fixed 403', async () => {
    // The sessions of the world are stored without a login, so its users have the legacy hash alone: a real login is what writes the scrypt credentials.
    const user = await w.newUser();
    await w.world.office.tokens(user.name);
    assert.match(String((await w.ctx.databases.common().collection('userCredentials').findOne({ _id: user.id }))!['passwordHash']), /^scrypt\$/);
    const wrong = await w.create(user.id, { password: 'not the password' });
    assert.deepEqual([wrong.status, wrong.body.error.code], [403, 'FORBIDDEN']);
    assert.deepEqual(await w.stored({ userId: user.id }), []);
    assert.equal((await w.create(user.id)).status, 201);
    assert.equal((await w.stored({ userId: user.id })).length, 1);
  });

  it('answers 403 FEATURE_DISABLED while the policy is off, whatever the password, and nothing changes in the tokens already issued', async () => {
    const user = await w.newUser();
    const mine = await w.create(user.id);
    assert.equal(mine.status, 201);
    await w.setPolicy('disabled');
    try {
      for (const password of [TEST_PASSWORD, 'wrong-password-123']) {
        const reply = await w.create(user.id, { password });
        assert.equal(reply.status, 403);
        assert.equal(code(reply), 'FEATURE_DISABLED');
      }
      const listed = await w.as(user.id, 'GET', '/me/mcp-tokens');
      assert.deepEqual(listed.body.data.map((token: { id: string }) => token.id), [mine.body.data.id], 'the owner still sees what he has');
      assert.equal((await w.stored({ userId: user.id, revokedAt: null })).length, 1, 'the tokens are not revoked');
    } finally {
      await w.setPolicy('enabled');
    }
  });

  it('is a user route: no store key, no public key, no token of the MCP server, no request without a proof', async () => {
    const user = await w.newUser();
    const created = await w.create(user.id);
    const url = `${w.world.office.app.baseUrl}/v1/me/mcp-tokens`;
    for (const headers of [{}, { authorization: `Bearer ${created.body.data.token}` }, { authorization: `Bearer fc_sk_${'a'.repeat(43)}` }, { 'x-api-key': `fc_pk_${'a'.repeat(43)}` }]) {
      const response = await fetch(url, { headers });
      assert.equal(response.status, 401, JSON.stringify(headers));
    }
    const publicCall = await w.world.office.publicCall('GET', '/me', created.body.data.token);
    assert.equal(publicCall.status, 401);
  });
});

describe('the limits of the creation', () => {
  it('refuses the attempts over the login threshold of a user in a minute (the password is asked again) with 429 and Retry-After, before the body is read', async () => {
    const strict = await startMcpWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '3', RATE_LIMIT_LOGIN_PER_IP: '1000' });
    try {
      const user = await strict.newUser();
      for (let count = 0; count < 3; count += 1) {
        assert.equal((await strict.create(user.id, { password: 'wrong-password-123' })).status, 403);
      }
      const limited = await strict.create(user.id, { password: 'wrong-password-123' });
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get('retry-after')) >= 1);
      assert.equal(code(limited), 'RATE_LIMITED');
      assert.equal((await strict.as(user.id, 'POST', '/me/mcp-tokens', { not: 'valid' })).status, 429, 'refused before the body is read');
      assert.equal((await strict.stored({ userId: user.id })).length, 0);
    } finally {
      await strict.close();
    }
  });

  it('allows ten creations an hour per user and refuses the eleventh with 429', async () => {
    const hourly = await startMcpWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000' });
    try {
      const user = await hourly.newUser();
      for (let count = 0; count < 10; count += 1) {
        const made = await hourly.create(user.id, { name: `t${String(count)}` });
        assert.equal(made.status, 201, String(count));
        // Revoked at once: the cap of ten live tokens is not what this test is about.
        await hourly.as(user.id, 'DELETE', `/me/mcp-tokens/${made.body.data.id}`);
      }
      const refused = await hourly.create(user.id);
      assert.equal(refused.status, 429);
      assert.ok(Number(refused.headers.get('retry-after')) >= 1);
    } finally {
      await hourly.close();
    }
  });

  it('answers 409 to the eleventh live token of a user (the cap of the repository, with the limit of the hour out of the way)', async () => {
    const world = await startMcpWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000' });
    try {
      const user = await world.newUser();
      const repository = createMcpTokensRepository(world.ctx.databases);
      for (let count = 0; count < MAX_MCP_TOKENS_PER_USER; count += 1) {
        await repository.create({ userId: user.id, name: `t${String(count)}`, hash: sha256(String(count)), prefix: 'fc_mcp_abcd', createdAt: new Date(), expiresAt: new Date(Date.now() + DAY), createdBySessionId: new ObjectId(), credentialFingerprint: 'f'.repeat(64) });
      }
      const refused = await world.create(user.id);
      assert.equal(refused.status, 409);
      assert.equal(code(refused), 'CONFLICT');
      assert.match(refused.body.error.message, /at most 10/);
    } finally {
      await world.close();
    }
  });
});

describe('GET and DELETE /v1/me/mcp-tokens', () => {
  it('lists the live tokens of the user, newest first, without the secret or the hash, and never those of another user', async () => {
    const user = await w.newUser();
    const other = await w.newUser();
    const first = await w.create(user.id, { name: 'first' });
    w.world.office.clock.advance(1000);
    const second = await w.create(user.id, { name: 'second' });
    const foreign = await w.create(other.id, { name: 'foreign' });
    const listed = await w.as(user.id, 'GET', '/me/mcp-tokens');
    assert.equal(listed.status, 200);
    assert.equal(listed.headers.get('cache-control'), 'no-store');
    assert.deepEqual(listed.body.data.map((token: { name: string }) => token.name), ['second', 'first']);
    for (const token of listed.body.data) {
      assert.deepEqual(Object.keys(token).sort(), ['createdAt', 'customerTrends', 'expiresAt', 'id', 'lastUsedAt', 'name', 'prefix']);
    }
    const text = JSON.stringify(listed.body);
    assert.equal([first, second, foreign].some((made) => text.includes(made.body.data.token) || text.includes(sha256(made.body.data.token))), false);
    assert.equal(text.includes(foreign.body.data.id), false);
    // An expired token is not listed.
    await w.ctx.databases.common().collection('mcpTokens').updateOne({ _id: new ObjectId(first.body.data.id) }, { $set: { expiresAt: new Date(w.world.office.clock.now() - 1000) } });
    assert.deepEqual((await w.as(user.id, 'GET', '/me/mcp-tokens')).body.data.map((token: { name: string }) => token.name), ['second']);
  });

  it('revokes an own token with 204, once, and the second time and the token of another user are a 404', async () => {
    const user = await w.newUser();
    const other = await w.newUser();
    const mine = await w.create(user.id);
    const theirs = await w.create(other.id);
    const foreign = await w.as(user.id, 'DELETE', `/me/mcp-tokens/${theirs.body.data.id}`);
    assert.equal(foreign.status, 404);
    assert.equal((await w.stored({ _id: new ObjectId(theirs.body.data.id), revokedAt: null })).length, 1, 'the other token is untouched');
    for (const id of ['nope', new ObjectId().toHexString()]) {
      assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-tokens/${id}`)).status, id === 'nope' ? 422 : 404);
    }
    const done = await w.as(user.id, 'DELETE', `/me/mcp-tokens/${mine.body.data.id}`);
    assert.equal(done.status, 204);
    assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-tokens/${mine.body.data.id}`)).status, 404);
    const [stored] = await w.stored({ _id: new ObjectId(mine.body.data.id) });
    assert.deepEqual([stored!['revokedReason'], stored!['slot'], stored!['revokedAt'] instanceof Date], ['revokedByOwner', undefined, true]);
    assert.deepEqual((await w.as(user.id, 'GET', '/me/mcp-tokens')).body.data, []);
    const [event] = w.entries('mcp.tokenRevoked').filter((entry) => entry.resource?.id === mine.body.data.id);
    assert.deepEqual([event!.metadata!['name'], event!.actor.id!.equals(user.id)], ['Assistant', true]);
  });

  it('lets the owner list and revoke whatever the policy says and whatever his role has become', async () => {
    const user = await w.newUser();
    const made = await w.create(user.id);
    await w.setPolicy('disabled');
    try {
      assert.equal((await w.as(user.id, 'GET', '/me/mcp-tokens')).status, 200);
      assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-tokens/${made.body.data.id}`)).status, 204);
    } finally {
      await w.setPolicy('enabled');
    }
    const demoted = await w.newUser();
    const token = await w.create(demoted.id);
    await w.ctx.databases.common().collection('users').updateOne({ _id: demoted.id }, { $set: { role: 'CA', companyId: fixtureId('company', 1) } });
    assert.equal((await w.as(demoted.id, 'GET', '/me/mcp-tokens')).status, 200);
    assert.equal((await w.as(demoted.id, 'DELETE', `/me/mcp-tokens/${token.body.data.id}`)).status, 204);
  });

  it('needs the proof of the session: a token of the MCP server does not delete tokens', async () => {
    const user = await w.newUser();
    const made = await w.create(user.id);
    const response = await fetch(`${w.world.office.app.baseUrl}/v1/me/mcp-tokens/${made.body.data.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${made.body.data.token}` } });
    assert.equal(response.status, 401);
    assert.equal((await w.stored({ _id: new ObjectId(made.body.data.id), revokedAt: null })).length, 1);
  });
});

describe('the repository of the tokens', () => {
  const repository = () => createMcpTokensRepository(w.ctx.databases);
  const input = (userId: ObjectId, index: number, expiresAt = new Date(Date.now() + DAY)) => ({ userId, name: `t${String(index)}`, hash: sha256(`${userId.toHexString()}-${String(index)}-${String(Math.random())}`), prefix: 'fc_mcp_abcd', createdAt: new Date(), expiresAt, createdBySessionId: new ObjectId(), credentialFingerprint: 'f'.repeat(64) });

  it('holds the cap of ten live tokens per user under concurrent creations, and the other users are not counted', async () => {
    const user = new ObjectId();
    const outcomes = await Promise.all(Array.from({ length: 25 }, (_, index) => repository().create(input(user, index))));
    assert.equal(outcomes.filter((token) => token !== null).length, MAX_MCP_TOKENS_PER_USER);
    assert.equal((await w.stored({ userId: user })).length, MAX_MCP_TOKENS_PER_USER);
    const slots = (await w.stored({ userId: user })).map((document) => document['slot'] as number).sort((a, b) => a - b);
    assert.deepEqual(slots, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.notEqual(await repository().create(input(new ObjectId(), 0)), null);
  });

  it('frees the slot of a revoked token and of an expired one, and a revoked token is not revoked twice', async () => {
    const user = new ObjectId();
    const created = await Promise.all(Array.from({ length: MAX_MCP_TOKENS_PER_USER }, (_, index) => repository().create(input(user, index))));
    assert.equal(await repository().create(input(user, 99)), null);
    const now = new Date();
    assert.notEqual(await repository().revokeOwned(user, created[0]!.id, 'test', now), null);
    assert.equal(await repository().revokeOwned(user, created[0]!.id, 'test', now), null);
    assert.notEqual(await repository().create(input(user, 100)), null);
    assert.equal(await repository().create(input(user, 101)), null);
    await w.ctx.databases.common().collection('mcpTokens').updateOne({ _id: created[1]!.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.notEqual(await repository().create(input(user, 102)), null, 'the slot of an expired token is free again');
  });

  it('revokes the live tokens of a user or of several users, counting only the live ones, and deletes them with the user', async () => {
    const [a, b, c] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const made = [await repository().create(input(a, 1)), await repository().create(input(a, 2)), await repository().create(input(b, 1)), await repository().create(input(c, 1))];
    await w.ctx.databases.common().collection('mcpTokens').updateOne({ _id: made[1]!.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await repository().revokeAllOfUser(a, 'x', new Date()), 1, 'the expired one is not counted');
    assert.equal(await repository().revokeAllOfUser(a, 'x', new Date()), 0);
    const session = w.ctx.client.startSession();
    try {
      assert.equal(await session.withTransaction(() => repository().revokeAllOfUsers([b, c], 'y', new Date(), session)), 2 as never);
    } finally {
      await session.endSession();
    }
    assert.equal(await repository().deleteAllOfUser(a), 2);
    assert.equal((await w.stored({ userId: a })).length, 0);
    assert.equal(await repository().deleteAllOfUser(a), 0);
    assert.equal((await repository().findById(made[2]!.id))!.revokedAt instanceof Date, true);
    assert.equal(await repository().findByHash('0'.repeat(64)), null);
    assert.equal(await repository().findById(new ObjectId()), null);
  });

  it('reads a token that has no fingerprint as one without, and the legacy hash of a user as a string or nothing', async () => {
    const id = new ObjectId();
    await w.ctx.databases.common().collection('mcpTokens').insertOne({ _id: id, userId: new ObjectId(), hash: sha256('no-fingerprint'), name: 'old', prefix: 'fc_mcp_abcd' });
    assert.equal((await repository().findById(id))!.credentialFingerprint, null);
    const users = createUsersRepository(w.ctx.databases);
    const user = await w.newUser();
    assert.equal(typeof (await users.findLegacyPasswordHash(user.id)), 'string');
    await w.ctx.databases.common().collection('users').updateOne({ _id: user.id }, { $unset: { password: '' } });
    assert.equal(await users.findLegacyPasswordHash(user.id), null);
    assert.equal(await users.findLegacyPasswordHash(new ObjectId()), null);
  });

  it('lets through a failure of the write that is not a slot taken: a hash that exists is an error, not a slot to look for again', async () => {
    const first = input(new ObjectId(), 1);
    assert.notEqual(await repository().create(first), null);
    const other = new ObjectId();
    await assert.rejects(repository().create({ ...input(other, 1), hash: first.hash }), (error: unknown) => error instanceof MongoServerError && error.code === 11000 && /hash_1/.test(error.message));
    assert.equal((await w.stored({ userId: other })).length, 0);
  });

  it('has the indexes of the design, with the TTL on purgeAt', async () => {
    const indexes = await w.ctx.databases.common().collection('mcpTokens').indexes();
    const byName = Object.fromEntries(indexes.map((index) => [index.name!, index]));
    assert.equal(byName['hash_1']!.unique, true);
    assert.deepEqual(byName['userId_1_revokedAt_1_expiresAt_1']!.key, { userId: 1, revokedAt: 1, expiresAt: 1 });
    assert.equal(byName['purgeAt_1']!.expireAfterSeconds, 0);
    assert.equal(byName['userId_1_slot_1']!.unique, true);
    assert.deepEqual(byName['userId_1_slot_1']!.partialFilterExpression, { slot: { $exists: true } });
  });
});

describe('the role of a user and his permission to read the statistics', () => {
  it('keeps the permission of the matrix: a group administrator without stats:read cannot create a token (403)', async () => {
    const user = await w.newUser({ permissions: legacyPermissions({ status: true, modules: { stats: { r: false, w: false } }, sub: {}, options: {} }) });
    const reply = await w.create(user.id);
    assert.equal(reply.status, 403);
    assert.deepEqual(await w.stored({ userId: user.id }), []);
  });
});
