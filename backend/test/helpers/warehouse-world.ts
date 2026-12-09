import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from './backoffice.ts';
import { fixtureId, legacyPermissions } from './legacy-fixtures.ts';
import type { TestDatabases } from './mongo.ts';
import { SALES_WAREHOUSE_RULES } from './store-sales.ts';
import { startStoreWorld } from './store-keys.ts';
import type { StoreWorld } from './store-keys.ts';

/** A world for the tests of the warehouse (steps MG2 and MG3): the group of the store world with the module on, two points of sale of one company with two storages and one of another company, the rules, the people of every role and some contacts. */
export interface WarehouseWorld {
  readonly ctx: TestDatabases;
  readonly world: StoreWorld;
  readonly company: ObjectId;
  /** The point of sale of the group the CA and the PA own. */
  readonly place: ObjectId;
  readonly cashStorage: ObjectId;
  readonly secondStorage: ObjectId;
  /** A second point of sale of the same company, not in the perimeter of the PA. */
  readonly sisterPlace: ObjectId;
  readonly sisterStorage: ObjectId;
  /** A point of sale of another company. */
  readonly otherPlace: ObjectId;
  readonly foreignStorage: ObjectId;
  readonly caOther: ObjectId;
  readonly paOther: ObjectId;
  readonly reader: ObjectId;
  readonly writer: ObjectId;
  readonly supplier: ObjectId;
  readonly supplier2: ObjectId;
  readonly customer: ObjectId;
  readonly plain: ObjectId;
  /** Hexadecimal text of an id. */
  readonly hex: (id: ObjectId) => string;
  /** The group database. */
  readonly db: (index?: number) => ReturnType<TestDatabases['databases']['group']>;
  /** A request of a user (the base path is the group's). */
  readonly call: StoreWorld['as']['call'];
  /** Removes the movements and the products and leaves the module on. */
  readonly reset: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/**
 * Starts the warehouse world: the backoffice over the throw-away databases, the group with `settings.warehouse` on and the rules `ls` (load from suppliers), `l2` (load, no counterpart) and `dc` (unload to customers), one more point of sale of the company and one of
 * another one, and a user of each kind.
 *
 * @param ctx Throw-away databases.
 * @param env Overrides of the environment (the rate limit of the writes of the warehouse is lifted by default, so a test that makes many writes is not limited).
 */
export async function startWarehouseWorld(ctx: TestDatabases, env: Record<string, string> = {}): Promise<WarehouseWorld> {
  const world = await startStoreWorld(ctx, { env: { RATE_LIMIT_WAREHOUSE_WRITE_PER_USER: '100000', ...env } });
  const group = world.group(0);
  const common = () => ctx.databases.common();
  const db = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0');
  const place = group.ownPlaceId;
  const company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  const [cashStorage, secondStorage, sisterStorage, foreignStorage] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
  await common().collection('groups').updateOne(
    { _id: group.groupId },
    {
      $set: {
        warehouseRules: {
          ...SALES_WAREHOUSE_RULES,
          ls: { id: 'ls', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, counterpart: 'suppliers', name: 'Load from suppliers' },
          l2: { id: 'l2', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, name: 'Load indoor' },
          dc: { id: 'dc', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, counterpart: 'customers', name: 'Unload to customers' },
        },
      },
    },
  );
  const sisterPlace = await world.seedPlace(0, 41, 1);
  await common().collection('places').updateOne({ _id: sisterPlace }, { $set: { storages: [{ id: sisterStorage, name: 'Sister', cash: true }] } });
  const otherPlace = await world.seedPlace(0, 40, 2);
  await common().collection('places').updateOne({ _id: otherPlace }, { $set: { storages: [{ id: foreignStorage, name: 'Other', cash: true }] } });
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const writes = matrix({ warehouse: { r: true, w: true } });
  const otherCompany = fixtureId('company', 2);
  const caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: group.groupId, companyId: otherCompany, permissions: writes })).id;
  const paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: group.groupId, companyId: otherCompany, placeId: otherPlace, placesId: [otherPlace], permissions: writes })).id;
  const reader = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: true, w: false } }) })).id;
  const writer = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: false, w: true } }) })).id;
  const [supplier, supplier2, customer, plain] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
  await db().collection('contacts').insertMany([
    { _id: supplier, supplier: true, companyName: 'Fornitore Srl' },
    { _id: supplier2, supplier: true, companyName: 'Altro Fornitore' },
    { _id: customer, customer: true, name: 'Mario', surname: 'Rossi' },
    { _id: plain, name: 'Nobody' },
  ]);
  return {
    ctx,
    world,
    company,
    place,
    cashStorage,
    secondStorage,
    sisterPlace,
    sisterStorage,
    otherPlace,
    foreignStorage,
    caOther,
    paOther,
    reader,
    writer,
    supplier,
    supplier2,
    customer,
    plain,
    hex: (id) => id.toHexString(),
    db,
    call: (...args) => world.as.call(...args),
    reset: async () => {
      await Promise.all([db().collection('warehouse').deleteMany({}), db().collection('products').deleteMany({})]);
      await common().collection('groups').updateOne({ _id: group.groupId }, { $set: { 'settings.warehouse': true } });
    },
    close: () => world.office.close(),
  };
}

/** A fresh idempotency key. */
export const newKey = (): string => randomUUID();

/** The stock a product has in a storage of a point of sale (`quantity.__<place>.__<storage>`), `min` of 1. */
export const stockOf = (place: ObjectId, storage: ObjectId, value: number): Document => ({ [`__${place.toHexString()}`]: { [`__${storage.toHexString()}`]: { value, min: 1 } } });
