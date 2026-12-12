import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { PROVIDERS } from '../../src/modules/groups/group.types.ts';
import { newGroupDocument } from '../../src/modules/groups/onboarding.documents.ts';
import { newCategoryDocument } from '../../src/modules/product-categories/categories.document.ts';
import { blankProduct } from '../../src/modules/products/products.document.ts';
import { newPlaceDocument } from '../../src/shared/legacy-write/defaults.ts';
import {
  INERT_CATALOG_INTEGRATION_FLAG,
  INERT_CATALOG_INTEGRATION_PATH,
  INERT_GROUP_INTEGRATION,
  INERT_INTEGRATION_KEY,
  INERT_INTEGRATION_VARIANT_KEY,
  INERT_PLACE_INTEGRATION,
} from '../../src/shared/legacy-write/inert-integration.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';

describe('the inert integration placeholder of the legacy POS', () => {
  it('is exactly the shape the legacy writes, frozen, and it is not a provider of the group', () => {
    assert.equal(INERT_INTEGRATION_KEY, 'easyappear');
    assert.equal(INERT_INTEGRATION_VARIANT_KEY, 'easyAppear');
    assert.deepEqual(INERT_GROUP_INTEGRATION, { status: false, apiKey: null });
    assert.deepEqual(INERT_PLACE_INTEGRATION, { status: false, appToken: null });
    assert.equal(INERT_CATALOG_INTEGRATION_FLAG, false);
    assert.equal(INERT_CATALOG_INTEGRATION_PATH, 'integrations.easyappear');
    assert.ok(Object.isFrozen(INERT_GROUP_INTEGRATION) && Object.isFrozen(INERT_PLACE_INTEGRATION));
    assert.ok(!(PROVIDERS as readonly string[]).includes(INERT_INTEGRATION_KEY));
  });

  it('is born switched off in a new group, a new place, a new product and a new category', () => {
    const ids = { priceList: 'pl', measureUnit: 'mu', loadRule: 'r1', unloadRule: 'r2', returnRule: 'r3' };
    const group = newGroupDocument({ id: new ObjectId(), name: 'G', dealerId: null, demo: false, features: {}, taxes: [], ids, filesHost: '', apiKey: 'k', now: new Date() });
    const groupIntegrations = (group['settings'] as Document)['integrations'] as Document;
    assert.deepEqual(groupIntegrations[INERT_INTEGRATION_KEY], { status: false, apiKey: null });
    assert.notEqual(groupIntegrations[INERT_INTEGRATION_KEY], INERT_GROUP_INTEGRATION, 'a copy, so the constant is never shared with a document');

    const place = newPlaceDocument(new ObjectId(), fixtureId('group', 1), { name: 'x', companyId: fixtureId('company', 1) }, new Date());
    assert.deepEqual((place['integrations'] as Document)[INERT_INTEGRATION_KEY], { status: false, appToken: null });
    assert.notEqual((place['integrations'] as Document)[INERT_INTEGRATION_KEY], INERT_PLACE_INTEGRATION);

    const product = blankProduct({ id: new ObjectId(), type: 'product', isModifier: false, now: new Date() });
    assert.deepEqual(product['integrations'], { floodOrders: false, [INERT_INTEGRATION_KEY]: false, yellgo: false, leggimenu: false });

    const category = newCategoryDocument({ id: new ObjectId(), parentId: null, language: 'it', body: { name: { it: 'C' } }, places: [], images: {}, now: new Date() } as never);
    assert.deepEqual(category['integrations'], { floodOrders: false, [INERT_INTEGRATION_KEY]: false, yellgo: false, leggimenu: false });
  });
});
