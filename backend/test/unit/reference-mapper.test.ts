import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toGroupReference } from '../../src/modules/reference/reference.mapper.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';

const _id = fixtureId('group', 1);
const NONE = { active: 0, trashed: 0 };
const ZERO = { companies: NONE, places: NONE, users: NONE };

describe('reference mapper', () => {
  it('maps a group by allowlist: only a true status is active, only a true trash is trashed', () => {
    assert.deepEqual(toGroupReference({ _id, name: 'G', status: true, trash: false, apiKey: 'secret' }, ZERO), { id: _id.toHexString(), name: 'G', status: 'active', trashed: false, trashedAt: null, dealerId: null, demo: false, createdAt: null, plan: null, expirationDate: null, counts: ZERO });
    assert.deepEqual(toGroupReference({ _id, name: 5, status: 'true', trash: 'yes' }, ZERO), { id: _id.toHexString(), name: '', status: 'suspended', trashed: false, trashedAt: null, dealerId: null, demo: false, createdAt: null, plan: null, expirationDate: null, counts: ZERO });
    assert.deepEqual(toGroupReference({ _id, status: false, trash: true }, ZERO), { id: _id.toHexString(), name: '', status: 'suspended', trashed: true, trashedAt: null, dealerId: null, demo: false, createdAt: null, plan: null, expirationDate: null, counts: ZERO });
    // The date of the trash: a valid date is an ISO string; anything else is none.
    assert.equal(toGroupReference({ _id, trash: true, trashDate: new Date('2026-11-17T09:30:00.000Z') }, ZERO).trashedAt, '2026-11-17T09:30:00.000Z');
    for (const junk of [undefined, null, '2026-11-17', new Date('nope')]) {
      assert.equal(toGroupReference({ _id, trash: true, trashDate: junk }, ZERO).trashedAt, null);
    }
    // The creation date, the plan and the end of the license (legacy, read only): valid dates are ISO strings and the plan is the stored string, as it is (a historical value too); anything else is none.
    const full = toGroupReference({ _id, insertDate: new Date('2025-01-02T03:04:05.000Z'), plan: 'enterprice', expirationDate: new Date('2027-03-01T00:00:00.000Z') }, ZERO);
    assert.deepEqual([full.createdAt, full.plan, full.expirationDate], ['2025-01-02T03:04:05.000Z', 'enterprice', '2027-03-01T00:00:00.000Z']);
    assert.equal(toGroupReference({ _id, plan: '' }, ZERO).plan, '');
    for (const junk of [undefined, null, '2027-03-01', new Date('nope')]) {
      const row = toGroupReference({ _id, insertDate: junk, expirationDate: junk }, ZERO);
      assert.deepEqual([row.createdAt, row.expirationDate], [null, null]);
      assert.equal(toGroupReference({ _id, plan: junk === '2027-03-01' ? 5 : junk }, ZERO).plan, null);
    }
  });
});
