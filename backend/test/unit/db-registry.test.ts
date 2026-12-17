import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { CALENDAR_OWNED_FIELDS, COLLECTIONS, CONTACTS_OWNED_FIELDS, DOCUMENTS_OWNED_FIELDS, GROUPS_INSERT_ONLY_FIELDS, QUEUE_DOCUMENTS_OWNED_FIELDS, PRODUCTS_CATEGORIES_OWNED_FIELDS, PRODUCTS_CATEGORIES_OWNED_TREES, GROUPS_OWNED_FIELDS, ROOMS_OWNED_FIELDS, SALES_OWNED_FIELDS, TABLE_RESERVATION_OWNED_FIELDS, USERS_OWNED_FIELDS, WAREHOUSE_OWNED_FIELDS, registeredCollectionNames, validateRegistry } from '../../src/db/collections.ts';
import { POS_CLOSURES_OWNED_FIELDS, POS_SHIFT_OWNED_FIELDS, POS_WORKSHIFT_OWNED_FIELDS } from '../../src/modules/pos-records/pos-records.kinds.ts';
import { CHECKOUT_KEYS } from '../../src/modules/store-table-states/store-table-states.allowlists.ts';
import { SESSIONS_INDEXES } from '../../src/db/sessions-schema.ts';
import { DEALERS_INDEXES } from '../../src/db/dealers-schema.ts';
import type { CollectionRegistry } from '../../src/db/collections.ts';
import { INERT_CATALOG_INTEGRATION_PATH } from '../../src/shared/legacy-write/inert-integration.ts';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

async function sourceFiles(dir: string = SRC): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : Promise.resolve(entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []),
    ),
  );
  return nested.flat();
}

describe('collection registry', () => {
  it('registers the shared legacy collections (users writable on owned fields only) and the new ones with their indexes', () => {
    assert.deepEqual(Object.keys(COLLECTIONS.common).sort(), ['activityEvents', 'apiKeys', 'apiUsage', 'billingClosures', 'companies', 'countries', 'dealers', 'groups', 'idempotencyKeys', 'integratorAssertionJtis', 'integratorGrants', 'integratorProofJtis', 'integratorTokens', 'integrators', 'mcpOAuthClients', 'mcpOAuthGrants', 'mcpOAuthRequests', 'mcpTokens', 'places', 'rateLimits', 'reserve_with_google', 'sessions', 'settings', 'storeActivationCodes', 'storeChannels', 'storeKeys', 'syncIssues', 'tablePaymentProviders', 'tablePaymentRefs', 'tableQrKeys', 'tobaccos', 'userCredentials', 'users']);
    assert.deepEqual(Object.keys(COLLECTIONS.group).sort(), ['calendar', 'calendar_locks', 'companies', 'contacts', 'contacts_groups', 'crm_customer_tags', 'crm_locks', 'crm_segments', 'crm_tags', 'document_counters', 'documents', 'email_templates', 'fidelity_cards', 'fidelity_cards_movements', 'files', 'integration_orders', 'logs_rooms', 'passive_invoice_files', 'places', 'pos_clousures', 'pos_gameswin', 'pos_shift', 'pos_workshift', 'products', 'products_attributes', 'products_brands', 'products_categories', 'products_departments', 'rooms', 'sales', 'sales_tombstones', 'store_event_counters', 'store_events', 'table_bill_ledgers', 'table_payments', 'table_reservation', 'warehouse', 'warehouse_inventories', 'warehouse_inventory_counts', 'warehouse_storage_resets']);
    for (const [name, spec] of [...Object.entries(COLLECTIONS.common), ...Object.entries(COLLECTIONS.group)]) {
      const isMirror = ['companies', 'places'].includes(name) && COLLECTIONS.common[name as 'companies' | 'places'] === spec;
      const expected = isMirror
        ? 'mirror'
        : ['activityEvents', 'apiKeys', 'apiUsage', 'billingClosures', 'calendar_locks', 'crm_customer_tags', 'crm_locks', 'crm_segments', 'crm_tags', 'dealers', 'document_counters', 'idempotencyKeys', 'integratorAssertionJtis', 'integratorGrants', 'integratorProofJtis', 'integratorTokens', 'integrators', 'mcpOAuthClients', 'mcpOAuthGrants', 'mcpOAuthRequests', 'mcpTokens', 'passive_invoice_files', 'rateLimits', 'sales_tombstones', 'sessions', 'settings', 'storeActivationCodes', 'storeChannels', 'store_event_counters', 'store_events', 'storeKeys', 'syncIssues', 'tablePaymentProviders', 'tablePaymentRefs', 'tableQrKeys', 'table_bill_ledgers', 'table_payments', 'userCredentials', 'warehouse_inventories', 'warehouse_inventory_counts', 'warehouse_storage_resets'].includes(name)
          ? 'new'
          : name === 'users' || name === 'groups' || name === 'reserve_with_google' || name === 'tobaccos' || name === 'countries' || (['calendar', 'companies', 'contacts', 'contacts_groups', 'email_templates', 'fidelity_cards', 'fidelity_cards_movements', 'files', 'integration_orders', 'places', 'products', 'products_attributes', 'products_brands', 'products_categories', 'products_departments', 'rooms', 'sales', 'table_reservation', 'warehouse', 'documents', 'pos_clousures', 'pos_shift', 'pos_workshift'].includes(name) && !isMirror)
            ? 'legacy-write'
            : 'legacy-read';
      assert.equal(spec.ownership, expected, name);
    }
    assert.deepEqual(
      COLLECTIONS.common.users.indexes.map((index) => index.name),
      ['groupId_1_role_1', 'dealerId_1'],
    );
    for (const index of COLLECTIONS.common.users.indexes) {
      assert.equal('unique' in index || 'expireAfterSeconds' in index, false, index.name);
    }
    assert.deepEqual([...COLLECTIONS.common.tobaccos.ownedFields].sort(), ['barcodes', 'category', 'code', 'description', 'name', 'numPieces', 'price', 'priceKg', 'shortName', 'unitWeight']);
    assert.deepEqual(COLLECTIONS.common.tobaccos.indexes.map((index) => index.name), ['name_1', 'code_1']);
    assert.deepEqual([...COLLECTIONS.common.countries.ownedFields].sort(), ['areas', 'code', 'insertDate', 'name', 'updateDate']);
    assert.equal('indexes' in COLLECTIONS.common.countries, false, 'no unique index on the code until the count of duplicates in production is done');
    assert.deepEqual([...COLLECTIONS.group.email_templates.ownedFields].sort(), ['html', 'insertDate', 'name', 'text', 'updateDate']);
    assert.deepEqual([...COLLECTIONS.group.products_departments.ownedFields].sort(), ['code', 'description', 'groupId', 'insertDate', 'medias', 'name', 'noDiscount', 'placesAvailability', 'secondaryFiscalPrinter', 'status', 'tax', 'trash', 'updateDate']);
    assert.deepEqual([...COLLECTIONS.group.products_brands.ownedFields].sort(), ['description', 'insertDate', 'medias', 'name', 'placesAvailability', 'status', 'updateDate']);
    assert.deepEqual([...COLLECTIONS.group.products_categories.ownedFields].sort(), [...PRODUCTS_CATEGORIES_OWNED_FIELDS].sort());
    for (const tree of PRODUCTS_CATEGORIES_OWNED_TREES) {
      assert.ok(COLLECTIONS.group.products_categories.ownedFields.includes(tree), tree);
    }
    // The containers are owned leaf by leaf, `medias` below its images, `trash` never.
    for (const field of ['integrations', 'roomsSettings', 'availability', 'tgm', 'trash', INERT_CATALOG_INTEGRATION_PATH]) {
      assert.equal(COLLECTIONS.group.products_categories.ownedFields.includes(field), false, field);
    }
    assert.deepEqual([...COLLECTIONS.group.products_attributes.ownedFields].sort(), ['attributes', 'insertDate', 'name', 'updateDate']);
    // The contacts (step K1): the two containers are owned leaf by leaf, and what the legacy keeps dead or denormalized there is never owned.
    assert.deepEqual([...COLLECTIONS.group.contacts_groups.ownedFields].sort(), ['discountPercentage', 'insertDate', 'name', 'priceListId', 'updateDate']);
    assert.equal(COLLECTIONS.group.contacts.ownedFields, CONTACTS_OWNED_FIELDS);
    for (const field of ['fidelities', 'services', 'account.email', 'account.telephone', 'fattura_elettronica.pec', 'fattura_elettronica.richiedi_dati_ordine_acquisto', 'trash', 'trashDate', 'cGroupId', 'contactCode', 'companyLists']) {
      assert.ok(CONTACTS_OWNED_FIELDS.includes(field), field);
    }
    for (const field of ['account', 'account.password', 'account.tokens', 'password', 'tokens', 'cGroup', 'associatedCompany', 'fattura_elettronica', 'fidelities.points', 'fidelities.code']) {
      assert.equal(CONTACTS_OWNED_FIELDS.includes(field), false, field);
    }
    // The advanced cards (step F1): the code is written only at creation, the credit and the points only move with `$inc`, and the history is only inserted.
    assert.deepEqual([...COLLECTIONS.group.fidelity_cards.ownedFields].sort(), ['balance', 'cardTypeId', 'code', 'insertDate', 'pointsCollections', 'status', 'updateDate']);
    assert.deepEqual([...COLLECTIONS.group.fidelity_cards_movements.ownedFields].sort(), ['apiKeyId', 'balance', 'cardCode', 'cardId', 'date', 'points', 'pointsCollectionId', 'saleId', 'storeKeyId', 'type', 'userId']);
    // The sales (step VS4a): written in the shape of the legacy, on the owned fields, with the container of this backend; `status` (only to mark a sale gathered by a deferred invoice, step VS5) is owned, the unique key index is never declared here.
    // The state of the tables (step TV2): legacy-write with the fields this backend sets, and no declared index.
    assert.equal(COLLECTIONS.group.rooms.ownership, 'legacy-write');
    assert.equal(COLLECTIONS.group.rooms.ownedFields, ROOMS_OWNED_FIELDS);
    assert.equal('indexes' in COLLECTIONS.group.rooms, false);
    // The state of the tables (step TV3): a whole bill reduced to the allowlist (no `device`, no catalog data), the ids of the place and the company and the container of this backend.
    assert.deepEqual([...ROOMS_OWNED_FIELDS].sort(), [...CHECKOUT_KEYS, 'companyId', 'floodCloud', 'placeId'].sort());
    for (const field of ['table', 'products', 'customer', 'finalTotalCheckout', 'savedTimestamp', 'payments', 'companyId', 'placeId', 'floodCloud']) {
      assert.ok(ROOMS_OWNED_FIELDS.includes(field), field);
    }
    for (const field of ['device', 'tableFromParent', 'localSavedTimestamp', '_id', 'groupId']) {
      assert.equal(ROOMS_OWNED_FIELDS.includes(field), false, field);
    }
    assert.equal(COLLECTIONS.group.sales.ownership, 'legacy-write');
    // The closures, shifts and work shifts the till writes (step DOC10a): owned fields only, the unique key index is created at run time and never declared here.
    for (const [name, owned] of [['pos_clousures', POS_CLOSURES_OWNED_FIELDS], ['pos_shift', POS_SHIFT_OWNED_FIELDS], ['pos_workshift', POS_WORKSHIFT_OWNED_FIELDS]] as const) {
      assert.equal(COLLECTIONS.group[name].ownership, 'legacy-write', name);
      assert.equal(COLLECTIONS.group[name].ownedFields, owned, name);
      assert.equal('indexes' in COLLECTIONS.group[name], false, name);
    }
    assert.equal(COLLECTIONS.group.sales.ownedFields, SALES_OWNED_FIELDS);
    for (const field of ['userId', 'timestampId', 'customer', 'products', 'refund', 'fiscalState', 'sType', 'fiscalReceiptInfo', 'finalTotalCheckout', 'floodCloud', 'updateDate']) {
      assert.ok(SALES_OWNED_FIELDS.includes(field), field);
    }
    assert.ok(SALES_OWNED_FIELDS.includes('status'));
    for (const field of ['_id', 'floodCloud.key', 'metadata']) {
      assert.equal(SALES_OWNED_FIELDS.includes(field), false, field);
    }
    assert.equal('indexes' in COLLECTIONS.group.sales, false);
    assert.deepEqual(COLLECTIONS.group.calendar, { ownership: 'legacy-write', ownedFields: CALENDAR_OWNED_FIELDS });
    // The table reservations (step PT2): legacy-write on the owned fields (a field of `contact` at a time), no declared index; `provider` and (step OP4, only for a reservation of the public API) `reference` are written only at creation.
    assert.equal(COLLECTIONS.group.table_reservation.ownership, 'legacy-write');
    assert.equal(COLLECTIONS.group.table_reservation.ownedFields, TABLE_RESERVATION_OWNED_FIELDS);
    assert.equal('indexes' in COLLECTIONS.group.table_reservation, false);
    for (const field of ['placeId', 'timestampId', 'dateFrom', 'seats', 'status', 'tables', 'contact.email', 'floodCloud', 'received', 'reference']) {
      assert.ok(TABLE_RESERVATION_OWNED_FIELDS.includes(field), field);
    }
    for (const field of ['_id', 'contact', 'companyId', 'groupId', 'contact.birthday']) {
      assert.equal(TABLE_RESERVATION_OWNED_FIELDS.includes(field), false, field);
    }
    // The invoices of the sales (step VS5): whole documents in the legacy shape, then only `sendStatus` changes; the queue record is the document plus the dealer and the fields of the sale, and nothing the consumer owns.
    assert.equal(COLLECTIONS.group.documents.ownership, 'legacy-write');
    assert.equal(COLLECTIONS.group.documents.ownedFields, DOCUMENTS_OWNED_FIELDS);
    for (const field of ['number', 'prefixSuffix', 'type', 'company', 'counterpart', 'records', 'saleId', 'saleTimestampId', 'fattura_elettronica', 'XML', 'sendStatus', 'groupId', 'insertDate']) {
      assert.ok(DOCUMENTS_OWNED_FIELDS.includes(field), field);
    }
    for (const field of ['_id', 'sent', 'hubId', 'error', 'worker', 'dealerId', 'sale']) {
      assert.equal(DOCUMENTS_OWNED_FIELDS.includes(field), false, field);
    }
    assert.deepEqual([...QUEUE_DOCUMENTS_OWNED_FIELDS].filter((field) => !DOCUMENTS_OWNED_FIELDS.includes(field)), ['dealerId', 'sale']);
    for (const field of ['sent', 'hubId', 'error', 'worker']) {
      assert.equal(QUEUE_DOCUMENTS_OWNED_FIELDS.includes(field), false, field);
    }
    assert.equal('indexes' in COLLECTIONS.group.documents, false);
    // The warehouse movements (step VS1): only inserted, in the legacy shape, with the origin, the operator and the store key; the unique index of the origin is created at run time and never declared.
    assert.equal(COLLECTIONS.group.warehouse.ownership, 'legacy-write');
    assert.equal(COLLECTIONS.group.warehouse.ownedFields, WAREHOUSE_OWNED_FIELDS);
    for (const field of ['type', 'rule', 'records', 'saleId', 'documentId', 'origin', 'userId', 'storeKeyId']) {
      assert.ok(WAREHOUSE_OWNED_FIELDS.includes(field), field);
    }
    assert.equal('indexes' in COLLECTIONS.group.warehouse, false);
    assert.deepEqual([...COLLECTIONS.common.users.ownedFields].sort(), [...USERS_OWNED_FIELDS].sort());
    for (const field of ['name', 'surname', 'email', 'telephone', 'settings.language', 'settings.theme', 'settings.hiddenInStats', 'status', 'trash', 'role', 'groupId', 'dealerId', 'companyId', 'placeId', 'placesId', 'permissions.status', 'permissions.users.r', 'permissions.users.w', 'permissions.logs.r', 'permissions.stats.r', 'permissions.documents.w', 'description', 'avatar', 'pin', 'pinOnlyLogin', 'servicesId', 'shiftTime.status', 'shiftTime.weeksGeneric', 'shiftTime.daySpecial', 'permissions.apps.cash.status', 'permissions.apps.cash.sub.preblling', 'permissions.apps.cash.sub.automaticCash.glory.withdrawal', 'permissions.apps.cash.options.priceLists', 'password', 'tokens', 'userName', 'insertDate', 'updateDate']) {
      assert.ok(COLLECTIONS.common.users.ownedFields.includes(field), field);
    }
    // Containers are never replaced as a whole, `logs` has no write flag, and the keys the backend does not manage stay the legacy's.
    for (const field of ['shiftTime', 'permissions', 'permissions.apps', 'permissions.apps.cash', 'permissions.apps.cash.sub', 'permissions.logs.w', 'permissions.apps.cash.sub.productsStatus', 'permissions.apps.cash.options.service', 'permissions.hiddenInStats']) {
      assert.equal(COLLECTIONS.common.users.ownedFields.includes(field), false, field);
    }
    assert.deepEqual(
      COLLECTIONS.common.activityEvents.indexes.map((index) => index.name),
      ['at_-1__id_-1', 'groupId_1_at_-1__id_-1', 'actor.id_1_at_-1__id_-1', 'category_1_at_-1__id_-1', 'action_1_at_-1', 'requestId_1', 'expiresAt_1'],
    );
    assert.deepEqual(COLLECTIONS.common.rateLimits.indexes, [{ name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 }]);
    assert.equal(COLLECTIONS.common.dealers.indexes, DEALERS_INDEXES);
    assert.equal(COLLECTIONS.common.sessions.indexes, SESSIONS_INDEXES);
    assert.deepEqual(
      SESSIONS_INDEXES.map(({ name, unique, expireAfterSeconds }) => [name, unique ?? false, expireAfterSeconds ?? null]),
      [['accessTokenHash_1', true, null], ['refreshTokenHash_1', true, null], ['previousRefreshHashes_1', false, null], ['userId_1_revokedAt_1', false, null], ['expiresAt_1', false, 0]],
    );
    // The copies of the group documents: non-unique indexes only; the issues collection has a 180-day TTL.
    assert.deepEqual(COLLECTIONS.common.companies.indexes.map((index) => [index.name, index.key]), [['groupId_1__id_1', { groupId: 1, _id: 1 }], ['groupId_1_name_1', { groupId: 1, name: 1 }], ['groupId_1_status_1', { groupId: 1, status: 1 }], ['groupId_1_code_1', { groupId: 1, code: 1 }]]);
    assert.deepEqual(COLLECTIONS.common.places.indexes.map((index) => index.name), ['groupId_1__id_1', 'groupId_1_name_1', 'groupId_1_companyId_1', 'groupId_1_status_1']);
    for (const spec of [COLLECTIONS.common.companies, COLLECTIONS.common.places]) {
      assert.equal(spec.indexes.some((index) => 'unique' in index || 'expireAfterSeconds' in index), false);
    }
    assert.deepEqual(COLLECTIONS.common.syncIssues.indexes.map(({ name, key, expireAfterSeconds }) => [name, key, expireAfterSeconds ?? null]), [
      ['runId_1', { runId: 1 }, null],
      ['kind_1_detectedAt_-1', { kind: 1, detectedAt: -1 }, null],
      ['detectedAt_ttl', { detectedAt: 1 }, 180 * 86400],
    ]);
    assert.deepEqual(COLLECTIONS.common.storeKeys.indexes.map((index) => [index.name, 'unique' in index, 'expireAfterSeconds' in index ? index.expireAfterSeconds : null, 'partialFilterExpression' in index ? index.partialFilterExpression : null]), [
      ['keyHash_1', true, null, null],
      ['placeId_1_active', true, null, { status: 'active' }],
      ['groupId_1_placeId_1_activatedAt_-1', false, null, null],
      ['purgeAt_1', false, 0, null],
    ]);
    assert.deepEqual(COLLECTIONS.common.storeActivationCodes.indexes.map((index) => [index.name, 'unique' in index, 'expireAfterSeconds' in index ? index.expireAfterSeconds : null]), [['codeHash_1', true, null], ['placeId_1', true, null], ['expiresAt_1', false, 0]]);
    assert.doesNotThrow(() => validateRegistry());
    assert.deepEqual([...registeredCollectionNames()].sort(), ['accounts', 'activityEvents', 'apiKeys', 'apiUsage', 'billingClosures', 'calendar', 'calendar_locks', 'companies', 'contacts', 'contacts_groups', 'countries', 'crm_customer_tags', 'crm_locks', 'crm_segments', 'crm_tags', 'dealers', 'document_counters', 'documents', 'email_templates', 'fidelity_cards', 'fidelity_cards_movements', 'files', 'groups', 'idempotencyKeys', 'integration_orders', 'integratorAssertionJtis', 'integratorGrants', 'integratorProofJtis', 'integratorTokens', 'integrators', 'logs_rooms', 'mcpOAuthClients', 'mcpOAuthGrants', 'mcpOAuthRequests', 'mcpTokens', 'passive_invoice_files', 'places', 'pos_clousures', 'pos_gameswin', 'pos_shift', 'pos_workshift', 'products', 'products_attributes', 'products_brands', 'products_categories', 'products_departments', 'rateLimits', 'reserve_with_google', 'rooms', 'sales', 'sales_tombstones', 'sessions', 'settings', 'storeActivationCodes', 'storeChannels', 'storeKeys', 'store_event_counters', 'store_events', 'syncIssues', 'tablePaymentProviders', 'tablePaymentRefs', 'tableQrKeys', 'table_bill_ledgers', 'table_payments', 'table_reservation', 'tobaccos', 'userCredentials', 'users', 'warehouse', 'warehouse_inventories', 'warehouse_inventory_counts', 'warehouse_storage_resets']);
  });

  it('registers the documents of the legacy send queue as written only with the fields this backend owns, with no index, and refuses anything else there', () => {
    assert.deepEqual(COLLECTIONS.queue, { documents: { ownership: 'legacy-write', ownedFields: QUEUE_DOCUMENTS_OWNED_FIELDS } });
    const bad: CollectionRegistry = {
      common: {},
      group: {},
      queue: {
        a: { ownership: 'legacy-write' },
        b: { ownership: 'legacy-read', indexes: [{ name: 'x_1', key: { x: 1 } }] },
        c: { ownership: 'legacy-read' },
        d: { ownership: 'legacy-write', ownedFields: ['x'] },
        e: { ownership: 'legacy-read', ownedFields: ['x'] },
        f: { ownership: 'new' },
        g: { ownership: 'legacy-write', ownedFields: [] },
      },
    };
    assert.throws(() => validateRegistry(bad), (error: Error) => {
      for (const where of ['queue.a', 'queue.b', 'queue.e', 'queue.f', 'queue.g']) {
        assert.ok(error.message.includes(where), where);
      }
      assert.ok(!error.message.includes('queue.c') && !error.message.includes('queue.d'));
      return true;
    });
    assert.deepEqual([...registeredCollectionNames({ common: { a: { ownership: 'legacy-read' } }, group: {}, queue: { q: { ownership: 'legacy-read' } } })].sort(), ['a', 'q']);
    assert.deepEqual([...registeredCollectionNames({ common: { a: { ownership: 'legacy-read' } }, group: {} })], ['a']);
  });

  it('keeps the api key of the group out of every field a $set can write: it is written only when a new customer is inserted', () => {
    assert.ok(GROUPS_INSERT_ONLY_FIELDS.includes('apiKey'));
    assert.deepEqual(GROUPS_INSERT_ONLY_FIELDS.filter((field) => (GROUPS_OWNED_FIELDS as readonly string[]).includes(field)), []);
    assert.ok(!(COLLECTIONS.common.groups.ownedFields as readonly string[]).includes('apiKey'));
  });

  it('accepts valid new, legacy-read and legacy-write entries', () => {
    const registry: CollectionRegistry = {
      common: {
        sessions: {
          ownership: 'new',
          indexes: [
            { name: 'token_unique', key: { tokenHash: 1 }, unique: true },
            { name: 'ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
          ],
        },
        users: { ownership: 'legacy-write', ownedFields: ['lastLoginAt'], indexes: [{ name: 'userName_1', key: { userName: 1 } }] },
      },
      group: { places: { ownership: 'legacy-read' } },
    };
    assert.doesNotThrow(() => validateRegistry(registry));
  });

  it('rejects violations of the coexistence rules, listing all of them', () => {
    const bad: CollectionRegistry = {
      common: {
        a: { ownership: 'legacy-write' },
        b: { ownership: 'legacy-write', ownedFields: [] },
        c: { ownership: 'new', ownedFields: ['x'] },
        d: { ownership: 'legacy-read', ownedFields: ['x'] },
        e: { ownership: 'legacy-read', indexes: [{ name: 'u', key: { x: 1 }, unique: true }] },
        f: { ownership: 'legacy-write', ownedFields: ['x'], indexes: [{ name: 't', key: { x: 1 }, expireAfterSeconds: 10 }] },
        g: { ownership: 'new', indexes: [{ name: ' ', key: { x: 1 } }] },
      },
      group: {},
    };
    assert.throws(() => validateRegistry(bad), (error: Error) => {
      for (const where of ['common.a', 'common.b', 'common.c', 'common.d', 'common.e', 'common.f', 'common.g']) {
        assert.ok(error.message.includes(where), where);
      }
      return true;
    });
  });

  it('applies explicit rules to mirror collections', () => {
    assert.doesNotThrow(() => validateRegistry({ common: { copies: { ownership: 'mirror', indexes: [{ name: 'a_1', key: { a: 1 } }] } }, group: {} }));
    const bad: CollectionRegistry = {
      common: {
        a: { ownership: 'mirror', indexes: [{ name: 'u', key: { x: 1 }, unique: true }] },
        b: { ownership: 'mirror', indexes: [{ name: 't', key: { x: 1 }, expireAfterSeconds: 10 }] },
        d: { ownership: 'mirror', ownedFields: ['x'] },
        e: { ownership: 'mirror' },
      },
      group: { f: { ownership: 'mirror' } },
    };
    assert.throws(() => validateRegistry(bad), (error: Error) => {
      assert.match(error.message, /common\.a: unique and TTL indexes are forbidden on mirror collections \(u\)/);
      assert.match(error.message, /common\.b: unique and TTL indexes are forbidden on mirror collections \(t\)/);
      assert.match(error.message, /common\.d: ownedFields is allowed only on legacy-write/);
      assert.match(error.message, /group\.f: a mirror collection must live in the common database/);
      assert.ok(!error.message.includes('common.e'));
      return true;
    });
  });

  it('every collection used in src is registered, by literal name', async () => {
    const known = registeredCollectionNames();
    // indexes.ts walks the registry itself, so its name is not a literal by construction. databases.ts has
    // exactly one non-literal use: the read-only analytics handle forwards the name its caller passes
    // (and that caller is checked here).
    // references.repository.ts has one more: the target table of the group-database references (products, categories, contacts).
    const dynamicAllowed = new Map([
      [join(SRC, 'db', 'indexes.ts'), Infinity],
      [join(SRC, 'db', 'databases.ts'), 1],
      [join(SRC, 'modules', 'groups', 'catalogs', 'references.repository.ts'), 1],
      // The session-bound database of a transaction forwards the name its repository passes (the repositories are checked here).
      [join(SRC, 'db', 'session-databases.ts'), 1],
      // The closures, shifts and work shifts (step DOC10a) name their collection through POS_RECORD_SPECS: the reads (two accessors), the index guard (the three it creates, checked below) and the writes (one accessor).
      [join(SRC, 'modules', 'pos-records', 'pos-records.repository.ts'), 4],
      [join(SRC, 'modules', 'pos-records', 'pos-records.indexes.ts'), 3],
      [join(SRC, 'modules', 'store-pos-records', 'store-pos-records.repository.ts'), 1],
    ]);
    for (const file of await sourceFiles()) {
      const text = await readFile(file, 'utf8');
      const all = [...text.matchAll(/\.collection(?:<[^>]*>)?\(/g)].length;
      const literal = [...text.matchAll(/\.collection(?:<[^>]*>)?\(\s*(['"`])([^'"`$]*)\1\s*[,)]/g)];
      for (const match of literal) {
        assert.ok(known.has(match[2] as string), `${file}: collection "${match[2]}" is not in the registry`);
      }
      const dynamic = dynamicAllowed.get(file);
      if (dynamic === undefined) {
        assert.equal(literal.length, all, `${file}: collection names must be string literals`);
      } else {
        assert.ok(all - literal.length <= dynamic, `${file}: more non-literal collection names than expected`);
        if (dynamic === 1) {
          assert.equal(all - literal.length, 1, `${file}: the read-only handle is expected to be the single non-literal use`);
        }
      }
    }
  });

  it('keeps the collections of the legacy queue out of the common and group databases, except the one name both have: `documents` is read from the queue only by the queue repository, through queue()', async () => {
    const queueNames = Object.keys(COLLECTIONS.queue);
    assert.deepEqual(queueNames, ['documents']);
    // The group database has a `documents` collection of its own (the invoices and receipts of the legacy): the contacts repository reads it, through the group access, to refuse the deletion of a contact a document names.
    const groupToo = queueNames.filter((name) => name in COLLECTIONS.group);
    assert.deepEqual(groupToo, ['documents']);
    assert.equal(queueNames.filter((name) => name in COLLECTIONS.common).length, 0);
    for (const file of await sourceFiles()) {
      const text = await readFile(file, 'utf8');
      for (const name of queueNames) {
        const uses = [...text.matchAll(new RegExp(`(.{0,60})\\.collection(?:<[^>]*>)?\\(\\s*['"\`]${name}['"\`]`, 'g'))];
        const viaQueue = uses.filter((use) => use[1]!.includes('.queue()'));
        if (file.endsWith('modules/error-documents/error-documents.repository.ts') || file.endsWith('modules/documents/documents.queue.ts')) {
          assert.ok(uses.length > 0 && viaQueue.length === uses.length, `${file}: "${name}" must be read through queue()`);
        } else {
          assert.equal(viaQueue.length, 0, `${file}: "${name}" of the queue is read only by the queue repository`);
          // The name of the group database, in the files that may read it.
          if (file.endsWith('modules/contacts/contacts.repository.ts')) {
            assert.ok(uses.length > 0 && uses.every((use) => /\bdb$/.test(use[1]!)), `${file}: "${name}" is read from the group database`);
          } else if (file.endsWith('modules/sales/sales.repository.ts')) {
            // The detail of a sale reads the state of sending of its invoice document (step VS6): one `findOne` in the group database.
            assert.equal(uses.length, 1, file);
            assert.ok(/groupDatabaseFor\(principal, access, databases\)$/.test(uses[0]![1]!), `${file}: "${name}" is read from the group database`);
          } else if (file.endsWith('modules/sales/sales.invoice.repository.ts')) {
            // The invoices of the sales (step VS5) are inserted in the group database (and only their `sendStatus` is moved there).
            assert.ok(uses.length > 0 && uses.every((use) => /groupDatabaseFor\(caller, access, databases\)$/.test(use[1]!)), `${file}: "${name}" is written in the group database`);
          } else if (file.endsWith('db/databases.ts')) {
            // The one way into the queue (step VS5): the inbox that inserts a record and (step DOC4c) takes one out, built here and nowhere else.
            assert.equal(uses.length, 2);
            assert.ok(uses.every((use) => use[1]!.includes('queueDatabaseName(context)')));
          } else if (file.endsWith('modules/document-numbering/numbering.repository.ts') || file.endsWith('modules/document-numbering/numbering.indexes.ts')) {
            // The numbering (step VS3) finds the documents of a company in the group database and creates the two supporting indexes there (checked in the test of the numbering below).
            assert.ok(uses.length > 0, `${file}: "${name}" is read from the group database`);
          } else if (file.endsWith('modules/stats/stats.indexes.ts')) {
            // The statistics (step ST4) create one index on the documents of the group database (checked in the test of the statistics below).
            assert.equal(uses.length, 1, file);
          } else if (file.endsWith('modules/documents/documents.write.repository.ts')) {
            // The writes of the documents written by hand (step DOC3b): one accessor of the group database, in the transaction of the write service.
            assert.equal(uses.length, 1, file);
          } else if (file.endsWith('modules/documents/documents.indexes.ts')) {
            // The documents of the group (steps DOC1 and DOC6): the guard creates its indexes there, three of the list and the customer and the idempotency, and the one of the duplicates of the passive invoices (checked in the test of the documents below).
            assert.equal(uses.length, 4, file);
          } else if (file.endsWith('modules/receipts-invoices/receipts-invoices.repository.ts')) {
            // The receipts and invoices report (step DOC11a): two aggregations of the documents of the group database, the invoices of the month and the receipts they gather, only reads (checked below).
            assert.equal(uses.length, 2, file);
          } else if (file.endsWith('modules/deferred-invoices/deferred-invoices.repository.ts')) {
            // The tool of the deferred invoices (step DOC12a): one accessor of the delivery notes of the group database, only read (checked below).
            assert.equal(uses.length, 1, file);
          } else if (file.endsWith('modules/documents/documents.repository.ts') || file.endsWith('modules/documents/documents.passive.repository.ts')) {
            // The documents of the group (steps DOC1 and DOC6): the repositories open the collection of the group database once (the second one only reads, to find a duplicate and to check the perimeter).
            assert.equal(uses.length, 1, file);
          } else {
            assert.equal(uses.length, 0, `${file}: "${name}" is not read here`);
          }
        }
      }
    }
  });

  it('opens the advanced cards only in their repository, and only to read them in the contacts repository; never writes the history but by insertion', async () => {
    for (const file of await sourceFiles()) {
      const text = await readFile(file, 'utf8');
      const cards = [...text.matchAll(/\.collection(?:<[^>]*>)?\(\s*['"`]fidelity_cards['"`]\s*\)\s*\.(\w+)\(/g)].map((match) => match[1]);
      const any = [...text.matchAll(/\.collection(?:<[^>]*>)?\(\s*['"`]fidelity_cards['"`]/g)].length;
      const history = [...text.matchAll(/\.collection(?:<[^>]*>)?\(\s*['"`]fidelity_cards_movements['"`]/g)].length;
      if (file.endsWith('modules/contacts/contacts.repository.ts')) {
        assert.ok(any > 0 && cards.length === any && cards.every((method) => method === 'find' || method === 'findOne'), `${file}: the cards are only read`);
        assert.equal(history, 0);
      } else if (file.endsWith('modules/fidelity-cards/fidelity-cards.indexes.ts') || file.endsWith('modules/groups/onboarding.repository.ts')) {
        // Only the unique index on the code: the one the legacy creates on every group.
        assert.ok(!/\.collection\(\s*'fidelity_cards'\s*\)\s*\.(?!createIndex\()/.test(text) && !/fidelity_cards_movements/.test(text), `${file}: only the index of the code`);
      } else if (file.endsWith('modules/fidelity-cards/fidelity-cards.search.ts')) {
        // The global search only aggregates (reads) the cards, within a time limit, and never opens their history.
        assert.ok(any === 1 && history === 0 && /\.collection\('fidelity_cards'\)/.test(text) && !/\.(insert|update|replace|delete|findOneAnd|bulkWrite)/.test(text), `${file}: the cards are only read`);
      } else if (file.endsWith('modules/fidelity-cards/fidelity-cards.repository.ts')) {
        assert.ok(any > 0 && history > 0);
        assert.ok(!/history\(principal, access\)\s*\.(update|replace|findOneAndUpdate|bulkWrite)/.test(text), 'the history is never changed');
      } else {
        assert.equal(any + history, 0, `${file} does not open the cards`);
      }
    }
  });

  it('reads the legacy collections that name a contact only from the contacts repository, and never writes them', async () => {
    const names = ['sales', 'documents', 'calendar', 'table_reservation', 'warehouse'];
    for (const file of await sourceFiles()) {
      const text = await readFile(file, 'utf8');
      for (const name of names) {
        const any = [...text.matchAll(new RegExp(`\\.collection(?:<[^>]*>)?\\(\\s*['"\`]${name}['"\`]`, 'g'))];
        const found = [...text.matchAll(new RegExp(`\\.collection(?:<[^>]*>)?\\(\\s*['"\`]${name}['"\`]\\s*\\)\\s*\\.find\\(`, 'g'))];
        if (file.endsWith('modules/contacts/contacts.repository.ts')) {
          // Every occurrence, whatever follows it, is a `find`.
          assert.ok(any.length > 0 && found.length === any.length, `${file}: "${name}" is only found`);
        } else if (name === 'calendar' && /modules\/calendar\/calendar\.(repository|indexes)\.ts$/.test(file)) {
          // The calendar (the calendar module): the repository opens the collection of the group database to read and write the bookings and the events, the index guard creates its supporting indexes.
          assert.ok(any.length > 0, file);
        } else if (name === 'table_reservation' && (file.endsWith('modules/table-reservations/table-reservations.repository.ts') || file.endsWith('modules/store-table-reservations/store-table-reservations.repository.ts'))) {
          // The table reservations (steps PT and PT2): one accessor in the repository of the backoffice, which only reads, and one in the repository of the store key, which writes the owned fields (`legacy-write`).
          assert.equal(any.length, 1, file);
        } else if (name === 'table_reservation' && (file.endsWith('modules/public-reservations/public-reservations.repository.ts') || file.endsWith('modules/public-reservations/public-reservations.indexes.ts'))) {
          // The reservations of the public API (step OP4): one accessor in the repository, which writes the owned fields, and one for the guard that creates the two indexes of the key of the integrator.
          assert.equal(any.length, 1, file);
        } else if (name === 'table_reservation' && file.endsWith('modules/table-reservations/table-reservations.indexes.ts')) {
          // The index guard of the table reservations: it creates the three indexes and lists them, and nothing else.
          assert.equal(any.length, 2, file);
        } else if (name === 'sales' && (file.endsWith('modules/sales/sales.repository.ts') || file.endsWith('modules/sales/sales.indexes.ts'))) {
          // The sales (step V1): the repository only reads them, the index guard only creates the index of the purchases of a customer (the one exception decided by the user).
          assert.equal(any.length, 1, file);
        } else if (name === 'sales' && file.endsWith('modules/tickets/tickets.repository.ts')) {
          // The report of the meal vouchers (step DOC10a): one accessor of the sales, only reads and aggregations (no stage that writes).
          assert.equal(any.length, 1, file);
          assert.equal(/\.(?:insert|update|delete|replace|bulkWrite|findOneAnd)|\$(?:out|merge)/.test(text), false, `${file}: reads only`);
        } else if (name === 'sales' && file.endsWith('modules/stats/stats.indexes.ts')) {
          // The statistics (step ST4) and the CRM (step ST13b): the guard creates two indexes of the sales, `{ placeId, date }` and the partial `{ customer._id, date }`, with nothing else (checked below).
          assert.equal(any.length, 2, file);
        } else if (name === 'sales' && file.endsWith('modules/documents/documents.repository.ts')) {
          // The documents (steps DOC1 and DOC4b): one read of `sType` (and `fullMeal`, which the send queue reads) of a sale by id, so the detail of a document does not name a sale that is not fiscal outside the UM mode, and one bounded `find` of the sales an invoice gathers, with a projection and a limit, and (step DOC4c) one read by id of the lines an invoice that gathers keeps and of the warehouse its sale moves, and (step DOC13) one bounded `find` of the ids of the fiscal sales among given ids, so a non-fiscal sale is never named.
          assert.equal(any.length, 4, file);
          assert.equal(found.length, 2, file);
          assert.ok(/\.collection\('sales'\)\s*\.find\(\{ _id: \{ \$in: \[\.\.\.ids\] \}, sType: \{ \$nin: \[false, null\] \} \}, \{ projection: \{ _id: 1 \}, limit: ids\.length, maxTimeMS/.test(text), `${file}: reads only the ids of the fiscal sales, bounded`);
          assert.ok(/\.collection\('sales'\)\.findOne\(\{ _id: id \}, \{ projection: \{ sType: 1, fullMeal: 1, products: 1, adjustmentType: 1, discountPercentage: 1, discountValue: 1, 'floodCloud\.warehouse': 1 \}/.test(text), `${file}: reads the lines, the discount and the warehouse of an invoice by id`);
          assert.ok(/\.collection\('sales'\)\.find\(filter, \{ projection: \{ \.\.\.SALE_SOURCE_PROJECTION \}, limit, maxTimeMS/.test(text), `${file}: the sales of an invoice are read with a projection and a limit`);
          assert.ok(/\.collection\('sales'\)\.findOne\(\{ _id: id \}, \{ projection: \{ sType: 1, fullMeal: 1 \}/.test(text), `${file}: reads only sType and fullMeal by id`);
        } else if ((name === 'sales' || name === 'documents') && file.endsWith('modules/receipts-invoices/receipts-invoices.repository.ts')) {
          // The receipts and invoices report (step DOC11a): one accessor of the sales (the bounded aggregation that rebuilds the closures with only a total) and two aggregations of the documents (the invoices of the month and the receipts they gather), only reads (no stage that writes).
          assert.equal(any.length, name === 'sales' ? 1 : 2, file);
          assert.equal(/\.(?:insert|update|delete|replace|bulkWrite|findOneAnd)|\$(?:out|merge)/.test(text), false, `${file}: reads only`);
        } else if ((name === 'sales' || name === 'documents') && file.endsWith('modules/deferred-invoices/deferred-invoices.repository.ts')) {
          // The tool of the deferred invoices (step DOC12a): one accessor of the sales and one of the documents, only reads and aggregations (no stage that writes).
          assert.equal(any.length, 1, file);
          assert.equal(/\.(?:insert|update|delete|replace|bulkWrite|findOneAnd)|\$(?:out|merge)/.test(text), false, `${file}: reads only`);
        } else if (name === 'sales' && file.endsWith('modules/public-sales/public-sales.repository.ts')) {
          // The sales of the public API (step VS4b): one accessor, only `find` and `findOne`.
          assert.equal(any.length, 1, file);
          assert.equal(/\.(?:insert|update|delete|replace|bulkWrite|aggregate|findOneAnd)/.test(text), false, `${file}: reads only`);
        } else if (name === 'sales' && (file.endsWith('modules/sales/sales.write.repository.ts') || file.endsWith('modules/sales/sales.key-index.ts'))) {
          // The writes of the sales (step VS4a): the repository of the writes reads, inserts, changes the owned fields and deletes a sale that is not fiscal; the guard of the key creates the unique index of `floodCloud.key` and the one of `timestampId`.
          assert.ok(any.length > 0, file);
        } else if (name === 'warehouse' && (file.endsWith('modules/stock/stock.repository.ts') || file.endsWith('modules/stock/stock.indexes.ts'))) {
          // The warehouse movements (step VS1): the repository of the stock reads them and inserts whole documents, the index guard creates the unique index of the origins.
          assert.ok(any.length > 0, file);
        } else if (name === 'warehouse' && (file.endsWith('modules/warehouse/warehouse.repository.ts') || file.endsWith('modules/warehouse/warehouse-reports.repository.ts') || file.endsWith('modules/warehouse/warehouse-lot-reports.repository.ts') || file.endsWith('modules/warehouse/warehouse.indexes.ts') || file.endsWith('modules/warehouse/warehouse-inventory.repository.ts') || file.endsWith('modules/warehouse/warehouse-reset.repository.ts'))) {
          // The inventory (step MG5) and the reset of a storage (step MG6) work on the movements: the confirmation lists the ones it wrote, the reset counts and deletes the ones of a storage in blocks, and their guards create the indexes they need.
          // The movements of the warehouse (step MG1): one accessor in the repository (the bounded list and detail, and the two writes of `floodCloud` that cancel a manual movement, checked below) and the creation of the indexes of the list.
          assert.ok(any.length > 0, file);
        } else if (name === 'documents' && (file.endsWith('modules/document-numbering/numbering.repository.ts') || file.endsWith('modules/document-numbering/numbering.indexes.ts'))) {
          // The numbering of the fiscal documents (step VS3): the repository only finds the highest number and progressive of a year (checked below), the index guard creates the two supporting indexes.
          assert.ok(any.length > 0, file);
        } else if (name === 'documents' && (file.endsWith('modules/documents/documents.repository.ts') || file.endsWith('modules/documents/documents.write.repository.ts') || file.endsWith('modules/documents/documents.passive.repository.ts') || file.endsWith('modules/documents/documents.indexes.ts') || file.endsWith('modules/documents/documents.queue.ts'))) {
          // The documents of the group (step DOC1): one accessor in the repository, the two indexes of the guard, the reads of the send queue (checked in the test of the documents below).
          assert.ok(any.length > 0, file);
        } else if (name === 'documents' && file.endsWith('modules/stats/stats.indexes.ts')) {
          // The statistics (step ST4): the guard creates the one index of the documents the statistics read (a single `createIndex`, checked below).
          assert.equal(any.length, 1, file);
        } else if (name === 'documents' && file.endsWith('modules/sales/sales.repository.ts')) {
          // The detail of a sale (step VS6): a single read of the document of its invoice.
          assert.equal(any.length, 1, file);
          assert.equal(found.length, 0, file);
        } else if (name === 'documents' && (file.endsWith('modules/sales/sales.invoice.repository.ts') || file.endsWith('db/databases.ts'))) {
          // The invoices of the sales (step VS5): the repository of the invoices inserts them and moves their `sendStatus` (checked below); `databases.ts` builds the inbox of the send queue.
          assert.ok(any.length > 0, file);
        } else if (!file.endsWith('modules/error-documents/error-documents.repository.ts')) {
          assert.equal(any.length, 0, `${file}: "${name}" is not used here`);
        }
      }
    }
  });

  it('only reads the documents of a group (step DOC1): no write in the repository and the queue, and the guard creates its two indexes and nothing else', async () => {
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const file of ['documents.repository.ts', 'documents.queue.ts']) {
      const text = code(await readFile(join(SRC, 'modules', 'documents', file), 'utf8')).replace(/\bupdateDate\b/g, '');
      assert.ok(!/\b(insert|update|replace|delete|bulkWrite|createIndex|createIndexes|dropIndex|drop|rename|findOneAnd|createCollection|\$out|\$merge)/i.test(text), `${file} only reads`);
    }
    const indexes = code(await readFile(join(SRC, 'modules', 'documents', 'documents.indexes.ts'), 'utf8'));
    assert.deepEqual([...indexes.matchAll(/\.(createIndex(?:es)?|dropIndex(?:es)?|insert\w*|update\w*|delete\w*|replace\w*|bulkWrite|drop|rename\w*|aggregate|find\w*)\(/g)].map((match) => match[1]), ['createIndex']);
    assert.deepEqual([...indexes.matchAll(/\.collection\('(\w+)'\)/g)].map((match) => match[1]), ['documents', 'documents', 'documents', 'documents', 'passive_invoice_files']);
  });

  it('creates nothing but its five indexes in the group database for the statistics: no write, no drop, no other collection', async () => {
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const indexes = code(await readFile(join(SRC, 'modules', 'stats', 'stats.indexes.ts'), 'utf8'));
    assert.deepEqual([...indexes.matchAll(/\.(createIndex(?:es)?|dropIndex(?:es)?|insert\w*|update\w*|delete\w*|replace\w*|bulkWrite|drop|rename\w*|aggregate|find\w*)\(/g)].map((match) => match[1]), ['createIndex']);
    assert.deepEqual([...indexes.matchAll(/\.collection\('(\w+)'\)/g)].map((match) => match[1]), ['sales', 'sales', 'documents', 'pos_gameswin', 'logs_rooms']);
  });

  it('only reads the sales: no write, no other index than the two of its reads (the purchases of a customer and the list), no other module opens them', async () => {
    const repository = await readFile(join(SRC, 'modules', 'sales', 'sales.repository.ts'), 'utf8');
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/\b(insert|update|replace|delete|bulkWrite|createIndex|createIndexes|dropIndex|drop|rename|findOneAnd|createCollection|\$out|\$merge)/i.test(code(repository).replace(/\bupdateDate\b/g, '')), 'the repository of the sales only reads');
    const indexes = code(await readFile(join(SRC, 'modules', 'sales', 'sales.indexes.ts'), 'utf8'));
    assert.deepEqual([...indexes.matchAll(/\.(createIndex(?:es)?|dropIndex(?:es)?|insert\w*|update\w*|delete\w*|replace\w*|bulkWrite|drop|rename\w*)\(/g)].map((match) => match[1]), ['createIndex']);
    assert.ok(indexes.includes("createIndex({ ...spec.key }, { ...spec.options })"));
    assert.deepEqual([...indexes.matchAll(/createOne\(sales, (\w+),/g)].map((match) => match[1]), ['SALES_CUSTOMER_INDEX', 'SALES_LIST_INDEX']);
    assert.deepEqual([...indexes.matchAll(/\.collection\('(\w+)'\)/g)].map((match) => match[1]), ['sales']);
    // Only the sales module (the service takes the type of the guard), the composition root, the onboarding of a group and the command that anticipates the indexes (which use the function that creates them) reach the indexes of the sales.
    const users: string[] = [];
    for (const file of await sourceFiles()) {
      if (/sales\.indexes\.ts['"]/.test(await readFile(file, 'utf8'))) {
        users.push(relative(SRC, file).split('\\').join('/'));
      }
    }
    assert.deepEqual(users.sort(), ['composition.ts', 'modules/groups/onboarding.repository.ts', 'modules/sales/sales.service.ts', 'tools/ensure-stats-indexes/main.ts']);
  });

  it('writes the invoice documents only from the repository of the invoices of the sales: an insert and the move of `sendStatus`, nothing else', async () => {
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const repository = code(await readFile(join(SRC, 'modules', 'sales', 'sales.invoice.repository.ts'), 'utf8'));
    assert.deepEqual([...repository.matchAll(/\.(insert\w*|update\w*|replace\w*|delete\w*|bulkWrite|findOneAnd\w+|createIndex\w*|drop\w*)\(/g)].map((match) => match[1]), ['insertOne', 'updateOne']);
    assert.ok(repository.includes("{ $set: { sendStatus: to } }") && repository.includes('sendStatus: from'));
    const writers: string[] = [];
    for (const file of await sourceFiles()) {
      if (/\.collection\(\s*'documents'\s*\)\s*\.(?:insert|update|replace|delete|bulkWrite|findOneAnd)/.test(code(await readFile(file, 'utf8'))) || /documents\(caller, access\)\s*\.(?:insert|update|replace|delete|bulkWrite|findOneAnd)/.test(code(await readFile(file, 'utf8')))) {
        writers.push(relative(SRC, file).split('\\').join('/'));
      }
    }
    // `db/databases.ts` is the inbox of the send queue (a database of its own, with the same collection name).
    assert.deepEqual(writers, ['db/databases.ts', 'modules/sales/sales.invoice.repository.ts']);
  });

  it('only reads the documents from the numbering, and writes only the counters of its own collection: the atomic update that moves one, and the claim that writes one without moving it', async () => {
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const repository = code(await readFile(join(SRC, 'modules', 'document-numbering', 'numbering.repository.ts'), 'utf8'));
    const documents = [...repository.matchAll(/\.collection\(\s*'documents'\s*\)\s*\.(\w+)\(/g)].map((match) => match[1]);
    assert.deepEqual(documents, ['find', 'find', 'find', 'find', 'find'], 'the documents are only found');
    assert.deepEqual([...repository.matchAll(/\.(insert\w*|update\w*|replace\w*|delete\w*|bulkWrite|findOneAnd\w+|createIndex\w*|drop\w*)\(/g)].map((match) => match[1]), ['findOneAndUpdate', 'updateOne'], 'the only writes are the atomic update of a counter and its claim');
    const counters = [...repository.matchAll(/\.collection\(\s*'document_counters'\s*\)/g)];
    assert.equal(counters.length, 4, 'the counters are found once (to read the last number), found again (to preview the next one), moved once and claimed once');
    // Only the numbering module reaches the counters, and the indexes of the documents are created only by its guard.
    const reach = [];
    for (const file of await sourceFiles()) {
      if (/\.collection\(\s*'document_counters'/.test(code(await readFile(file, 'utf8')))) {
        reach.push(relative(SRC, file).split('\\').join('/'));
      }
    }
    assert.deepEqual(reach.sort(), ['modules/document-numbering/numbering.indexes.ts', 'modules/document-numbering/numbering.repository.ts']);
  });

  it('moves the stock of the products only from the repository of the stock service, with `$inc`, and only inserts the warehouse movements there', async () => {
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const file of await sourceFiles()) {
      const text = code(await readFile(file, 'utf8'));
      const quantity = /\.value`\]?/.test(text) && /quantity\.__/.test(text);
      assert.equal(quantity, file.endsWith('modules/stock/stock.repository.ts'), `${file}: only the stock repository writes the quantity of a storage`);
    }
    // The stock of a lot (`quantity.*.*.lots.__<id>`) and the serial numbers (`serials`) are written by the stock repository alone; the only other file that spells the path of a lot's stock is `stock.tracking.ts`, which builds it for the update that deletes a lot (step LT2).
    for (const file of await sourceFiles()) {
      const text = code(await readFile(file, 'utf8'));
      const spellsLotLeaf = /\.lots\.__/.test(text);
      assert.equal(spellsLotLeaf, file.endsWith('modules/stock/stock.repository.ts') || file.endsWith('modules/stock/stock.tracking.ts'), `${file}: only the stock service spells the path of the stock of a lot`);
      assert.equal(/\$(push|pull|addToSet|set|unset)\b[^;]{0,80}\bserials\b/.test(text), file.endsWith('modules/stock/stock.repository.ts'), `${file}: only the stock repository writes the serial numbers`);
    }
    const repository = code(await readFile(join(SRC, 'modules', 'stock', 'stock.repository.ts'), 'utf8'));
    // The quantities (the total of a storage and the stock of each lot, D-42) are moved by one `$inc` only, in the one `bulkWrite` of `addToStock`, and the paths of the increment are built by `incrementsOf` alone.
    const operators = (name: string): string[] => [...repository.matchAll(new RegExp(`\\$${name}\\b`, 'g'))].map((match) => repository.slice(match.index, match.index + 40).replace(/\s+/g, ' '));
    assert.deepEqual(operators('inc'), ['$inc: incrementsOf(group) } } })),      '.replace(/\s+/g, ' ')], 'the stock is incremented by one bulk write, with the paths of `incrementsOf`');
    assert.ok(/function incrementsOf\(group: AdditionGroup\): Document \{\s*const leaf = `quantity\.__\$\{group\.placeId\.toHexString\(\)\}\.__\$\{group\.storageId\.toHexString\(\)\}`;\s*return \{ \[`\$\{leaf\}\.value`\]: group\.delta, \.\.\.Object\.fromEntries\(\[\.\.\.group\.lots\]\.map\(\(\[hex, delta\]\) => \[`\$\{leaf\}\.lots\.__\$\{hex\}`, roundStock\(delta\)\]\)\) \};\s*\}/.test(repository), 'only the value of a storage and the leaf of each lot are incremented');
    // The one exception is the reset of a storage (step MG6, and the lots and serial numbers of D-42): the single `bulkWrite` that sets the `.value` of the stock of a storage (and the stock of each lot) to the sum of the movements that remain (`recomputeStorageStock`), of the leaf that exists and nothing else.
    const sets = operators('set');
    assert.equal(sets.length, 2, 'the only `$set` are the update date of the product that gets a lot and the recomputation of the reset of a storage');
    assert.ok(sets[0]!.startsWith('$set: { updateDate: at }') && sets[1]!.startsWith('$set: { [`${leaf}.value`]: roundStock('), 'the sets are the ones of the lots and of the reset');
    assert.ok(/filter: \{ _id: id, \[`\$\{leaf\}\.value`\]: \{ \$exists: true \} \}/.test(repository), 'the reset only touches a leaf that exists');
    assert.deepEqual(operators('unset').length, 1, 'the reset removes the stock of the lots that no movement holds, and nothing else is unset');
    assert.ok(/\$unset: Object\.fromEntries\(unset\.map\(\(path\) => \[path, ''\]\)\)/.test(repository) && /const unset = held\.filter\(\(hex\) => !lots\.has\(hex\)\)\.map\(\(hex\) => `\$\{leaf\}\.lots\.__\$\{hex\}`\);/.test(repository), 'only the leaves of lots');
    // The serial numbers (`serials[]`) and the master data of the lots (`lots[]`, only the push of a new lot here) are written only by these updates; every other `$push` is the accumulator of an aggregation.
    const pushes = operators('push').filter((push) => !push.startsWith('$push: { $cond'));
    assert.equal(pushes.length, 3);
    assert.ok(pushes[0]!.startsWith('$push: { lots: entry.lot }') && pushes[1]!.startsWith('$push: { serials: { $each:') && pushes[2]!.startsWith('$push: { serials: { $each:'));
    const pulls = operators('pull');
    assert.equal(pulls.length, 2);
    assert.ok(pulls[0]!.startsWith('$pull: { serials: { number:') && pulls[1]!.startsWith('$pull: { serials: { placeId'));
    const writes = [...repository.matchAll(/^.*bulkWrite\(.*$/gm)];
    assert.equal(writes.length, 4, 'the stock repository has four bulk writes: the increment, the creation of lots, the serial numbers and the reset of a storage');
    assert.ok(!/replaceOne|findOneAnd|deleteOne|deleteMany|\.drop\(/.test(repository), 'the stock repository only increments, sets (reset), pushes and pulls, and inserts the movements');
    assert.deepEqual([...repository.matchAll(/\.(insert\w*|update\w*)\(/g)].map((match) => match[1]), ['insertOne']);
  });

  it('no module outside src/db/databases.ts selects a database directly', async () => {
    const allowed = join(SRC, 'db', 'databases.ts');
    let seen = false;
    for (const file of await sourceFiles()) {
      const uses = /\.db\(/.test(await readFile(file, 'utf8'));
      if (file === allowed) {
        seen = uses;
      } else {
        assert.equal(uses, false, `${file} must obtain databases only from createDatabases`);
      }
    }
    assert.equal(seen, true, 'databases.ts is expected to be the single place');
  });
});
