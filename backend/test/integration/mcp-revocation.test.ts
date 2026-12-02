import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { rpc, startMcpWorld } from '../helpers/mcp.ts';
import type { McpWorld } from '../helpers/mcp.ts';

const NEW_PASSWORD = 'a passphrase for a platform user';
const hex = (id: ObjectId): string => id.toHexString();

let w: McpWorld;
before(async () => {
  w = await startMcpWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000' });
});
after(async () => {
  await w.close();
});

interface Subject {
  readonly id: ObjectId;
  readonly tokens: readonly string[];
  readonly ids: readonly ObjectId[];
}

/** A group administrator with two tokens that both work. */
async function subject(): Promise<Subject> {
  const user = await w.newUser();
  const made = [await w.create(user.id, { name: 'one' }), await w.create(user.id, { name: 'two' })];
  const tokens = made.map((reply) => reply.body.data.token as string);
  for (const token of tokens) {
    assert.equal((await w.mcp(token, rpc('ping'))).status, 200);
  }
  return { id: user.id, tokens, ids: made.map((reply) => new ObjectId(reply.body.data.id as string)) };
}

/** Every token of the subject is revoked with a reason, refused on `/mcp`, and the revocation is one event with the count. */
async function assertRevoked(user: Subject, reason: string, actor: { id?: ObjectId; kind: string }): Promise<void> {
  const stored = await w.stored({ _id: { $in: [...user.ids] } });
  assert.deepEqual(stored.map((document) => [document['revokedReason'], document['revokedAt'] instanceof Date, document['slot']]), [[reason, true, undefined], [reason, true, undefined]]);
  for (const token of user.tokens) {
    assert.equal((await w.mcp(token, rpc('ping'))).status, 401);
  }
  const events = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === hex(user.id));
  assert.equal(events.length, 1, reason);
  assert.deepEqual([events[0]!.metadata, events[0]!.actor.kind, events[0]!.resource!.type], [{ reason, count: 2 }, actor.kind, 'user']);
  if (actor.id !== undefined) {
    assert.equal(events[0]!.actor.id!.equals(actor.id), true);
  }
}

const groupPath = (rest: string): string => `/groups/${hex(w.world.group(0).groupId)}/users${rest}`;
const psa = (): ObjectId => w.world.office.cluster.psa;

describe('what ends the sessions of a user ends his MCP tokens too', () => {
  it('his own password change: all the tokens, the current session stays; the change of the PIN revokes nothing', async () => {
    const user = await subject();
    assert.equal((await w.as(user.id, 'PUT', '/me/pin', { currentPassword: TEST_PASSWORD, pin: '4321' })).status, 204);
    assert.equal((await w.mcp(user.tokens[0]!, rpc('ping'))).status, 200, 'the PIN is not a credential of the tokens');
    assert.equal(w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === hex(user.id)).length, 0);
    assert.equal((await w.as(user.id, 'PUT', '/me/password', { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })).status, 204);
    await assertRevoked(user, 'passwordChanged', { kind: 'user', id: user.id });
    assert.equal((await w.as(user.id, 'GET', '/me')).status, 200, 'the session of the change goes on');
  });

  it('logout of every session', async () => {
    const user = await subject();
    assert.equal((await w.as(user.id, 'POST', '/auth/logout-all')).status, 204);
    await assertRevoked(user, 'logoutAll', { kind: 'user', id: user.id });
  });

  it('the reset of his password by an administrator', async () => {
    const user = await subject();
    assert.equal((await w.as(psa(), 'PUT', groupPath(`/${hex(user.id)}/password`), { password: NEW_PASSWORD })).status, 204);
    await assertRevoked(user, 'passwordReset', { kind: 'user', id: psa() });
  });

  it('a change of role, of status and of permissions, but not a change of his name or of his PIN', async () => {
    const harmless = await subject();
    assert.equal((await w.as(psa(), 'PATCH', groupPath(`/${hex(harmless.id)}`), { firstName: 'Ada', pin: '1234' })).status, 200);
    assert.equal((await w.mcp(harmless.tokens[0]!, rpc('ping'))).status, 200);
    assert.equal(w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === hex(harmless.id)).length, 0);
    const changes: Array<[string, Record<string, unknown>]> = [
      ['roleChanged', { role: 'CA', companyIds: [hex(fixtureId('company', 1))], placeIds: [] }],
      ['statusChanged', { status: 'disabled' }],
      ['permissionsChanged', { permissions: { modules: { stats: { r: false } } } }],
    ];
    for (const [reason, patch] of changes) {
      const user = await subject();
      const done = await w.as(psa(), 'PATCH', groupPath(`/${hex(user.id)}`), patch);
      assert.equal(done.status, 200, JSON.stringify(done.body));
      await assertRevoked(user, reason, { kind: 'user', id: psa() });
    }
  });

  it('the trash, and the deletion for good removes the documents', async () => {
    const user = await subject();
    assert.equal((await w.as(psa(), 'POST', groupPath(`/${hex(user.id)}/trash`))).status, 200);
    await assertRevoked(user, 'userTrashed', { kind: 'user', id: psa() });
    assert.equal((await w.as(psa(), 'DELETE', groupPath(`/${hex(user.id)}`))).status, 204);
    assert.deepEqual(await w.stored({ userId: user.id }), []);
  });

  it('the suspension and the trash of the group revoke the tokens of all its users, in batches, and the reactivation does not bring them back', async () => {
    const a = await subject();
    const b = await subject();
    const gid = hex(w.world.group(0).groupId);
    assert.equal((await w.as(psa(), 'POST', `/groups/${gid}/suspension`)).status, 200);
    try {
      for (const user of [a, b]) {
        const stored = await w.stored({ _id: { $in: [...user.ids] } });
        assert.deepEqual(stored.map((document) => document['revokedReason']), ['groupSuspended', 'groupSuspended']);
      }
      const events = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.type === 'group');
      assert.equal(events.length, 1);
      assert.equal(events[0]!.metadata!['reason'], 'groupSuspended');
      assert.ok((events[0]!.metadata!['count'] as number) >= 4);
      assert.equal(events[0]!.resource!.id, gid);
    } finally {
      assert.equal((await w.as(psa(), 'DELETE', `/groups/${gid}/suspension`)).status, 204);
    }
    for (const token of [...a.tokens, ...b.tokens]) {
      assert.equal((await w.mcp(token, rpc('ping'))).status, 401);
    }
    const c = await subject();
    assert.equal((await w.as(psa(), 'POST', `/groups/${gid}/trash`)).status, 200);
    try {
      const stored = await w.stored({ _id: { $in: [...c.ids] } });
      assert.deepEqual(stored.map((document) => document['revokedReason']), ['groupTrashed', 'groupTrashed']);
    } finally {
      assert.equal((await w.as(psa(), 'POST', `/groups/${gid}/restore`)).status, 200);
    }
  });
});
