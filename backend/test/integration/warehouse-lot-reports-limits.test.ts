import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { createProductTrackingIndexGuard } from '../../src/modules/products/products.indexes.ts';
import { createGroupDirectoryRepository } from '../../src/modules/users/group-directory.repository.ts';
import { createLotReportsRepository } from '../../src/modules/warehouse/warehouse-lot-reports.repository.ts';
import { createLotReportsService } from '../../src/modules/warehouse/warehouse-lot-reports.service.ts';
import type { LotReportsDeps } from '../../src/modules/warehouse/warehouse-lot-reports.service.ts';
import { createWarehouseReportsRepository } from '../../src/modules/warehouse/warehouse-reports.repository.ts';
import { memoryLogger } from '../helpers/app.ts';

/** The limits of the reports by lot and by serial number (step LT4): the products one page scans, the size of an expiry report and of an export, over a real MongoDB. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const day = (offset: number): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
};
const lotOf = (code: string, offset: number): Document => ({ _id: new ObjectId(), code, expiry: day(offset), supplierId: null, insertDate: new Date('2026-01-01'), updateDate: new Date('2026-01-01') });
const stock = (value: number, lots: Document[] = []): Document => ({ [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value, lots: Object.fromEntries(lots.map((lot) => [`__${hex(lot['_id'] as ObjectId)}`, value / Math.max(1, lots.length)])) } } });

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': true } });
});

const service = async (limits: LotReportsDeps['limits'], now = Date.now) => {
  const principal = principalOf('SA', { groupId: w.world.group(0).groupId });
  const access = (await accessFor(principal, w.world.group(0).groupId))!;
  const logs = memoryLogger();
  return {
    principal,
    access,
    service: createLotReportsService({
      repository: createLotReportsRepository(ctx.databases),
      directory: createGroupDirectoryRepository(ctx.databases),
      users: { findById: async () => null },
      names: createWarehouseReportsRepository(ctx.databases),
      indexes: { ensure: async () => undefined },
      productIndexes: createProductTrackingIndexGuard(ctx.databases, logs.logger),
      now,
      ...(limits === undefined ? {} : { limits }),
    }),
  };
};
const serialProduct = (code: string, numbers: string[]): Document => ({
  _id: new ObjectId(),
  type: 'product',
  code,
  name: { it: code },
  availability: { warehouse: true },
  tracking: 'serial',
  serials: numbers.map((number) => ({ number, placeId: w.place, storageId: w.cashStorage, insertDate: new Date('2026-01-01') })),
  quantity: stock(numbers.length),
});

describe('a page that scans many products', () => {
  it('stops at the products it may scan and goes on from the cursor, so no row is lost or repeated', async () => {
    const products = Array.from({ length: 7 }, (_, index) => serialProduct(`S-${String(index)}`, index % 2 === 0 ? [] : [`N${String(index)}a`, `N${String(index)}b`]));
    await w.db().collection('products').insertMany(products);
    const { service: reports, principal, access } = await service({ block: 2, maxScanned: 3 });
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    let short = 0;
    do {
      const page = await reports.serials(principal, access, { limit: 5, ...(cursor === undefined ? {} : { cursor }) });
      seen.push(...page.items.map((row) => row.number));
      short += page.items.length < 5 && page.page.next !== null ? 1 : 0;
      cursor = page.page.next ?? undefined;
      pages += 1;
    } while (cursor !== undefined && pages < 20);
    assert.deepEqual(seen.sort(), ['N1a', 'N1b', 'N3a', 'N3b', 'N5a', 'N5b']);
    assert.ok(short >= 1, 'a page that stopped at its limit is short and has a next');
    // A cursor of a product that is gone goes on with the next products.
    const first = await reports.serials(principal, access, { limit: 1 });
    await w.db().collection('products').deleteMany({});
    assert.deepEqual((await reports.serials(principal, access, { limit: 1, cursor: first.page.next! })).items, []);
  });
});

describe('the lots that expire', () => {
  it('refuse a report that reads more products or lots than the limits', async () => {
    const lots = [lotOf('A', 5), lotOf('B', 6)];
    await w.db().collection('products').insertMany(
      ['P1', 'P2'].map((code) => ({ _id: new ObjectId(), type: 'product', code, name: { it: code }, availability: { warehouse: true }, tracking: 'lot', lots, quantity: stock(4, lots) })),
    );
    const query = { before: day(30) };
    const products = await service({ maxExpiringProducts: 1 });
    await assert.rejects(products.service.lotsExpiring(products.principal, products.access, query), { code: 'PAYLOAD_TOO_LARGE' });
    const rows = await service({ maxExportRows: 3 });
    await assert.rejects(rows.service.lotsExpiring(rows.principal, rows.access, query), { code: 'PAYLOAD_TOO_LARGE' });
    await assert.rejects(rows.service.lotsExpiringExport(rows.principal, rows.access, query), { code: 'PAYLOAD_TOO_LARGE' });
    const fine = await service({ batchRows: 1 });
    const exported = await fine.service.lotsExpiringExport(fine.principal, fine.access, query);
    const batches: unknown[][] = [];
    for await (const batch of exported.sheet.batches()) {
      batches.push([...batch]);
    }
    assert.deepEqual([exported.total, batches.map((batch) => batch.length)], [4, [1, 1, 1, 1]]);
  });
});

describe('an export', () => {
  it('is refused before the first byte when it has more rows or more pages than the limits, and is read in batches otherwise', async () => {
    await w.db().collection('products').insertMany([serialProduct('S-1', ['A1', 'A2', 'A3']), serialProduct('S-2', ['B1', 'B2'])]);
    const rows = await service({ maxExportRows: 4 });
    await assert.rejects(rows.service.serialsExport(rows.principal, rows.access, {}), { code: 'PAYLOAD_TOO_LARGE' });
    const pages = await service({ batchRows: 1, maxExportPages: 3 });
    await assert.rejects(pages.service.serialsExport(pages.principal, pages.access, {}), { code: 'PAYLOAD_TOO_LARGE' });
    const batched = await service({ batchRows: 2, maxExportPages: 10 });
    const exported = await batched.service.serialsExport(batched.principal, batched.access, {});
    const sizes: number[] = [];
    for await (const batch of exported.sheet.batches()) {
      sizes.push(batch.length);
    }
    assert.deepEqual([exported.total, sizes], [5, [2, 2, 1]]);
    // A group with no row at all exports an empty table.
    await w.db().collection('products').deleteMany({});
    const empty = await batched.service.serialsExport(batched.principal, batched.access, {});
    const none: unknown[] = [];
    for await (const batch of empty.sheet.batches()) {
      none.push(batch);
    }
    assert.deepEqual([empty.total, none.flat()], [0, []]);
  });
});
