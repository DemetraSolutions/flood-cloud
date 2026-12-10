import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { addUser, userName } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';

/** The rate limit of the writes of the warehouse and the refusal of expired and revoked tokens, over the routes of the warehouse. */
let ctx: TestDatabases;
let w: WarehouseWorld;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse`;
const newUser = async (): Promise<ObjectId> => (await addUser(ctx, w.world.office, { permissions: legacyPermissions({ status: false, modules: { warehouse: { r: true, w: true } } }) })).id;

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx, { RATE_LIMIT_WAREHOUSE_WRITE_PER_USER: '3', RATE_LIMIT_DOCUMENTS_PREVIEW_PER_USER: '2' });
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});

describe('the rate limit of the writes of the warehouse', () => {
  const some = hex(new ObjectId());
  // One route of each group of writes; the requests are refused for other reasons (no body, no session), which is the point: the limit counts before the work.
  const routes: Array<[string, string, () => string, unknown]> = [
    ['a movement', 'POST', () => `${root()}/movements`, {}],
    ['the cancellation of a movement', 'POST', () => `${root()}/movements/${some}/cancellation`, undefined],
    ['a correction', 'POST', () => `${root()}/adjustments`, {}],
    ['a transfer', 'POST', () => `${root()}/transfers`, {}],
    ['a production', 'POST', () => `${root()}/productions`, {}],
    ['an inventory', 'POST', () => `${root()}/inventories`, {}],
    ['the counts of an inventory', 'PUT', () => `${root()}/inventories/${some}/counts`, {}],
    ['the confirmation of an inventory', 'POST', () => `${root()}/inventories/${some}/confirmation`, {}],
    ['the supplier orders of a reorder', 'POST', () => `${root()}/reorder-proposals/orders`, {}],
  ];

  for (const [label, method, path, body] of routes) {
    it(`answers 429 with Retry-After to ${label} after the writes allowed to the user in the minute`, async () => {
      const user = await newUser();
      for (let n = 0; n < 3; n += 1) {
        const reply = await w.call(user, method, path(), body, { 'idempotency-key': `k-${String(n)}-${hex(new ObjectId())}` });
        assert.notEqual(reply.status, 429, `${label} #${String(n)}`);
      }
      const refused = await w.call(user, method, path(), body, { 'idempotency-key': `k-x-${hex(new ObjectId())}` });
      assert.deepEqual([refused.status, refused.body.error.code], [429, 'RATE_LIMITED']);
      assert.ok(Number(refused.headers.get('retry-after')) > 0);
    });
  }

  it('is one count for all the writes of a user, and does not touch the reads or another user', async () => {
    const [one, other] = [await newUser(), await newUser()];
    for (const [, method, path, body] of routes.slice(0, 3)) {
      assert.notEqual((await w.call(one, method, path(), body, { 'idempotency-key': hex(new ObjectId()) })).status, 429);
    }
    assert.equal((await w.call(one, 'POST', `${root()}/transfers`, {}, { 'idempotency-key': hex(new ObjectId()) })).status, 429);
    assert.equal((await w.call(one, 'GET', `${root()}/movements`)).status, 200);
    assert.notEqual((await w.call(other, 'POST', `${root()}/movements`, {}, { 'idempotency-key': hex(new ObjectId()) })).status, 429);
  });

  it('gives the preview of a load the rule of the preview of the documents, and not the one of the writes', async () => {
    const user = await newUser();
    for (let n = 0; n < 2; n += 1) {
      assert.notEqual((await w.call(user, 'POST', `${root()}/load-previews`, undefined)).status, 429);
    }
    const refused = await w.call(user, 'POST', `${root()}/load-previews`, undefined);
    assert.deepEqual([refused.status, refused.body.error.code], [429, 'RATE_LIMITED']);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    // The writes of the same user have their own count.
    assert.notEqual((await w.call(user, 'POST', `${root()}/movements`, {}, { 'idempotency-key': hex(new ObjectId()) })).status, 429);
  });
});

describe('the tokens on a route of the warehouse', () => {
  it('are refused when they are revoked (UNAUTHENTICATED) or expired (TOKEN_EXPIRED), and a user whose token is good reads', async () => {
    const office = w.world.office;
    const [revokedUser, expiredUser, goodUser] = [await newUser(), await newUser(), await newUser()];
    const path = `${root()}/movements`;
    const [revoked, expired] = [await office.session(userName(revokedUser)), await office.session(userName(expiredUser))];
    assert.equal((await office.call('GET', path, revoked.accessToken)).status, 200);
    assert.equal((await office.call('POST', '/auth/logout', revoked.accessToken)).status, 204);
    const refused = await office.call('GET', path, revoked.accessToken);
    assert.deepEqual([refused.status, ((await refused.json()) as { error: { code: string } }).error.code], [401, 'UNAUTHENTICATED']);
    const write = await office.call('POST', `${root()}/adjustments`, revoked.accessToken, {}, { 'idempotency-key': hex(new ObjectId()) });
    assert.equal(write.status, 401);
    office.clock.advance(901_000);
    const late = await office.call('GET', path, expired.accessToken);
    assert.deepEqual([late.status, ((await late.json()) as { error: { code: string } }).error.code], [401, 'TOKEN_EXPIRED']);
    const lateWrite = await office.call('POST', `${root()}/adjustments`, expired.accessToken, {}, { 'idempotency-key': hex(new ObjectId()) });
    assert.equal(lateWrite.status, 401);
    // A new login after the clock moved works.
    assert.equal((await office.call('GET', path, (await office.session(userName(goodUser))).accessToken)).status, 200);
  });
});
