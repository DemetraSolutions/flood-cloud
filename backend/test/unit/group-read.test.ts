import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { groupAccessFor, requireApiKeyGroupAccess, requireGroupAccess, requireGroupAccesses, requireStoreGroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { recallGroupRead, rememberGroupRead } from '../../src/shared/security/scope/group-read.ts';
import type { GroupAccessInfo } from '../../src/shared/security/scope/groups.repository.ts';
import type { ApiKeyPrincipal, AuthPrincipal, StorePrincipal } from '../../src/shared/security/scope/principal.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const g1 = fixtureId('group', 1);
const g2 = fixtureId('group', 2);
const hex = (id: ObjectId): string => id.toHexString();
const response = (locals: Record<string, unknown> = {}): Response => ({ locals }) as unknown as Response;
/** The state of a group as the authentication read it, on a cluster no database read of these tests ever returns. */
const readOf = (groupId: ObjectId, availability: 'available' | 'unavailable' = 'available'): GroupAccessInfo => ({ availability, group: { _id: groupId, dataCluster: 'from-authentication' } });

/** A group lookup that counts its reads and answers with a cluster of its own, so a test can tell where an access came from. */
function countingGroups() {
  const asked: string[] = [];
  return {
    asked,
    groups: {
      findAccess: async (id: ObjectId): Promise<GroupAccessInfo | null> => (asked.push(hex(id)), { availability: 'available', group: { _id: id, dataCluster: 'from-database' } }),
      resolveCluster: (group: { dataCluster?: unknown }) => group.dataCluster as string,
    },
  };
}

describe('the read of a group kept for one request', () => {
  it('gives back what was stored for exactly that group, whatever the instance of the id', () => {
    const res = response();
    const info = readOf(g1);
    rememberGroupRead(res, g1, info);
    assert.equal(recallGroupRead(res, g1), info);
    assert.equal(recallGroupRead(res, new ObjectId(hex(g1))), info);
    assert.ok(Object.isFrozen(res.locals.groupRead));
  });

  it('gives back nothing for another group, and nothing when nothing was stored', () => {
    const res = response();
    assert.equal(recallGroupRead(res, g1), undefined);
    rememberGroupRead(res, g1, readOf(g1));
    assert.equal(recallGroupRead(res, g2), undefined);
    assert.equal(recallGroupRead(response(), g1), undefined, 'another request has nothing');
  });

  it('ignores a look-alike it did not store, even for the right group', () => {
    const res = response({ groupRead: Object.freeze({ groupId: g1, info: readOf(g1) }) });
    assert.equal(recallGroupRead(res, g1), undefined);
  });

  it('refuses to store a document that is not the one of the group that was read', () => {
    const res = response();
    assert.throws(() => rememberGroupRead(res, g1, readOf(g2)), /other than the one that was read/);
    assert.equal(res.locals.groupRead, undefined);
  });

  it('gives back nothing when the stored document is no longer the one of the group asked for', () => {
    const res = response();
    const group = { _id: g1 };
    rememberGroupRead(res, g1, { availability: 'available', group });
    group._id = g2;
    assert.equal(recallGroupRead(res, g1), undefined);
    assert.equal(recallGroupRead(res, g2), undefined);
  });
});

describe('the group access check and the read of the authentication (isolation)', () => {
  const sa = principalOf('SA', { groupId: g1 });
  const psa = principalOf('PSA');
  const dealer = principalOf('D', { dealerGroupIds: [g1, g2] });

  /** Runs `requireGroupAccess` for a path group, with what the authentication stored for `stored` (if any). */
  const path = async (principal: AuthPrincipal, requested: ObjectId, stored?: GroupAccessInfo) => {
    const { asked, groups } = countingGroups();
    const res = response({ auth: principal });
    if (stored !== undefined) {
      rememberGroupRead(res, stored.group._id, stored);
    }
    let error: unknown;
    try {
      await requireGroupAccess(groups)({ params: { groupId: hex(requested) } } as unknown as Request, res, () => undefined);
    } catch (thrown) {
      error = thrown;
    }
    return { asked, access: res.locals.groupAccess as GroupAccess | undefined, code: (error as { code?: string } | undefined)?.code };
  };

  it('uses the read of the authentication, without a second read, when the group is exactly the same', async () => {
    const own = await path(sa, g1, readOf(g1));
    assert.deepEqual(own.asked, []);
    assert.deepEqual([hex(own.access!.groupId), own.access!.clusterId, own.access!.crossGroup], [hex(g1), 'from-authentication', false]);
  });

  it('reads the database, as before, when the authentication stored nothing', async () => {
    const own = await path(sa, g1);
    assert.deepEqual(own.asked, [hex(g1)]);
    assert.equal(own.access!.clusterId, 'from-database');
  });

  it('never uses the read of one group for another: a PSA and a dealer asking for another group get that group, read from the database', async () => {
    for (const principal of [psa, dealer]) {
      const other = await path(principal, g2, readOf(g1));
      assert.deepEqual(other.asked, [hex(g2)], principal.role);
      assert.deepEqual([hex(other.access!.groupId), other.access!.clusterId], [hex(g2), 'from-database'], principal.role);
    }
  });

  it('never lets the stored read widen the perimeter: a SA asking for another group is refused before anything is read or recalled', async () => {
    const foreign = await path(sa, g2, readOf(g2));
    assert.deepEqual([foreign.code, foreign.access, foreign.asked], ['NOT_FOUND', undefined, []]);
    const own = await path(sa, g2, readOf(g1));
    assert.deepEqual([own.code, own.access, own.asked], ['NOT_FOUND', undefined, []]);
  });

  it('applies to the stored read the same rule as to a fresh one: a group that is not available is 404 for everybody but the PSA', async () => {
    const refused = await path(sa, g1, readOf(g1, 'unavailable'));
    assert.deepEqual([refused.code, refused.access, refused.asked], ['NOT_FOUND', undefined, []]);
    const allowed = await path(psa, g1, readOf(g1, 'unavailable'));
    assert.deepEqual([allowed.code, hex(allowed.access!.groupId), allowed.asked], [undefined, hex(g1), []]);
  });

  it('ignores a look-alike placed in the request by anything but the authentication', async () => {
    const { asked, groups } = countingGroups();
    const res = response({ auth: sa, groupRead: Object.freeze({ groupId: g1, info: readOf(g1) }) });
    await requireGroupAccess(groups)({ params: { groupId: hex(g1) } } as unknown as Request, res, () => undefined);
    assert.deepEqual([asked, res.locals.groupAccess!.clusterId], [[hex(g1)], 'from-database']);
  });

  it('follows the same rule for a store and for a public API key: the read of their own group only', async () => {
    const store = (groupId: ObjectId) => ({ kind: 'store', groupId, scope: { kind: 'store', groupId, companyId: fixtureId('company', 1), placeId: fixtureId('place', 1) } }) as unknown as StorePrincipal;
    const key = (groupId: ObjectId) => ({ kind: 'apiKey', groupId }) as unknown as ApiKeyPrincipal;
    for (const [name, handlerOf, locals] of [
      ['store', requireStoreGroupAccess, (groupId: ObjectId) => ({ store: store(groupId) })],
      ['apiKey', requireApiKeyGroupAccess, (groupId: ObjectId) => ({ apiKey: key(groupId) })],
    ] as const) {
      const same = countingGroups();
      const sameRes = response(locals(g1));
      rememberGroupRead(sameRes, g1, readOf(g1));
      await handlerOf(same.groups)({} as Request, sameRes, () => undefined);
      assert.deepEqual([same.asked, hex(sameRes.locals.groupAccess!.groupId), sameRes.locals.groupAccess!.clusterId], [[], hex(g1), 'from-authentication'], name);

      const other = countingGroups();
      const otherRes = response(locals(g2));
      rememberGroupRead(otherRes, g1, readOf(g1));
      await handlerOf(other.groups)({} as Request, otherRes, () => undefined);
      assert.deepEqual([other.asked, hex(otherRes.locals.groupAccess!.groupId), otherRes.locals.groupAccess!.clusterId], [[hex(g2)], hex(g2), 'from-database'], name);
    }
  });

  it('is not used by the checks that are not the one of a single group of a request: the groups of a body and the port of the integrations always read', async () => {
    const bulk = countingGroups();
    const res = response({ auth: psa });
    rememberGroupRead(res, g1, readOf(g1));
    await requireGroupAccesses(bulk.groups, () => [g1, g2], () => undefined)({ method: 'POST' } as Request, res, () => undefined);
    assert.deepEqual(bulk.asked, [hex(g1), hex(g2)]);
    assert.deepEqual([...res.locals.groupAccesses!.values()].map((access) => access!.clusterId), ['from-database', 'from-database']);
    const port = countingGroups();
    assert.equal((await groupAccessFor(port.groups, sa, hex(g1)))!.clusterId, 'from-database');
    assert.deepEqual(port.asked, [hex(g1)]);
  });
});
