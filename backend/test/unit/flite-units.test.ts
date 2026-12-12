import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { DEFAULT_LIMITS, compute } from '../../src/modules/activations/activations.engine.ts';
import { toLineView } from '../../src/modules/activations/activations.mapper.ts';
import type { GroupFacts } from '../../src/modules/activations/activations.repository.ts';
import type { Line } from '../../src/modules/activations/activations.types.ts';
import { DEFAULT_PRICE_LIST } from '../../src/modules/settings/price-list.ts';
import { dealerViewOf, fromDocument, toDetail, toListItem } from '../../src/modules/flite/flite.mapper.ts';
import { createFliteRepository } from '../../src/modules/flite/flite.repository.ts';
import { createFliteService, endOfYear } from '../../src/modules/flite/flite.service.ts';
import { dealerFilter, dealerIdOf } from '../../src/modules/flite/flite.scope.ts';
import { fliteLegacyPasswordHash } from '../../src/modules/flite/flite.password.ts';
import { createProvinceReader } from '../../src/modules/flite/flite.provinces.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { principalOf } from '../helpers/principal.ts';

const NOW = new Date('2026-06-15T10:00:00Z');
const account = (over: Record<string, unknown> = {}) => ({ _id: new ObjectId(), email: 'a@b.test', status: true, createdAt: new Date('2026-05-10T10:00:00Z'), ...over });
const noGroups = new Map<string, GroupFacts>();
const computation = (accounts: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => ({
  repository: { readPlaces: async () => [], readFliteAccounts: async (_w: unknown, _t: unknown, after: ObjectId | null, limit: number) => accounts.filter((entry) => after === null || (entry['_id'] as ObjectId).toHexString() > after.toHexString()).slice(0, limit) },
  groups: noGroups,
  groupIds: [] as ObjectId[],
  fliteTarget: { kind: 'all' as const },
  window: { from: null, to: new Date('2099-01-01T00:00:00Z') },
  section: 'activations' as const,
  pricesOf: () => DEFAULT_PRICE_LIST,
  now: NOW,
  keepLines: true,
  limits: DEFAULT_LIMITS,
  ...over,
});

describe('the fLite accounts in the engine', () => {
  it('bills each creation month from January to December, the creation month not paid, and December for no months', async () => {
    const accounts = Array.from({ length: 12 }, (_value, month) => account({ createdAt: new Date(Date.UTC(2026, month, 15, 10)) }));
    const buckets = await compute(computation(accounts));
    const months = [...buckets.get('none')!.lines].sort((a, b) => a.activatedAt.getTime() - b.activatedAt.getTime()).map((line) => line.months);
    assert.deepEqual(months, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    assert.equal(buckets.get('none')!.fliteAmountCents, 1000 * 66);
  });

  it('bills a full year for an earlier year when the reference year is given, and one instalment in the renewals', async () => {
    const old = account({ createdAt: new Date('2024-02-01T10:00:00Z') });
    const detail = await compute(computation([old], { referenceYear: 2026 }));
    assert.equal(detail.get('none')!.lines[0]!.months, 12);
    const renewals = await compute(computation([old], { section: 'renewals' }));
    assert.deepEqual([renewals.get('none')!.lines[0]!.months, renewals.get('none')!.lines[0]!.amountCents], [1, 1000]);
  });

  it('reads the accounts in batches, flags the disabled and the expired ones, and tolerates odd documents', async () => {
    const accounts = [
      account({ status: false, subscriptionExpiration: new Date('2020-01-01T00:00:00Z'), dealerId: 'zz' }),
      account({ createdAt: 'text', companies: [null] }),
      account({ companies: 'x', subscriptionExpiration: 'never' }),
      account({ companies: [{ stores: 'x' }], email: 7 }),
    ].sort((a, b) => (a._id as ObjectId).toHexString().localeCompare((b._id as ObjectId).toHexString()));
    const seen: string[] = [];
    const buckets = await compute(computation(accounts, { limits: { ...DEFAULT_LIMITS, batch: 2 }, observeFlite: (_line: Line, key: string) => seen.push(key) }));
    const lines = buckets.get('none')!.lines;
    assert.equal(lines.length, 4);
    assert.equal(seen.length, 4);
    assert.ok(lines.some((line) => line.flags.includes('fliteDisabled') && line.flags.includes('fliteExpired')));
    assert.ok(lines.every((line) => line.product === 'flite' && line.plan === null && line.items.length === 1));
    assert.ok(lines.some((line) => line.groupName === '' && line.companyName !== undefined));
  });

  it('stops at the limit of accounts, keeps no lines when not asked and marks the overflow', async () => {
    const accounts = Array.from({ length: 3 }, () => account());
    await assert.rejects(compute(computation(accounts, { limits: { ...DEFAULT_LIMITS, maxPlaces: 2 } })), /more than 2 fLite accounts/);
    const none = await compute(computation(accounts, { keepLines: false }));
    assert.deepEqual([none.get('none')!.lines.length, none.get('none')!.fliteAccounts], [0, 3]);
    const capped = await compute(computation(accounts, { limits: { ...DEFAULT_LIMITS, maxLines: 1 } }));
    assert.deepEqual([capped.get('none')!.lines.length, capped.get('none')!.overflow], [1, true]);
    assert.equal((await compute(computation(accounts, { fliteTarget: undefined }))).size, 0);
  });

  it('shows an fLite line with the e-mail of the account, or the group name when the line has none', () => {
    const id = new ObjectId();
    const base: Line = { groupId: id, groupName: 'g@x.test', companyId: id, companyName: 'C', placeId: id, placeName: 'S', activatedAt: NOW, plan: null, items: [], monthlyCents: 0, months: 0, amountCents: 0, flags: [], product: 'flite' };
    assert.deepEqual(toLineView(base).fliteAccount, { id: id.toHexString(), email: 'g@x.test' });
    assert.deepEqual(toLineView({ ...base, email: 'e@x.test' }).fliteAccount, { id: id.toHexString(), email: 'e@x.test' });
    const { product: _product, ...cloud } = base;
    assert.equal(toLineView(cloud).product, 'cloud');
  });
});

describe('the fLite mapper and scope', () => {
  it('reads odd documents tolerantly and names a dealer that has no name by his id', () => {
    const odd = fromDocument({ _id: new ObjectId(), email: 5, status: 'yes', companies: [{ stores: [{ sectors: 'x' }] }] });
    assert.deepEqual([odd.email, odd.status, odd.store?.sectors, odd.company?.companyName], ['', false, [], null]);
    const sectors = fromDocument({ _id: new ObjectId(), companies: [{ stores: [{ sectors: ['Retail', 4] }] }] });
    assert.deepEqual(sectors.store?.sectors, ['Retail']);
    assert.equal(fromDocument({ _id: new ObjectId(), companies: [{}] }).store, null);
    const dealerId = new ObjectId();
    const withDealer = fromDocument({ _id: new ObjectId(), dealerId: dealerId.toHexString() });
    assert.deepEqual(dealerViewOf(withDealer, new Map()), { id: dealerId.toHexString(), name: dealerId.toHexString() });
    assert.deepEqual(dealerViewOf(withDealer, new Map([[dealerId.toHexString(), 'Alfa']])), { id: dealerId.toHexString(), name: 'Alfa' });
    assert.equal(toListItem(odd, new Map(), NOW).companyName, null);
    assert.equal(toDetail(odd, new Map(), NOW).updatedAt, null);
    const stamped = new Date('2026-05-02T10:00:00.000Z');
    const created = new Date('2026-05-01T10:00:00.000Z');
    assert.equal(toDetail(fromDocument({ _id: new ObjectId(), updatedAt: created }), new Map(), NOW).updatedAt, created.toISOString());
    assert.equal(toDetail(fromDocument({ _id: new ObjectId(), updatedAt: created, updateDate: stamped }), new Map(), NOW).updatedAt, stamped.toISOString());
    assert.equal(dealerViewOf(odd, new Map()), null);
  });

  it('builds the dealer filters and the dealer ids', () => {
    const id = new ObjectId();
    assert.deepEqual(dealerFilter({ kind: 'all' }), {});
    assert.deepEqual(dealerFilter({ kind: 'dealer', id }), { dealerId: { $in: [id, id.toHexString()] } });
    assert.ok('$nor' in dealerFilter({ kind: 'none' }));
    assert.deepEqual([dealerIdOf(id)?.equals(id), dealerIdOf(id.toHexString())?.equals(id), dealerIdOf('x'), dealerIdOf(null), dealerIdOf(5)], [true, true, null, null, null]);
    // An id in upper case is no dealer, for the reader as for the filters: the two agree, so no account counts for a dealer whose own filter misses it.
    assert.equal(dealerIdOf('ABCDEF0123456789ABCDEF01'), null);
    assert.deepEqual(dealerFilter({ kind: 'none' }), { $nor: [{ dealerId: { $type: 'objectId' } }, { dealerId: { $regex: '^[0-9a-f]{24}$' } }] });
  });

  it('hashes with the legacy format and the pepper of the server, and ends the year of a subscription in UTC', () => {
    const pepper = new Secret('pepper-for-the-test');
    assert.match(fliteLegacyPasswordHash('Aa1!aaaa', pepper), /^[0-9a-f]{128}$/);
    assert.notEqual(fliteLegacyPasswordHash('Aa1!aaaa', pepper), fliteLegacyPasswordHash('Aa1!aaab', pepper));
    assert.deepEqual(endOfYear(new Date('2026-03-04T05:06:07Z')), new Date('2026-12-31T23:59:59.999Z'));
  });

  it('reads the provinces of the country, or none when it has none', async () => {
    assert.equal(await createProvinceReader(async () => null)(), null);
    assert.equal(await createProvinceReader(async () => ({ areas: [] }))(), null);
    assert.deepEqual([...(await createProvinceReader(async () => ({ areas: [{ code: 'rm' }, { code: 5 }, null, 'x'] }))())!], ['RM']);
  });
});

describe('the fLite repository and service guards', () => {
  it('creates the lock once, ignores a duplicate key and reports any other error', async () => {
    let fail: unknown = null;
    const databases = { common: () => ({ collection: () => ({ updateOne: async () => { if (fail !== null) { throw fail; } } }) }) } as never;
    const repository = createFliteRepository(databases);
    await repository.ensureLock(NOW);
    fail = Object.assign(new Error('duplicate'), { code: 11000 });
    await repository.ensureLock(NOW);
    fail = Object.assign(new Error('other'), { code: 1 });
    await assert.rejects(repository.ensureLock(NOW), /other/);
    fail = null;
    await assert.rejects(createFliteRepository({ common: () => ({ collection: () => ({ updateOne: async () => { throw undefined; } }) }) } as never).ensureLock(NOW));
  });

  it('refuses a perimeter that is not the platform or a dealer, and a write that finds the account changed', async () => {
    const id = new ObjectId();
    const repository = {
      findById: async () => ({ ...fromDocument({ _id: id, email: 'a@b.test', companies: [{ id: 'c', stores: [{ id: 's' }] }] }) }),
      update: async () => false,
      ensureLock: async () => undefined,
      lock: async () => undefined,
      findTaken: async () => ({ email: false, vatNumber: false }),
      transaction: async (work: (session: never) => Promise<unknown>) => work({} as never),
    };
    const service = createFliteService({ repository: repository as never, dealers: { readDealers: async () => new Map() }, provinces: async () => null, pepper: new Secret('p'), activityLog: { record: async () => undefined } as never, versionKey: Buffer.alloc(32, 1), now: () => NOW.getTime() });
    const group = principalOf('SA');
    await assert.rejects(service.get(group, id), { code: 'FORBIDDEN' });
    const tag = (await service.get(principalOf('PSA'), id)).version;
    await assert.rejects(service.update(principalOf('PSA'), id, tag, { name: 'X' }, { requestId: 'r', ip: null } as never), { code: 'PRECONDITION_FAILED' });
    // A request with no resolved address is logged without one.
    repository.update = async () => true;
    const logged: unknown[] = [];
    const logging = createFliteService({ repository: repository as never, dealers: { readDealers: async () => new Map() }, provinces: async () => null, pepper: null, activityLog: { record: async (entry: unknown) => void logged.push(entry) } as never, versionKey: Buffer.alloc(32, 1), now: () => NOW.getTime() });
    await logging.update(principalOf('PSA'), id, tag, { name: 'X' }, { requestId: 'r', ip: null } as never);
    assert.equal(logged.length, 1);
    assert.ok(!('ip' in (logged[0] as object)));
  });
});
