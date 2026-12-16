import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createPublicOrdersService } from '../../src/modules/public-orders/public-orders.service.ts';
import type { PublicOrdersServiceDeps } from '../../src/modules/public-orders/public-orders.service.ts';
import type { PublicOrderBody } from '../../src/modules/public-orders/public-orders.schemas.ts';
import type { ApiKeyPrincipal } from '../../src/shared/security/scope/principal.ts';
import type { Request, Response } from 'express';
import { requireGroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { principalOf } from '../helpers/principal.ts';

/** The creation of an order of the public API up to its transaction, over fake collaborators: how a failure of the transaction is answered, without any race. */
const NOW = Date.parse('2026-12-14T12:00:00.000Z');
const groupId = new ObjectId();
const placeId = new ObjectId();
const productId = new ObjectId();
const keyId = new ObjectId();

/** The verified access of a group that has the delivery and take-away feature on (the shared helper builds a group with no feature). */
async function deliveryAccess(caller: ReturnType<typeof principalOf>): Promise<GroupAccess> {
  const handler = requireGroupAccess({ findAccess: async (id) => ({ availability: 'available', group: { _id: id, dataCluster: 'cluster0', settings: { delivery: true } } }), resolveCluster: () => 'cluster0' });
  const res = { locals: { auth: caller } } as unknown as Response;
  await handler({ params: { groupId: groupId.toHexString() } } as unknown as Request, res, () => undefined);
  return res.locals.groupAccess as GroupAccess;
}

/** A write rejected as the server does: with the code, the message and the pattern of the key it names. */
const duplicate = (keyPattern?: Document, message = 'E11000 duplicate key error'): MongoServerError => new MongoServerError({ code: 11000, message, ...(keyPattern === undefined ? {} : { keyPattern }) });

/** Everything the creation reads, valid for a pickup order; `transaction` is what the single transaction of the group does when the service asks for it. */
async function build(transaction: () => Promise<unknown>) {
  const caller = principalOf('SA', { groupId });
  const access = await deliveryAccess(caller);
  const announced: unknown[] = [];
  const deps = {
    databases: { group: () => ({ client: { withSession: (work: (session: unknown) => Promise<unknown>) => work({ withTransaction: transaction }) } }) },
    callers: { callerOf: async () => caller },
    catalog: {
      place: async () => ({ _id: placeId, listId: 'L', deliveryTakeAway: { status: true, delivery: false } }),
      currency: async () => 'EUR',
      products: async () => [{ _id: productId, status: true, integrations: { floodOrders: true } }],
      categories: async () => [],
    },
    orders: { taken: async () => false },
    state: { assess: async () => ({ kind: 'ok' }) },
    keys: { findActiveOfPlace: async () => ({}) },
    events: { presences: async () => [{ ackedSeq: 0, seenAt: new Date(NOW) }] },
    announcer: { announce: async (...args: unknown[]) => { announced.push(args); } },
    orderIndexes: { ensure: async () => true },
    eventIndexes: { ensure: async () => true },
    limiter: { consume: async () => ({ allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 0, resetSeconds: 1 }) },
    keyPlaceBudget: { bucket: 'key-place', limit: 10 },
    placeBudget: { bucket: 'place', limit: 10 },
    now: () => NOW,
  } as unknown as PublicOrdersServiceDeps;
  const body = { placeId, reference: 'ref-1', deliveryType: 'pickup', customer: { name: 'Ada', telephone: '1' }, products: [{ productId, quantity: 1, grossCents: 100 }], totalCents: 100 } as unknown as PublicOrderBody;
  return { service: createPublicOrdersService(deps), access, body, principal: { keyId } as unknown as ApiKeyPrincipal, announced };
}

describe('the failure of the transaction that creates an order of the public API', () => {
  it('answers a duplicate public key as the conflict of the reference, whatever the form in which the server names the index', async () => {
    for (const refused of [duplicate({ 'floodCloud.publicKey': 1 }), duplicate(undefined, 'E11000 duplicate key error index: floodCloud.publicKey_1 dup key')]) {
      const { service, access, body, principal, announced } = await build(async () => { throw refused; });
      await assert.rejects(service.create(principal, access, body), { code: 'CONFLICT', details: [{ field: 'reference', issue: 'taken' }] });
      assert.equal(announced.length, 0, 'nothing is announced to the store');
    }
  });

  it('rethrows any other failure as it is: another duplicate key, a failure of the database, a bug', async () => {
    const failures = [duplicate({ other: 1 }), new MongoServerError({ code: 112, message: 'write conflict' }), new TypeError('bug')];
    for (const failure of failures) {
      const { service, access, body, principal, announced } = await build(async () => { throw failure; });
      await assert.rejects(service.create(principal, access, body), (error: unknown) => error === failure);
      assert.equal(announced.length, 0);
    }
  });
});
