import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { buildActivityDocument } from '../../src/shared/activity-log/activity-log.ts';

const actor = { kind: 'user', id: new ObjectId(), role: 'SA' } as const;

describe('the activity log of the manual tagging of the CRM', () => {
  it('accepts every key the single and the bulk tagging write, the completion flag of a bulk that failed half way included', () => {
    const metadata = { tagIds: 'a,b', added: 1, removed: 1, customers: 3, applied: 2, notFound: 1, skipped: 0, complete: false };
    for (const action of ['crm.customerTagged', 'crm.customersTagged'] as const) {
      const entry = { category: 'data', action, outcome: 'success', actor, metadata } as const;
      assert.deepEqual(buildActivityDocument(entry, new Date(0), 1).metadata, metadata, action);
    }
  });
});
