import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld } from '../helpers/mcp-oauth.ts';
import { rpc } from '../helpers/mcp.ts';

const NEW_PASSWORD = 'a passphrase for a platform user';
const hex = (id: ObjectId): string => id.toHexString();

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000' });
});
after(async () => {
  await w.close();
});

const common = () => w.ctx.databases.common();
const ping = (token: string) => w.mcp(token, rpc('ping'));
const grantDoc = (id: ObjectId) => common().collection('mcpOAuthGrants').findOne({ _id: id });

describe('the connected apps of the profile', () => {
  it('lists the live connections of the user: the name as declared, where it connects from, the dates; never a token, a hash or a code', async () => {
    const user = await w.newUser();
    const other = await w.newUser();
    const a = await w.connect(user.id);
    await w.connect(other.id);
    const local = await w.newClient({ redirect_uris: ['http://localhost:4000/callback'], client_name: 'Claude Code' });
    const b = await w.connect(user.id, { client: local, redirectUri: 'http://localhost:4001/callback' });
    const listed = await w.as(user.id, 'GET', '/me/mcp-oauth-grants');
    assert.equal(listed.status, 200);
    assert.equal(listed.headers.get('cache-control'), 'no-store');
    assert.equal(listed.body.data.length, 2);
    const mine = listed.body.data.find((entry: { id: string }) => entry.id === hex(a.grantId));
    assert.deepEqual(Object.keys(mine).sort(), ['clientName', 'createdAt', 'customerTrends', 'expiresAt', 'id', 'lastUsedAt', 'redirect']);
    assert.deepEqual([mine.clientName, mine.redirect], ['Claude', { kind: 'web', host: 'claude.ai' }]);
    assert.equal(Date.parse(mine.expiresAt) - Date.parse(mine.createdAt), 30 * 86_400_000);
    assert.equal(JSON.stringify(listed.body).includes('fc_m'), false);
    assert.equal(/Hash|hash|code|Challenge/.test(JSON.stringify(listed.body)), false);
    const program = listed.body.data.find((entry: { id: string }) => entry.id === hex(b.grantId));
    assert.deepEqual([program.clientName, program.redirect], ['Claude Code', { kind: 'local', host: 'localhost' }]);
    assert.equal((await w.as(other.id, 'GET', '/me/mcp-oauth-grants')).body.data.length, 1);
    assert.equal((await fetch(`${w.world.office.app.baseUrl}/v1/me/mcp-oauth-grants`)).status, 401);
  });

  it('hides a grant whose code was never exchanged, a revoked one and an expired one', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    assert.equal((await w.decide(user.id, flow.id, { decision: 'approve', password: TEST_PASSWORD })).status, 200);
    const done = await w.connect(user.id);
    const gone = await w.connect(user.id);
    await common().collection('mcpOAuthGrants').updateOne({ _id: gone.grantId }, { $set: { revokedAt: new Date() } });
    const old = await w.connect(user.id);
    await common().collection('mcpOAuthGrants').updateOne({ _id: old.grantId }, { $set: { expiresAt: new Date(w.world.office.clock.now() - 1) } });
    const listed = await w.as(user.id, 'GET', '/me/mcp-oauth-grants');
    assert.deepEqual(listed.body.data.map((entry: { id: string }) => entry.id), [hex(done.grantId)]);
  });

  it('ends a connection: both tokens stop at once, the place is free, the event is written; another user\'s, an ended or an unknown one is the same 404', async () => {
    const user = await w.newUser();
    const stranger = await w.newUser();
    const a = await w.connect(user.id);
    assert.equal((await w.as(stranger.id, 'DELETE', `/me/mcp-oauth-grants/${hex(a.grantId)}`)).status, 404);
    assert.equal((await ping(a.accessToken)).status, 200, 'untouched by the stranger');
    const done = await w.as(user.id, 'DELETE', `/me/mcp-oauth-grants/${hex(a.grantId)}`);
    assert.equal(done.status, 204);
    assert.equal((await ping(a.accessToken)).status, 401);
    assert.equal((await w.token({ grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId })).status, 400);
    const stored = (await grantDoc(a.grantId))!;
    assert.deepEqual([stored['revokedReason'], stored['slot']], ['revokedByOwner', undefined]);
    const [event] = w.entries('mcp.oauthGrantRevoked').filter((entry) => entry.resource?.id === hex(a.grantId));
    assert.deepEqual([event!.metadata, event!.actor.role, event!.outcome], [{ reason: 'revokedByOwner', clientName: 'Claude' }, 'SA', 'success']);
    for (const id of [hex(a.grantId), hex(new ObjectId())]) {
      const reply = await w.as(user.id, 'DELETE', `/me/mcp-oauth-grants/${id}`);
      assert.deepEqual([reply.status, reply.body], [404, { error: { code: 'NOT_FOUND', message: 'Not found' } }]);
    }
    assert.equal((await w.as(user.id, 'DELETE', '/me/mcp-oauth-grants/not-an-id')).status, 422);
  });

  it('is always open to the owner: the switch off or a role that changed do not stop him seeing and ending what he has', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    await w.setPolicy('disabled');
    try {
      assert.equal((await w.as(user.id, 'GET', '/me/mcp-oauth-grants')).body.data.length, 1);
      assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-oauth-grants/${hex(a.grantId)}`)).status, 204);
    } finally {
      await w.setPolicy('enabled');
    }
  });
});

describe('the revocation endpoint (RFC 7009)', () => {
  it('revokes the whole grant with the access token or with the refresh token (also an old one), answers 200 and nothing else, and records who asked', async () => {
    const user = await w.newUser();
    for (const via of ['access', 'refresh', 'rotated'] as const) {
      const a = await w.connect(user.id);
      const next = await w.token({ grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId });
      const token = via === 'access' ? next.json.access_token : via === 'refresh' ? next.json.refresh_token : a.refreshToken;
      const reply = await w.revokeToken({ client_id: a.clientId, token, token_type_hint: 'refresh_token' });
      assert.equal(reply.status, 200, via);
      assert.equal(reply.text, '');
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      assert.equal(reply.headers.get('access-control-allow-origin'), null);
      assert.equal((await grantDoc(a.grantId))!['revokedReason'], 'revokedByClient', via);
      assert.equal((await ping(next.json.access_token)).status, 401, via);
      assert.equal((await w.token({ grant_type: 'refresh_token', refresh_token: next.json.refresh_token, client_id: a.clientId })).status, 400, via);
      const events = w.entries('mcp.oauthGrantRevoked').filter((entry) => entry.resource?.id === hex(a.grantId));
      assert.deepEqual([events.length, events[0]!.metadata, events[0]!.actor.role], [1, { reason: 'revokedByClient', clientName: 'Claude' }, 'SA']);
      assert.equal((await w.revokeToken({ client_id: a.clientId, token })).status, 200, 'again: still 200, nothing more');
      assert.equal(w.entries('mcp.oauthGrantRevoked').filter((entry) => entry.resource?.id === hex(a.grantId)).length, 1);
    }
  });

  it('answers 200 and touches nothing for a token of another client, an unknown client, an unknown token, a code, or garbage', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const other = await w.newClient();
    for (const form of [
      { client_id: other.clientId, token: a.accessToken },
      { client_id: other.clientId, token: a.refreshToken },
      { client_id: 'unknown-client-id', token: a.accessToken },
      { client_id: a.clientId, token: `fc_moa_${'A'.repeat(43)}` },
      { client_id: a.clientId, token: `fc_mor_${'A'.repeat(43)}` },
      { client_id: a.clientId, token: a.code },
      { client_id: a.clientId, token: '' },
      { client_id: a.clientId, token: 'garbage' },
    ]) {
      const reply = await w.revokeToken(form);
      assert.equal(reply.status, 200, JSON.stringify(form));
      assert.equal(reply.text, '');
    }
    assert.equal((await grantDoc(a.grantId))!['revokedAt'], null);
    assert.equal((await ping(a.accessToken)).status, 200);
  });

  it('wants the client_id and the token, once each, in a small form', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    for (const form of [{ token: a.accessToken }, { client_id: a.clientId }, { client_id: '', token: a.accessToken }, { client_id: 'x'.repeat(300), token: a.accessToken }, {}]) {
      const reply = await w.revokeToken(form);
      assert.equal(reply.status, 400, JSON.stringify(form));
      assert.equal(reply.json.error, 'invalid_request');
    }
    const twice = await w.raw('POST', '/oauth/revoke', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `client_id=${a.clientId}&token=${a.accessToken}&token=${a.accessToken}` });
    assert.equal(twice.status, 400);
    assert.equal((await w.raw('POST', '/oauth/revoke', { headers: { 'content-type': 'application/json' }, body: '{}' })).status, 415);
    assert.equal((await ping(a.accessToken)).status, 200);
  });

  it('counts what revoked nothing as a failure of the address: at the threshold even a good request is 429', async () => {
    const strict = await startOAuthWorld({ RATE_LIMIT_UNAUTHENTICATED_PER_IP: '3' });
    try {
      for (let count = 0; count < 3; count += 1) {
        assert.equal((await strict.revokeToken({ client_id: 'x', token: 'y' })).status, 200);
      }
      const refused = await strict.revokeToken({ client_id: 'x', token: 'y' });
      assert.equal(refused.status, 429);
      assert.equal(refused.json.error, 'temporarily_unavailable');
    } finally {
      await strict.close();
    }
  });
});

interface Subject {
  readonly id: ObjectId;
  readonly token: string;
  readonly tokenId: ObjectId;
  readonly access: string;
  readonly refresh: string;
  readonly grantId: ObjectId;
}

/** A group administrator with a personal token and a connected app that both work. */
async function subject(): Promise<Subject> {
  const user = await w.newUser();
  const made = await w.create(user.id);
  const app = await w.connect(user.id);
  assert.equal((await ping(made.body.data.token as string)).status, 200);
  assert.equal((await ping(app.accessToken)).status, 200);
  return { id: user.id, token: made.body.data.token as string, tokenId: new ObjectId(made.body.data.id as string), access: app.accessToken, refresh: app.refreshToken, grantId: app.grantId };
}

/** The token and the grant of the subject are revoked with a reason, refused everywhere, and the revocation is one event that counts both. */
async function assertRevoked(user: Subject, reason: string, actor: { id?: ObjectId; kind: string }): Promise<void> {
  const token = (await w.stored({ _id: user.tokenId }))[0]!;
  const grant = (await grantDoc(user.grantId))!;
  assert.deepEqual([token['revokedReason'], token['slot'], grant['revokedReason'], grant['revokedAt'] instanceof Date, grant['slot']], [reason, undefined, reason, true, undefined]);
  assert.equal((await ping(user.token)).status, 401);
  assert.equal((await ping(user.access)).status, 401);
  assert.equal((await w.token({ grant_type: 'refresh_token', refresh_token: user.refresh, client_id: grant['clientId'] as string })).status, 400);
  const events = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === hex(user.id));
  assert.equal(events.length, 1, reason);
  assert.deepEqual([events[0]!.metadata, events[0]!.actor.kind], [{ reason, count: 2 }, actor.kind]);
  if (actor.id !== undefined) {
    assert.equal(events[0]!.actor.id!.equals(actor.id), true);
  }
}

const groupPath = (rest: string): string => `/groups/${hex(w.world.group(0).groupId)}/users${rest}`;
const psa = (): ObjectId => w.world.office.cluster.psa;

describe('what ends the sessions of a user ends his connected apps too, in the same places as his tokens', () => {
  it('his own password change, and the logout of every session', async () => {
    const user = await subject();
    assert.equal((await w.as(user.id, 'PUT', '/me/pin', { currentPassword: TEST_PASSWORD, pin: '4321' })).status, 204);
    assert.equal((await ping(user.access)).status, 200, 'the PIN is not a credential of the apps');
    assert.equal((await w.as(user.id, 'PUT', '/me/password', { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })).status, 204);
    await assertRevoked(user, 'passwordChanged', { kind: 'user', id: user.id });
    const second = await subject();
    assert.equal((await w.as(second.id, 'POST', '/auth/logout-all')).status, 204);
    await assertRevoked(second, 'logoutAll', { kind: 'user', id: second.id });
  });

  it('the reset of his password by an administrator', async () => {
    const user = await subject();
    assert.equal((await w.as(psa(), 'PUT', groupPath(`/${hex(user.id)}/password`), { password: NEW_PASSWORD })).status, 204);
    await assertRevoked(user, 'passwordReset', { kind: 'user', id: psa() });
  });

  it('a change of role, of status and of permissions, but not a change of his name or of his PIN', async () => {
    const harmless = await subject();
    assert.equal((await w.as(psa(), 'PATCH', groupPath(`/${hex(harmless.id)}`), { firstName: 'Ada', pin: '1234' })).status, 200);
    assert.equal((await ping(harmless.access)).status, 200);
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

  it('the trash, and the deletion for good removes the documents of the tokens and of the grants', async () => {
    const user = await subject();
    assert.equal((await w.as(psa(), 'POST', groupPath(`/${hex(user.id)}/trash`))).status, 200);
    await assertRevoked(user, 'userTrashed', { kind: 'user', id: psa() });
    assert.equal((await w.as(psa(), 'DELETE', groupPath(`/${hex(user.id)}`))).status, 204);
    assert.deepEqual(await w.stored({ userId: user.id }), []);
    assert.deepEqual(await w.grants({ userId: user.id }), []);
  });

  it('the suspension and the trash of the group revoke the apps of all its users, and the reactivation does not bring them back', async () => {
    const a = await subject();
    const b = await subject();
    const gid = hex(w.world.group(0).groupId);
    assert.equal((await w.as(psa(), 'POST', `/groups/${gid}/suspension`)).status, 200);
    try {
      for (const user of [a, b]) {
        assert.equal((await grantDoc(user.grantId))!['revokedReason'], 'groupSuspended');
        assert.equal((await w.stored({ _id: user.tokenId }))[0]!['revokedReason'], 'groupSuspended');
      }
      const events = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.type === 'group' && entry.metadata?.['reason'] === 'groupSuspended');
      assert.equal(events.length, 1);
      assert.ok((events[0]!.metadata!['count'] as number) >= 4);
    } finally {
      assert.equal((await w.as(psa(), 'DELETE', `/groups/${gid}/suspension`)).status, 204);
    }
    for (const token of [a.token, a.access, b.access]) {
      assert.equal((await ping(token)).status, 401);
    }
    const c = await subject();
    assert.equal((await w.as(psa(), 'POST', `/groups/${gid}/trash`)).status, 200);
    try {
      assert.equal((await grantDoc(c.grantId))!['revokedReason'], 'groupTrashed');
    } finally {
      assert.equal((await w.as(psa(), 'POST', `/groups/${gid}/restore`)).status, 200);
    }
  });
});

describe('the indexes of the OAuth collections', () => {
  it('are the ones of the design: unique hashes, the slots, the TTL on purgeAt', async () => {
    const indexes = async (name: string) => Object.fromEntries((await common().collection(name).indexes()).map((index) => [index.name!, index]));
    const clients = await indexes('mcpOAuthClients');
    assert.equal(clients['clientId_1']!.unique, true);
    assert.equal(clients['purgeAt_1']!.expireAfterSeconds, 0);
    const requests = await indexes('mcpOAuthRequests');
    assert.equal(requests['idHash_1']!.unique, true);
    assert.equal(requests['purgeAt_1']!.expireAfterSeconds, 0);
    const grants = await indexes('mcpOAuthGrants');
    for (const name of ['codeHash_1', 'accessHash_1', 'refreshHash_1', 'userId_1_slot_1']) {
      assert.equal(grants[name]!.unique, true, name);
    }
    assert.deepEqual(grants['userId_1_slot_1']!.partialFilterExpression, { slot: { $exists: true } });
    assert.deepEqual(grants['previousRefreshHashes_1']!.key, { previousRefreshHashes: 1 });
    assert.equal(grants['purgeAt_1']!.expireAfterSeconds, 0);
  });
});
