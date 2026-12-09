import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { movementsConditions, movementsFilter, movementsPerimeter } from '../../src/modules/warehouse/warehouse.filters.ts';

/** The conditions of the list of the movements (step MG1): the perimeter of the role, the filters of the request and the position of the cursor. */
const id = new ObjectId();
const either = { $in: [id, id.toHexString()] };

describe('the perimeter of the movements', () => {
  it('is the whole group for a platform, a dealer and a group administrator, the companies of a company administrator, the places of a place administrator and nothing for the others', () => {
    for (const scope of [{ kind: 'platform' }, { kind: 'dealer', groupIds: new Set<string>() }, { kind: 'group', groupId: id }] as const) {
      assert.deepEqual(movementsPerimeter(scope), {});
    }
    assert.deepEqual(movementsPerimeter({ kind: 'companies', groupId: id, companyIds: [id], placeIds: [] }), { companyId: { $in: [id, id.toHexString()] } });
    assert.deepEqual(movementsPerimeter({ kind: 'places', groupId: id, placeIds: [id] }), { placeId: { $in: [id, id.toHexString()] } });
    assert.deepEqual(movementsPerimeter({ kind: 'none' }), { _id: { $in: [] } });
  });
});

describe('the conditions of the movements', () => {
  it('asks only for a valid date when there is no filter', () => {
    assert.deepEqual(movementsConditions({}), [{ date: { $type: 'date' } }]);
  });

  it('adds one condition for each filter, ids as objects and as text, the period closed on the left and open on the right', () => {
    const from = new Date('2026-06-01T00:00:00Z');
    const to = new Date('2026-07-01T00:00:00Z');
    assert.deepEqual(
      movementsConditions({ dateFrom: from, dateTo: to, type: 'LT', ruleId: 'r1', companyId: id, placeId: id, storageId: id, supplierId: id, productId: id, origin: 'manual', inventoryId: id }),
      [
        { date: { $type: 'date', $gte: from, $lt: to } },
        { type: 'LT' },
        { 'rule.id': 'r1' },
        { companyId: either },
        { placeId: either },
        { storageId: either },
        { supplierId: either },
        { 'records.product._id': either },
        { 'origin.kind': 'manual' },
        { 'floodCloud.inventory.id': id },
      ],
    );
  });

  it('reads the movements of the legacy as the ones that have no origin', () => {
    assert.deepEqual(movementsConditions({ origin: 'legacy' }).at(-1), { origin: { $exists: false } });
  });
});

describe('the whole condition of a read', () => {
  it('has the perimeter first and the position after the cursor last', () => {
    const date = new Date('2026-06-15T10:00:00Z');
    assert.deepEqual(movementsFilter({ kind: 'group', groupId: id }, {}, null), { $and: [{}, { date: { $type: 'date' } }] });
    assert.deepEqual(movementsFilter({ kind: 'group', groupId: id }, {}, { date, id }).$and!.at(-1), { $or: [{ date: { $lt: date } }, { date, _id: { $lt: id } }] });
  });
});
