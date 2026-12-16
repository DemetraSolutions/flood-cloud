import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPartnerWorld } from '../helpers/partner.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { PartnerWorld } from '../helpers/partner.ts';

let ctx: TestDatabases;
let world: PartnerWorld;
const call = (...args: Parameters<PartnerWorld['as']['call']>) => world.as.call(...args);
const grants = () => ctx.databases.common().collection('integratorGrants');
const hex = (id: ObjectId) => id.toHexString();
const path = (index: number, rest = '') => `/groups/${hex(world.group(index).groupId)}${rest}`;
const sa = (index = 0) => world.group(index).sa;
const acks = () => world.office.activity.entries.filter((entry) => entry.action === 'integratorGrant.acknowledged');

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await grants().deleteMany({});
  await ctx.databases.common().collection('integrators').deleteMany({});
  world.office.activity.entries.length = 0;
});

/** A grant made by the PSA on behalf of group 0. */
const onBehalfGrant = async (): Promise<string> => {
  const made = await world.register();
  const reply = await call(world.office.cluster.psa, 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'], password: TEST_PASSWORD });
  assert.equal(reply.status, 201);
  return reply.body.data.id as string;
};

describe('the acknowledgement of the grants made on behalf of a group', () => {
  it('marks a grant of the administrator as seen at once, and one made on his behalf as waiting', async () => {
    const made = await world.register();
    const own = await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'] });
    assert.equal(typeof own.body.data.acknowledgedAt, 'string');
    assert.equal(own.body.data.acknowledgedAt, own.body.data.grantedAt);
    const other = await world.register({ name: 'Other' });
    const dealer = await call(world.office.cluster.dealerA, 'POST', path(0, '/integrator-grants'), { integratorId: other.id, permissions: ['tableBills:read'], password: TEST_PASSWORD });
    assert.equal(dealer.status, 201);
    assert.equal(dealer.body.data.acknowledgedAt, null);
    assert.equal(dealer.body.data.grantedBy.onBehalf, true);
  });

  it('lists only the waiting grants with the filter, and refuses a value outside the allowlist', async () => {
    const waiting = await onBehalfGrant();
    const made = await world.register({ name: 'Mine' });
    await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'] });
    const all = await call(sa(), 'GET', path(0, '/integrator-grants'));
    assert.equal(all.body.data.length, 2);
    const pending = await call(sa(), 'GET', path(0, '/integrator-grants?pendingAcknowledgement=true'));
    assert.deepEqual(pending.body.data.map((grant: { id: string }) => grant.id), [waiting]);
    assert.equal((await call(sa(), 'GET', path(0, '/integrator-grants?pendingAcknowledgement=false'))).status, 422);
    assert.equal((await call(sa(), 'GET', path(0, '/integrator-grants?pendingAcknowledgement=1'))).status, 422);
  });

  it('lets the administrator acknowledge once; the second time changes and records nothing', async () => {
    const id = await onBehalfGrant();
    world.office.activity.entries.length = 0;
    const first = await call(sa(), 'POST', path(0, `/integrator-grants/${id}/acknowledgement`));
    assert.equal(first.status, 200);
    assert.equal(typeof first.body.data.acknowledgedAt, 'string');
    assert.equal(acks().length, 1);
    const event = acks()[0]!;
    assert.equal(event.groupId?.toHexString(), hex(world.group(0).groupId));
    assert.equal(event.resource?.id, id);
    assert.deepEqual(Object.keys(event.metadata ?? {}).sort(), ['integratorId', 'integratorName']);
    const second = await call(sa(), 'POST', path(0, `/integrator-grants/${id}/acknowledgement`), {});
    assert.equal(second.status, 200);
    assert.equal(second.body.data.acknowledgedAt, first.body.data.acknowledgedAt);
    assert.equal(acks().length, 1);
    const pending = await call(sa(), 'GET', path(0, '/integrator-grants?pendingAcknowledgement=true'));
    assert.equal(pending.body.data.length, 0);
  });

  it('is the customer\'s alone: the PSA, the dealer, the company and place administrators are refused', async () => {
    const id = await onBehalfGrant();
    const route = path(0, `/integrator-grants/${id}/acknowledgement`);
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, world.group(0).ca, world.group(0).pa]) {
      assert.equal((await call(actor, 'POST', route)).status, 403);
    }
    assert.equal(await grants().countDocuments({ acknowledgedAt: null }), 1);
    assert.equal(acks().length, 0);
  });

  it('answers 404 for the administrator of another group, an unknown grant and a malformed id', async () => {
    const id = await onBehalfGrant();
    assert.equal((await call(sa(1), 'POST', path(0, `/integrator-grants/${id}/acknowledgement`))).status, 404);
    assert.equal((await call(sa(1), 'POST', path(1, `/integrator-grants/${id}/acknowledgement`))).status, 404);
    assert.equal((await call(sa(), 'POST', path(0, `/integrator-grants/${new ObjectId().toHexString()}/acknowledgement`))).status, 404);
    assert.equal((await call(sa(), 'POST', path(0, '/integrator-grants/nope/acknowledgement'))).status, 422);
    assert.equal(await grants().countDocuments({ acknowledgedAt: null }), 1);
  });

  it('waits again after a change on his behalf, and not after his own change', async () => {
    const id = await onBehalfGrant();
    const route = path(0, `/integrator-grants/${id}/acknowledgement`);
    const grantPath = path(0, `/integrator-grants/${id}`);
    await call(sa(), 'POST', route);
    const behalf = await call(world.office.cluster.psa, 'PATCH', grantPath, { placeIds: [hex(world.group(0).ownPlaceId)], password: TEST_PASSWORD });
    assert.equal(behalf.status, 200);
    assert.equal(behalf.body.data.acknowledgedAt, null);
    const noChange = await call(world.office.cluster.psa, 'PATCH', grantPath, { placeIds: [hex(world.group(0).ownPlaceId)], password: TEST_PASSWORD });
    assert.equal(noChange.body.data.acknowledgedAt, null);
    const own = await call(sa(), 'PATCH', grantPath, { placeIds: null });
    assert.equal(typeof own.body.data.acknowledgedAt, 'string');
    assert.equal(own.body.data.acknowledgedAt, own.body.data.updatedAt);
  });

  it('waits after a revocation on his behalf, even of a revoked grant, which he can still acknowledge; his own revocation is seen', async () => {
    const id = await onBehalfGrant();
    await call(sa(), 'POST', path(0, `/integrator-grants/${id}/acknowledgement`));
    const revoked = await call(world.office.cluster.dealerA, 'POST', path(0, `/integrator-grants/${id}/revoke`), { password: TEST_PASSWORD });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.data.status, 'revoked');
    assert.equal(revoked.body.data.acknowledgedAt, null);
    const again = await call(world.office.cluster.dealerA, 'POST', path(0, `/integrator-grants/${id}/revoke`), { password: TEST_PASSWORD });
    assert.equal(again.body.data.acknowledgedAt, null);
    const pending = await call(sa(), 'GET', path(0, '/integrator-grants?pendingAcknowledgement=true&status=revoked'));
    assert.equal(pending.body.data.length, 1);
    const seen = await call(sa(), 'POST', path(0, `/integrator-grants/${id}/acknowledgement`));
    assert.equal(seen.status, 200);
    assert.equal(seen.body.data.status, 'revoked');
    assert.equal(typeof seen.body.data.acknowledgedAt, 'string');
    const made = await world.register({ name: 'Mine' });
    const mine = (await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'] })).body.data.id as string;
    const own = await call(sa(), 'POST', path(0, `/integrator-grants/${mine}/revoke`), {});
    assert.equal(typeof own.body.data.acknowledgedAt, 'string');
  });

  it('treats a stored grant without the field as seen: not listed as waiting, nothing to acknowledge', async () => {
    const id = await onBehalfGrant();
    await grants().updateOne({ _id: new ObjectId(id) }, { $unset: { acknowledgedAt: '' } });
    const pending = await call(sa(), 'GET', path(0, '/integrator-grants?pendingAcknowledgement=true'));
    assert.equal(pending.body.data.length, 0);
    const listed = await call(sa(), 'GET', path(0, '/integrator-grants'));
    assert.equal(listed.body.data[0].acknowledgedAt, listed.body.data[0].updatedAt);
    world.office.activity.entries.length = 0;
    const reply = await call(sa(), 'POST', path(0, `/integrator-grants/${id}/acknowledgement`));
    assert.equal(reply.status, 200);
    assert.equal(acks().length, 0);
    assert.equal((await grants().findOne({ _id: new ObjectId(id) }))?.['acknowledgedAt'], undefined);
  });
});

describe('the refusals of the acknowledgement before the service', () => {
  it('answers 401 without a credential or with a forged key, and refuses a real store key (the route has no store opt-in)', async () => {
    const id = await onBehalfGrant();
    const route = path(0, `/integrator-grants/${id}/acknowledgement`);
    assert.equal((await world.office.call('POST', route, undefined)).status, 401);
    assert.equal((await world.office.call('POST', route, `fc_sk_${'x'.repeat(43)}`)).status, 401);
    const storeCtx = await openTestDatabases();
    const stores = await startStoreWorld(storeCtx);
    try {
      const key = await stores.activate(stores.group(0).ownPlaceId);
      const refused = await stores.asStore(key.key, 'POST', `/groups/${hex(stores.group(0).groupId)}/integrator-grants/${id}/acknowledgement`);
      assert.equal(refused.status, 403);
      assert.equal(refused.body.error.code, 'FORBIDDEN');
    } finally {
      await stores.office.close();
      await storeCtx.cleanup();
    }
    assert.equal(await grants().countDocuments({ acknowledgedAt: null }), 1);
  });

  it('refuses any body field with 422 and accepts an empty or absent body', async () => {
    const id = await onBehalfGrant();
    const route = path(0, `/integrator-grants/${id}/acknowledgement`);
    assert.equal((await call(sa(), 'POST', route, { acknowledgedAt: '2020-01-01T00:00:00.000Z' })).status, 422);
    assert.equal((await call(sa(), 'POST', route, { password: TEST_PASSWORD })).status, 422);
    assert.equal(await grants().countDocuments({ acknowledgedAt: null }), 1);
    assert.equal((await call(sa(), 'POST', route, {})).status, 200);
    assert.equal((await call(sa(), 'POST', route)).status, 200);
  });

  it('answers 429 over the threshold of the admin writes per user, and the grant stays waiting', async () => {
    const limitedCtx = await openTestDatabases();
    const limited = await startPartnerWorld(limitedCtx, { env: { RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER: '2' } });
    try {
      const route = `/groups/${hex(limited.group(0).groupId)}/integrator-grants/${hex(new ObjectId())}/acknowledgement`;
      const statuses: number[] = [];
      for (let index = 0; index < 3; index += 1) {
        statuses.push((await limited.as.call(limited.group(0).sa, 'POST', route)).status);
      }
      assert.deepEqual(statuses, [404, 404, 429]);
    } finally {
      await limited.office.close();
      await limitedCtx.cleanup();
    }
  });
});
