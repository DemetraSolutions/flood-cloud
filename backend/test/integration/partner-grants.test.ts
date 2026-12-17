import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPartnerWorld } from '../helpers/partner.ts';
import type { PartnerWorld } from '../helpers/partner.ts';

let ctx: TestDatabases;
let world: PartnerWorld;
const call = (...args: Parameters<PartnerWorld['as']['call']>) => world.as.call(...args);
const grants = () => ctx.databases.common().collection('integratorGrants');
const hex = (id: ObjectId) => id.toHexString();
const path = (index: number, rest = '') => `/groups/${hex(world.group(index).groupId)}${rest}`;
const sa = (index = 0) => world.group(index).sa;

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
  await ctx.databases.common().collection('places').updateMany({}, { $set: { trash: false } });
  world.office.activity.entries.length = 0;
});

describe('the grants of a group', () => {
  it('lets the group administrator grant what the integrator may hold, to all the places or to some', async () => {
    const made = await world.register({ name: 'Table Pay' });
    const place = hex(world.group(0).ownPlaceId);
    const reply = await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'], placeIds: [place] });
    assert.equal(reply.status, 201);
    const data = reply.body.data;
    assert.equal(reply.headers.get('location'), `/v1${path(0, '/integrator-grants')}/${data.id}`);
    assert.deepEqual(data.permissions, ['tableBills:read']);
    assert.deepEqual(data.placeIds, [place]);
    assert.equal(data.integratorName, 'Table Pay');
    assert.deepEqual(data.grantedBy, { id: hex(sa()), role: 'SA', onBehalf: false });
    const event = world.office.activity.entries.find((entry) => entry.action === 'integratorGrant.created');
    assert.equal(event?.groupId?.toHexString(), hex(world.group(0).groupId));
    assert.deepEqual(event?.metadata, { integratorId: made.id, integratorName: 'Table Pay', permissions: 'tableBills:read', placeCount: 1, onBehalf: false });
    const all = await world.register({ name: 'Other' });
    const wide = await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: all.id, permissions: ['tableBills:read'] });
    assert.equal(wide.body.data.placeIds, null);
    assert.equal(world.office.activity.entries.find((entry) => entry.metadata?.['integratorName'] === 'Other')?.metadata?.['placeCount'], 0);
  });

  it('never opens to the company and place administrators, the other group administrator and an unknown group', async () => {
    const made = await world.register();
    const body = { integratorId: made.id, permissions: ['tableBills:read'] };
    for (const actor of [world.group(0).ca, world.group(0).pa]) {
      assert.equal((await call(actor, 'POST', path(0, '/integrator-grants'), body)).status, 403);
      assert.equal((await call(actor, 'GET', path(0, '/integrator-grants'))).status, 403);
    }
    assert.equal((await call(sa(1), 'POST', path(0, '/integrator-grants'), body)).status, 404);
    assert.equal((await call(sa(1), 'GET', path(0, '/integrator-grants'))).status, 404);
    assert.equal(await grants().countDocuments(), 0);
  });

  it('lets the PSA and the dealer act on behalf of a group, with the password, and says so', async () => {
    const made = await world.register();
    for (const [actor, role] of [[world.office.cluster.psa, 'PSA'], [world.office.cluster.dealerA, 'D']] as const) {
      await grants().deleteMany({});
      const body = { integratorId: made.id, permissions: ['tableBills:read'] };
      assert.equal((await call(actor, 'POST', path(0, '/integrator-grants'), body)).status, 422);
      assert.equal((await call(actor, 'POST', path(0, '/integrator-grants'), { ...body, password: 'wrong' })).status, 403);
      assert.equal(await grants().countDocuments(), 0);
      const done = await call(actor, 'POST', path(0, '/integrator-grants'), { ...body, password: TEST_PASSWORD });
      assert.equal(done.status, 201);
      assert.deepEqual(done.body.data.grantedBy, { id: hex(actor), role, onBehalf: true });
      const event = world.office.activity.entries.filter((entry) => entry.action === 'integratorGrant.created').at(-1);
      assert.equal(event?.metadata?.['onBehalf'], true);
    }
    // A dealer of another dealer's group is hidden, not refused.
    const other = await call(world.office.cluster.dealerB, 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'], password: TEST_PASSWORD });
    assert.equal(other.status, 404);
  });

  it('refuses a permission above the maximum of the integrator, an integrator that is not active or unknown, a place of another group or in the trash, a duplicate place', async () => {
    const made = await world.register({ maxPermissions: ['tableBills:read'] });
    const create = (body: Record<string, unknown>) => call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'], ...body });
    const above = await create({ permissions: ['tableBills:read', 'tablePayments:write'] });
    assert.deepEqual(above.body.error.details, [{ field: 'permissions.1', issue: 'notAllowed' }]);
    const own = hex(world.group(0).ownPlaceId);
    assert.deepEqual((await create({ placeIds: [hex(world.group(1).ownPlaceId)] })).body.error.details, [{ field: 'placeIds.0', issue: 'incorrect' }]);
    assert.deepEqual((await create({ placeIds: [own, own] })).body.error.details, [{ field: 'placeIds.1', issue: 'incorrect' }]);
    await ctx.databases.common().collection('places').updateOne({ _id: world.group(0).ownPlaceId }, { $set: { trash: true } });
    assert.equal((await create({ placeIds: [own] })).status, 422);
    assert.equal((await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: new ObjectId().toHexString(), permissions: ['tableBills:read'] })).status, 422);
    await call(world.office.cluster.psa, 'POST', `/integrators/${made.id}/suspend`, { password: TEST_PASSWORD });
    assert.deepEqual((await create({})).body.error.details, [{ field: 'integratorId', issue: 'incorrect' }]);
    assert.equal(await grants().countDocuments(), 0);
    assert.equal((await create({ permissions: [] })).status, 422);
    assert.equal((await create({ placeIds: [] })).status, 422);
  });

  it('refuses a second active grant of the same integrator, and allows a new one after the revocation', async () => {
    const made = await world.register();
    const id = await world.grant(made.id, 0);
    const duplicate = await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'] });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body.error.details, [{ field: 'integratorId', issue: 'taken' }]);
    assert.equal((await call(sa(), 'POST', path(0, `/integrator-grants/${id}/revoke`), {})).status, 200);
    assert.equal((await call(sa(), 'POST', path(0, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'] })).status, 201);
    // The same integrator in another group is a grant of its own.
    assert.equal((await call(sa(1), 'POST', path(1, '/integrator-grants'), { integratorId: made.id, permissions: ['tableBills:read'] })).status, 201);
  });

  it('lists the grants of the group only, with a cursor and a status filter, and the integrators the group may choose', async () => {
    const one = await world.register({ name: 'One' });
    const two = await world.register({ name: 'Two' });
    const three = await world.register({ name: 'Three', maxPermissions: ['tablePayments:read'] });
    await call(world.office.cluster.psa, 'POST', `/integrators/${three.id}/suspend`, { password: TEST_PASSWORD });
    const first = await world.grant(one.id, 0);
    await world.grant(two.id, 0);
    await world.grant(one.id, 1);
    await call(sa(), 'POST', path(0, `/integrator-grants/${first}/revoke`), {});
    const all = await call(sa(), 'GET', path(0, '/integrator-grants'));
    assert.equal(all.body.data.length, 2);
    assert.ok(all.body.data.every((grant: { integratorName: string }) => ['One', 'Two'].includes(grant.integratorName)));
    const paged = await call(sa(), 'GET', path(0, '/integrator-grants?limit=1'));
    assert.equal(paged.body.data.length, 1);
    const next = await call(sa(), 'GET', path(0, `/integrator-grants?limit=1&cursor=${encodeURIComponent(paged.body.page.next)}`));
    assert.equal(next.body.data.length, 1);
    assert.notEqual(next.body.data[0].id, paged.body.data[0].id);
    const active = await call(sa(), 'GET', path(0, '/integrator-grants?status=active'));
    assert.deepEqual(active.body.data.map((grant: { integratorName: string }) => grant.integratorName), ['Two']);
    const available = await call(sa(), 'GET', path(0, '/available-integrators?q=t'));
    assert.deepEqual(available.body.data.map((item: { name: string }) => item.name).sort(), ['One', 'Two']);
    assert.deepEqual(Object.keys(available.body.data[0]).sort(), ['id', 'legalName', 'maxPermissions', 'name', 'termsVersion']);
    assert.equal((await call(world.group(0).ca, 'GET', path(0, '/available-integrators'))).status, 403);
  });

  it('shows no name for the grant of an integrator that is gone', async () => {
    const made = await world.register();
    await world.grant(made.id, 0);
    await ctx.databases.common().collection('integrators').deleteMany({});
    const listed = await call(sa(), 'GET', path(0, '/integrator-grants'));
    assert.equal(listed.body.data[0].integratorName, null);
  });

  it('changes a grant and records the fields; a request with no change writes nothing; the maximum is checked again', async () => {
    const made = await world.register({ maxPermissions: ['tableBills:read', 'tablePayments:read'] });
    const id = await world.grant(made.id, 0);
    const grantPath = path(0, `/integrator-grants/${id}`);
    world.office.activity.entries.length = 0;
    const own = hex(world.group(0).ownPlaceId);
    const changed = await call(sa(), 'PATCH', grantPath, { permissions: ['tablePayments:read', 'tableBills:read'], placeIds: [own] });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.body.data.placeIds, [own]);
    assert.equal(world.office.activity.entries.find((entry) => entry.action === 'integratorGrant.updated')?.metadata?.['fields'], 'permissions,placeIds');
    world.office.activity.entries.length = 0;
    const same = await call(sa(), 'PATCH', grantPath, { permissions: ['tableBills:read', 'tablePayments:read'], placeIds: [own] });
    assert.equal(same.status, 200);
    assert.equal(world.office.activity.entries.length, 0);
    const toAll = await call(sa(), 'PATCH', grantPath, { placeIds: null });
    assert.equal(toAll.body.data.placeIds, null);
    assert.equal((await call(sa(), 'PATCH', grantPath, { placeIds: null })).status, 200);
    const widerList = await call(sa(), 'PATCH', grantPath, { placeIds: [own, hex(world.group(0).otherPlaceId)] });
    assert.equal(widerList.body.data.placeIds.length, 2);
    const reordered = await call(sa(), 'PATCH', grantPath, { placeIds: [hex(world.group(0).otherPlaceId), own] });
    assert.equal(reordered.status, 200);
    const different = await call(sa(), 'PATCH', grantPath, { placeIds: [own, hex(world.group(0).otherPlaceId).replace(/.$/, '0')] });
    assert.equal(different.status, 422);
    assert.equal((await call(sa(), 'PATCH', grantPath, { permissions: ['tablePayments:write'] })).status, 422);
    assert.equal((await call(sa(), 'PATCH', grantPath, {})).status, 422);
    assert.equal((await call(sa(), 'PATCH', path(0, `/integrator-grants/${new ObjectId().toHexString()}`), { placeIds: null })).status, 404);
    assert.equal((await call(sa(1), 'PATCH', grantPath, { placeIds: null })).status, 404);
    // On behalf: password needed.
    assert.equal((await call(world.office.cluster.psa, 'PATCH', grantPath, { placeIds: null })).status, 422);
    assert.equal((await call(world.office.cluster.psa, 'PATCH', grantPath, { placeIds: null, password: TEST_PASSWORD })).status, 200);
    assert.equal((await call(world.group(0).ca, 'PATCH', grantPath, { placeIds: null })).status, 403);
  });

  it('cannot widen a grant of an integrator that is gone or whose maximum shrank', async () => {
    const made = await world.register({ maxPermissions: ['tableBills:read', 'tablePayments:read'] });
    const id = await world.grant(made.id, 0, { permissions: ['tableBills:read', 'tablePayments:read'] });
    await call(world.office.cluster.psa, 'PATCH', `/integrators/${made.id}`, { maxPermissions: ['tableBills:read'], password: TEST_PASSWORD });
    const widen = await call(sa(), 'PATCH', path(0, `/integrator-grants/${id}`), { permissions: ['tableBills:read', 'tablePayments:read'] });
    assert.equal(widen.status, 422);
    await ctx.databases.common().collection('integrators').deleteMany({});
    const gone = await call(sa(), 'PATCH', path(0, `/integrator-grants/${id}`), { permissions: ['tableBills:read'] });
    assert.equal(gone.status, 422);
  });

  it('refuses to change a revoked grant; revoking is idempotent and records once', async () => {
    const made = await world.register();
    const id = await world.grant(made.id, 0);
    const revokePath = path(0, `/integrator-grants/${id}/revoke`);
    world.office.activity.entries.length = 0;
    const revoked = await call(sa(), 'POST', revokePath);
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.data.status, 'revoked');
    assert.deepEqual(revoked.body.data.revokedBy, { id: hex(sa()), role: 'SA', onBehalf: false });
    const again = await call(sa(), 'POST', revokePath, {});
    assert.equal(again.status, 200);
    assert.equal(world.office.activity.entries.filter((entry) => entry.action === 'integratorGrant.revoked').length, 1);
    assert.equal((await call(sa(), 'PATCH', path(0, `/integrator-grants/${id}`), { placeIds: null })).status, 409);
    assert.equal((await call(sa(), 'POST', path(0, `/integrator-grants/${new ObjectId().toHexString()}/revoke`), {})).status, 404);
    assert.equal((await call(world.office.cluster.psa, 'POST', revokePath, {})).status, 422);
    assert.equal((await call(world.office.cluster.psa, 'POST', revokePath, { password: TEST_PASSWORD })).status, 200);
    assert.equal((await call(world.group(0).pa, 'POST', revokePath, {})).status, 403);
  });
});
