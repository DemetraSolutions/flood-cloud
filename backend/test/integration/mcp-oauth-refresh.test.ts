import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { harmsOf } from '../helpers/mcp-oauth-harm.ts';
import { startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld, Raw } from '../helpers/mcp-oauth.ts';
import { rpc } from '../helpers/mcp.ts';

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000' });
});
after(async () => {
  await w.close();
});

const common = () => w.ctx.databases.common();
const refresh = (refreshToken: string | undefined, clientId: string, extra: Record<string, string | undefined> = {}): Promise<Raw> => w.token({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, ...extra });
const grantDoc = (id: unknown) => common().collection('mcpOAuthGrants').findOne({ _id: id as never });
const ping = (token: string) => w.mcp(token, rpc('ping'));
const refused = (reply: Raw, error = 'invalid_grant', status = 400): void => {
  assert.equal(reply.status, status, reply.text);
  assert.equal(reply.json.error, error, reply.text);
  assert.deepEqual(Object.keys(reply.json).sort(), ['error', 'error_description']);
  assert.equal(reply.headers.get('cache-control'), 'no-store');
};

describe('the rotation of the refresh token', () => {
  it('gives a new pair of tokens, ends the old access token at once, keeps the old refresh hash for the detection of its reuse, and renews nothing of the end of the grant', async () => {
    const user = await w.newUser();
    const first = await w.connect(user.id);
    const second = await refresh(first.refreshToken, first.clientId);
    assert.equal(second.status, 200, second.text);
    assert.deepEqual(Object.keys(second.json).sort(), ['access_token', 'expires_in', 'refresh_token', 'scope', 'token_type']);
    assert.notEqual(second.json.access_token, first.accessToken);
    assert.notEqual(second.json.refresh_token, first.refreshToken);
    assert.equal(second.headers.get('cache-control'), 'no-store');
    assert.equal((await ping(first.accessToken)).status, 401, 'the old access token stops with the rotation');
    assert.equal((await ping(second.json.access_token)).status, 200);
    const grant = (await grantDoc(first.grantId))!;
    assert.equal(grant['previousRefreshHashes'].length, 1);
    assert.equal(grant['expiresAt'].getTime() - grant['createdAt'].getTime(), 30 * 86_400_000);
    const third = await refresh(second.json.refresh_token, first.clientId, { scope: 'mcp:stats', resource: w.resource });
    assert.equal(third.status, 200);
    assert.equal((await grantDoc(first.grantId))!['previousRefreshHashes'].length, 2);
  });

  it('refuses a refresh token that was already rotated: within 30 seconds (the latest one) only the request fails, later or an older one revokes the whole grant and records the alert', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const b = await refresh(a.refreshToken, a.clientId);
    // The lost response: the client retries the old token at once.
    refused(await refresh(a.refreshToken, a.clientId));
    assert.equal((await grantDoc(a.grantId))!['revokedAt'], null);
    assert.equal((await ping(b.json.access_token)).status, 200, 'the pair the client received stays valid');
    assert.equal(w.entries('mcp.oauthRefreshReuse').filter((entry) => entry.resource?.id === a.grantId.toHexString()).length, 0);
    // The same token after the grace period: a theft.
    w.world.office.clock.advance(31_000);
    refused(await refresh(a.refreshToken, a.clientId));
    const grant = (await grantDoc(a.grantId))!;
    assert.deepEqual([grant['revokedReason'], grant['slot']], ['refreshReuse', undefined]);
    assert.equal((await ping(b.json.access_token)).status, 401);
    refused(await refresh(b.json.refresh_token, a.clientId));
    const events = w.entries('mcp.oauthRefreshReuse').filter((entry) => entry.resource?.id === a.grantId.toHexString());
    assert.deepEqual([events.length, events[0]!.outcome, events[0]!.metadata], [1, 'denied', { clientName: 'Claude' }]);
    refused(await refresh(a.refreshToken, a.clientId));
    assert.equal(w.entries('mcp.oauthRefreshReuse').filter((entry) => entry.resource?.id === a.grantId.toHexString()).length, 1, 'reported once');
    // An older token than the latest rotated one is a replay even at once.
    const c = await w.connect(user.id);
    const d = await refresh(c.refreshToken, c.clientId);
    const e = await refresh(d.json.refresh_token, c.clientId);
    assert.equal(e.status, 200);
    refused(await refresh(c.refreshToken, c.clientId));
    assert.equal((await grantDoc(c.grantId))!['revokedReason'], 'refreshReuse');
  });

  it('of two requests at the same time with the same token lets exactly one through, and does not revoke the grant', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const replies = await Promise.all(Array.from({ length: 5 }, () => refresh(a.refreshToken, a.clientId)));
    assert.equal(replies.filter((reply) => reply.status === 200).length, 1);
    for (const reply of replies.filter((candidate) => candidate.status !== 200)) {
      refused(reply);
    }
    assert.equal((await grantDoc(a.grantId))!['revokedAt'], null);
    assert.equal((await ping(replies.find((reply) => reply.status === 200)!.json.access_token)).status, 200);
  });

  it('ends with the grant: after thirty days nothing refreshes, the access token lasts no longer than what is left, and the clock decides', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    await common().collection('mcpOAuthGrants').updateOne({ _id: a.grantId }, { $set: { expiresAt: new Date(w.world.office.clock.now() + 600_000) } });
    const near = await refresh(a.refreshToken, a.clientId);
    assert.equal(near.status, 200);
    assert.equal(near.json.expires_in, 600, 'an access token never outlives its grant');
    w.world.office.clock.advance(601_000);
    assert.equal((await ping(near.json.access_token)).status, 401);
    refused(await refresh(near.json.refresh_token, a.clientId));
    const b = await w.connect(user.id);
    await common().collection('mcpOAuthGrants').updateOne({ _id: b.grantId }, { $set: { expiresAt: new Date(w.world.office.clock.now() - 1) } });
    refused(await refresh(b.refreshToken, b.clientId));
    assert.equal((await ping(b.accessToken)).status, 401);
  });

  it('wants the client of the grant, a refresh token (nothing else) and the scope and resource of the grant', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const other = await w.newClient();
    refused(await refresh(a.refreshToken, other.clientId));
    refused(await refresh(a.refreshToken, 'unknown-client-id'), 'invalid_client', 401);
    refused(await refresh(undefined, a.clientId), 'invalid_request');
    refused(await refresh(a.accessToken, a.clientId));
    refused(await refresh(a.code, a.clientId));
    refused(await refresh('nonsense', a.clientId));
    refused(await refresh(`fc_mor_${'A'.repeat(43)}`, a.clientId));
    refused(await refresh(a.refreshToken, a.clientId, { scope: 'admin' }), 'invalid_scope');
    refused(await refresh(a.refreshToken, a.clientId, { resource: `${w.resource}/x` }), 'invalid_target');
    refused(await w.token({ grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId, client_secret: 'x' }), 'invalid_client', 401);
    assert.equal((await refresh(a.refreshToken, a.clientId)).status, 200, 'none of those spent the token');
    await common().collection('mcpOAuthClients').deleteOne({ clientId: a.clientId });
    refused(await refresh(a.refreshToken, a.clientId), 'invalid_client', 401);
  });

  it('judges the user again on every refresh: the switch off refuses without revoking, an account that is no longer allowed revokes the grant', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    await w.setPolicy('disabled');
    try {
      refused(await refresh(a.refreshToken, a.clientId));
    } finally {
      await w.setPolicy('enabled');
    }
    assert.equal((await grantDoc(a.grantId))!['revokedAt'], null);
    const back = await refresh(a.refreshToken, a.clientId);
    assert.equal(back.status, 200, 'turned on again, the same refresh token still works');
    for (const harm of harmsOf(w)) {
      const subject = await w.newUser();
      const made = await w.connect(subject.id);
      await harm.harm(subject.id);
      try {
        refused(await refresh(made.refreshToken, made.clientId));
        assert.equal((await grantDoc(made.grantId))!['revokedReason'], harm.reason, harm.label);
      } finally {
        await harm.heal(subject.id);
      }
      refused(await refresh(made.refreshToken, made.clientId));
    }
    const legacy = await w.newUser();
    const made = await w.connect(legacy.id);
    const token = await w.create(legacy.id);
    await common().collection('users').updateOne({ _id: legacy.id }, { $set: { password: 'a-hash-the-legacy-wrote' } });
    refused(await refresh(made.refreshToken, made.clientId));
    assert.equal((await grantDoc(made.grantId))!['revokedReason'], 'passwordChanged');
    assert.equal((await ping(token.body.data.token)).status, 401, 'the personal tokens go with it');
    assert.equal(TEST_PASSWORD.length > 0, true);
  });

  it('counts the requests of a grant (thirty a minute) whatever their outcome', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    await refresh(a.refreshToken, a.clientId);
    let last: Raw | undefined;
    let count = 1;
    for (; count < 40 && last?.json?.error !== 'temporarily_unavailable'; count += 1) {
      last = await refresh(a.refreshToken, a.clientId);
    }
    assert.equal(count, 30, "the exchange of the code counted too");
    assert.equal(last!.status, 429);
    assert.equal(last!.json.error, 'temporarily_unavailable');
  });
});
