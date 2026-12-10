import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { hashSecret } from '../../src/shared/security/secrets.ts';
import { addUser, startBackoffice, userName } from '../helpers/backoffice.ts';
import type { Backoffice, Tokens } from '../helpers/backoffice.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { actors } from '../helpers/users.ts';

/**
 * The sessions the helpers store straight in the database (`Backoffice.session`, the default of `actors`) must be the ones a login stores: these tests compare the two documents and use the tokens of the helper
 * everywhere a token of a login is used. If the login changes what it stores, this file fails and the helper is brought back in line.
 */

let ctx: TestDatabases;
let office: Backoffice;

before(async () => {
  ctx = await openTestDatabases();
  office = await startBackoffice(ctx);
});
after(async () => {
  await office.close();
  await ctx.cleanup();
});

const stored = async (tokens: Tokens): Promise<Document> => (await ctx.databases.common().collection('sessions').findOne({ _id: ObjectId.createFromHexString(tokens.sessionId) }))!;
const sa = (): string => userName(office.cluster.groups[0]!.sa);

describe('the session of the test helpers', () => {
  it('stores the document a login stores: same fields, same lifetimes, same client data, hashes of its own tokens and its own browser key', async () => {
    const fromLogin = await office.tokens(sa());
    const fromHelper = await office.session(sa());
    const [real, direct] = [await stored(fromLogin), await stored(fromHelper)];
    assert.deepEqual(Object.keys(direct).sort(), Object.keys(real).sort());
    // The clock of the app is the manual one, so every date of the two documents is the same instant.
    const { _id: _realId, accessTokenHash: _realAccess, refreshTokenHash: _realRefresh, jkt: _realJkt, ...realRest } = real;
    const { _id: _directId, accessTokenHash, refreshTokenHash, jkt, ...directRest } = direct;
    assert.deepEqual(directRest, realRest);
    assert.equal(accessTokenHash, hashSecret(fromHelper.accessToken));
    assert.equal(refreshTokenHash, hashSecret(fromHelper.refreshToken));
    assert.equal(jkt, office.keyOf(fromHelper.accessToken).jkt);
    assert.equal(office.keyOf(fromHelper.refreshToken), office.keyOf(fromHelper.accessToken));
    assert.notEqual(jkt, real['jkt']);
    assert.match(fromHelper.accessToken, /^fc_at_/);
    assert.match(fromHelper.refreshToken, /^fc_rt_/);
    assert.deepEqual([fromHelper.accessTokenExpiresAt, fromHelper.refreshTokenExpiresAt], [fromLogin.accessTokenExpiresAt, fromLogin.refreshTokenExpiresAt]);
  });

  it('gives tokens the API takes as those of a login: a request, the list of the sessions, a refresh and a logout', async () => {
    const user = await addUser(ctx, office);
    const tokens = await office.session(user.name);
    const me = await office.call('GET', '/me', tokens.accessToken);
    assert.equal(me.status, 200);
    assert.equal(((await me.json()) as { data: { id: string } }).data.id, user.id.toHexString());
    const list = (await (await office.call('GET', '/me/sessions', tokens.accessToken)).json()) as { data: Array<{ id: string; current: boolean }> };
    assert.deepEqual(list.data.map((one) => [one.id, one.current]), [[tokens.sessionId, true]]);
    const refreshed = await office.call('POST', '/auth/refresh', undefined, { refreshToken: tokens.refreshToken });
    assert.equal(refreshed.status, 200);
    const next = ((await refreshed.json()) as { data: Tokens }).data;
    assert.equal(next.sessionId, tokens.sessionId);
    assert.equal((await office.call('GET', '/me', tokens.accessToken)).status, 401);
    assert.equal((await office.call('GET', '/me', next.accessToken)).status, 200);
    assert.equal((await office.call('POST', '/auth/logout', next.accessToken)).status, 204);
    assert.equal((await office.call('GET', '/me', next.accessToken)).status, 401);
  });

  it('writes nothing else of a login: no event, no credentials, and no scrypt', async (t) => {
    const user = await addUser(ctx, office);
    const crypto = await import('node:crypto');
    const scrypt = t.mock.method(crypto.default, 'scrypt');
    const before = office.activity.entries.length;
    await office.session(user.name);
    assert.equal(scrypt.mock.callCount(), 0);
    assert.equal(office.activity.entries.length, before);
    assert.equal(await ctx.databases.common().collection('userCredentials').countDocuments({ _id: user.id }), 0);
    // The login of the same user does all three.
    await office.tokens(user.name);
    assert.equal(scrypt.mock.callCount(), 1);
    assert.equal(office.activity.entries.at(-1)!.action, 'auth.loginSucceeded');
    assert.equal(await ctx.databases.common().collection('userCredentials').countDocuments({ _id: user.id }), 1);
  });

  it('refuses who the login refuses, with the message of a refused login: an employee, a disabled user and an unknown name', async () => {
    const group = office.cluster.groups[0]!;
    const disabled = await addUser(ctx, office, { status: 'disabled' });
    await assert.rejects(office.session(userName(group.employee)), /answered 401 \(roleNotAllowed/);
    await assert.rejects(office.session(disabled.name), /answered 401 \(userDisabled/);
    await assert.rejects(office.session('nobody-has-this-name'), /answered 401 \(userMissing/);
    for (const name of [userName(group.employee), disabled.name, 'nobody-has-this-name']) {
      assert.equal((await office.login(name)).status, 401);
    }
    assert.equal(await ctx.databases.common().collection('sessions').countDocuments({ userId: { $in: [group.employee, disabled.id] } }), 0);
  });

  it('opens one session per actor, through the database by default and through the login when asked', async () => {
    const group = office.cluster.groups[1]!;
    const sessionsOf = (id: ObjectId): Promise<number> => ctx.databases.common().collection('sessions').countDocuments({ userId: id });
    const credentialsOf = (id: ObjectId): Promise<number> => ctx.databases.common().collection('userCredentials').countDocuments({ _id: id });
    const direct = actors(office);
    assert.equal((await direct.call(group.sa, 'GET', '/me')).status, 200);
    assert.equal((await direct.call(group.sa, 'GET', '/me')).body.data.id, group.sa.toHexString());
    assert.deepEqual([await sessionsOf(group.sa), await credentialsOf(group.sa)], [1, 0]);
    const loggedIn = actors(office, 'login');
    assert.equal((await loggedIn.call(group.ca, 'GET', '/me')).status, 200);
    assert.equal((await loggedIn.call(group.ca, 'GET', '/me')).status, 200);
    assert.deepEqual([await sessionsOf(group.ca), await credentialsOf(group.ca)], [1, 1]);
  });
});
