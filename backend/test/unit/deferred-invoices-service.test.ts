import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { decodeGroupCursor, encodeGroupCursor } from '../../src/modules/deferred-invoices/deferred-invoices.cursor.ts';
import { createDeferredInvoicesService, groupKeyOf } from '../../src/modules/deferred-invoices/deferred-invoices.service.ts';
import type { DeferredInvoicesDeps } from '../../src/modules/deferred-invoices/deferred-invoices.service.ts';
import type { DeferredInvoicesBody } from '../../src/modules/deferred-invoices/deferred-invoices.schemas.ts';
import { principalOf } from '../helpers/principal.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import type { ReadOnlySet } from '../../src/shared/security/frozen.ts';
import type { Permission } from '../../src/shared/security/rbac/permissions.ts';

/** The pieces of the tool of the deferred invoices that need no database: the cursor, the key of a group, and the two ways a request ends before or while the groups are made. */
const access = { groupId: fixtureId('group', 1) } as never;
const client = { requestId: 'r1', ip: null, userAgent: null };
const id = new ObjectId();
const body = (): DeferredInvoicesBody => ({ source: 'receipts', groups: [{ companyId: new ObjectId(), contactId: new ObjectId(), ids: [id] }] });

/** Dependencies whose repository finds the source and its point of sale, and whose creation of documents is the one given. */
function deps(create: DeferredInvoicesDeps['documents']['create'], errors: unknown[] = []): DeferredInvoicesDeps {
  return {
    repository: {
      candidates: async () => ({ groups: [], withoutCustomer: [] }),
      countGroups: async () => 0,
      streamGroups: async function* () {},
      heads: async () => [{ id, placeId: fixtureId('place', 1), kind: 'receipt' }],
      selection: async () => [],
      paymentTerms: async () => ({ conditions: 'TP02', method: 'MP05' }),
    },
    sales: { names: async () => ({ companies: new Map(), places: new Map(), categories: new Map() }) },
    documents: { create },
    logger: { debug() {}, info() {}, warn() {}, error: (_message, fields) => void errors.push(fields?.['error']) },
    now: () => Date.UTC(2026, 11, 4),
  };
}

describe('the cursor of the groups', () => {
  it('goes round and refuses anything the server did not issue', () => {
    const last = { company: 'a'.repeat(24), customer: 'b'.repeat(24) };
    assert.deepEqual(decodeGroupCursor(encodeGroupCursor(last)), last);
    const raw = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const bad of ['', 'a b', raw({ ver: 2, c: last.company, u: last.customer }), raw({ ver: 1, c: last.company }), raw({ ver: 1, c: 'A'.repeat(24), u: last.customer }), raw({ ver: 1, c: 1, u: 2 }), raw([1]), raw(null), Buffer.from('{').toString('base64url')]) {
      assert.throws(() => decodeGroupCursor(bad), (error) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && error.details?.[0]?.field === 'cursor');
    }
  });
});

describe('the key of a group', () => {
  it('is a stable key of the shape of the keys of the clients, different for every position and every request', () => {
    const key = '3f2b8a7e-1c4d-4e5f-9a6b-7c8d9e0f1a2b'; // gitleaks:allow (fake test value)
    assert.match(groupKeyOf(key, 0), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.equal(groupKeyOf(key, 3), groupKeyOf(key, 3));
    assert.notEqual(groupKeyOf(key, 0), groupKeyOf(key, 1));
    assert.notEqual(groupKeyOf(key, 0), groupKeyOf('3f2b8a7e-1c4d-4e5f-9a6b-7c8d9e0f1a2c', 0));
  });
});

describe('the creation of the invoices of a service', () => {
  it('is refused without the permission to write sales, before anything is read', async () => {
    const permissions = new Set<Permission>(['documents:write', 'documents:read']) as ReadOnlySet<Permission>;
    const caller = principalOf('SA', { permissions });
    const service = createDeferredInvoicesService(deps(async () => assert.fail('nothing is made')));
    await assert.rejects(service.create(caller, access, body(), client, 'k'), (error) => error instanceof AppError && error.code === 'FORBIDDEN');
  });

  it('reports a group that fails with something that is not an error of the API as an internal error, logs it and goes on to the next group', async () => {
    const errors: unknown[] = [];
    const boom = new Error('the database is gone');
    let made = 0;
    const service = createDeferredInvoicesService(
      deps(async () => {
        made += 1;
        if (made === 1) {
          throw boom;
        }
        throw new AppError('CONFLICT', { details: [{ field: 'saleIds.0', issue: 'invalid' }] });
      }, errors),
    );
    const two = { ...body(), groups: [body().groups[0]!, { ...body().groups[0]!, ids: [id] }] } as DeferredInvoicesBody;
    const result = await service.create(principalOf('SA'), access, two, client, 'k');
    assert.deepEqual(result.results.map((entry) => [entry.status, entry.error]), [
      ['failed', { code: 'INTERNAL_ERROR', status: 500, details: [] }],
      ['failed', { code: 'CONFLICT', status: 409, details: [{ field: 'ids.0', issue: 'invalid' }] }],
    ]);
    assert.deepEqual([errors, result.summary], [[boom], { requested: 2, created: 0, existing: 0, failed: 2 }]);
  });

  it('names the failure of a group without details as having none', async () => {
    const service = createDeferredInvoicesService(deps(async () => Promise.reject(new AppError('SERVICE_UNAVAILABLE'))));
    const result = await service.create(principalOf('SA'), access, body(), client, 'k');
    assert.deepEqual(result.results[0]!.error, { code: 'SERVICE_UNAVAILABLE', status: 503, details: [] });
  });
});

describe('the candidates of a service', () => {
  it('leaves the name of a company that the group does not know empty', async () => {
    const row = { company: 'a'.repeat(24), customer: null, count: 1, total: 1.006, unpaid: 0, placeIds: [], firstDate: new Date(0), lastDate: new Date(0), ids: [id], customerCopy: { companyName: null, name: null, surname: null, type: null } };
    const service = createDeferredInvoicesService({ ...deps(async () => assert.fail('nothing is made')), repository: { ...deps(async () => assert.fail('nothing is made')).repository, candidates: async () => ({ groups: [], withoutCustomer: [row] }) } });
    const query = { source: 'receipts', from: new Date(0), to: new Date(1) } as never;
    const result = await service.candidates(principalOf('SA'), access, query);
    assert.deepEqual(result.withoutCustomer.map((entry) => [entry.company, entry.total]), [[{ id: 'a'.repeat(24), name: null }, 1.01]]);
  });
});

describe('the creation from a selection of sales of a service', () => {
  it('is refused without the permission to write sales, before anything is read', async () => {
    const permissions = new Set<Permission>(['documents:write', 'documents:read']) as ReadOnlySet<Permission>;
    const caller = principalOf('SA', { permissions });
    const service = createDeferredInvoicesService({ ...deps(async () => assert.fail('nothing is made')), repository: { ...deps(async () => assert.fail('no')).repository, selection: async () => assert.fail('nothing is read') } });
    await assert.rejects(service.createFromSales(caller, access, { ids: [id] }, client, 'k'), (error) => error instanceof AppError && error.code === 'FORBIDDEN');
  });
});
