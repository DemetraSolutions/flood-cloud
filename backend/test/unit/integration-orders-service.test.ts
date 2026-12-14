import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createIntegrationOrdersService } from '../../src/modules/integration-orders/integration-orders.service.ts';
import type { IntegrationOrdersRepository } from '../../src/modules/integration-orders/integration-orders.repository.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';

describe('the service of the orders of the integrations', () => {
  it('shows an order for a user that no longer exists, with the default language for the names', async () => {
    const groupId = new ObjectId();
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    const id = new ObjectId();
    const repository = {
      findOne: async () => ({ _id: id, placeId: new ObjectId() }),
      placeNames: async () => new Map<string, string>(),
      productNames: async () => new Map<string, string | null>(),
    } as unknown as IntegrationOrdersRepository;
    const service = createIntegrationOrdersService({ repository, users: { findById: async () => null }, events: { presences: async () => [] }, now: () => 0 });
    const detail = await service.get(principal, access, id);
    assert.equal(detail.id, id.toHexString());
  });
});
