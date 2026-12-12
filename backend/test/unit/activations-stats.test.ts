import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { GroupFacts } from '../../src/modules/activations/activations.repository.ts';
import { MAX_STATS_DEALERS, MAX_STATS_ENTRIES, TREND_MONTHS, categoryOf, createStatsAccumulator, trendMonths } from '../../src/modules/activations/activations.stats.ts';
import type { Line } from '../../src/modules/activations/activations.types.ts';

const group = (dealerId: ObjectId | null, statManager = false): GroupFacts => ({ id: new ObjectId(), name: 'g', dealerId, suspended: false, switches: { tobaccos: false, statManager } });
const item = (key: string, amountCents: number, quantity = 1) => ({ key, quantity, unitCents: amountCents, amountCents });
const line = (over: Partial<Line> = {}): Line => ({
  groupId: new ObjectId(),
  groupName: 'g',
  companyId: new ObjectId(),
  companyName: 'c',
  placeId: new ObjectId(),
  placeName: 'p',
  activatedAt: new Date('2026-05-10T10:00:00Z'),
  plan: 'basic',
  items: [item('plan:basic', 2000)],
  monthlyCents: 2000,
  months: 7,
  amountCents: 14000,
  flags: [],
  ...over,
});
const NOW = new Date('2026-06-15T10:00:00Z');
const months = trendMonths(NOW);
const context = (over: Record<string, unknown> = {}) => ({ groups: [], usersByRole: [], dealerName: (key: string) => key, ranking: false, now: NOW, ...over });

describe('the statistics of the activations', () => {
  it('splits the fee items in the categories of the revenue', () => {
    assert.deepEqual(['plan:basic', 'plan:', 'extraDesk', 'kiosk', 'api', 'floodPay', 'tobaccos', 'anything'].map(categoryOf), ['plans', 'plans', 'devices', 'devices', 'api', 'modules', 'modules', 'modules']);
  });

  it('lists the last 24 months, oldest first, across the turn of the year', () => {
    assert.equal(months.length, TREND_MONTHS);
    assert.deepEqual([months[0], months[22], months[23]], ['2024-07', '2026-05', '2026-06']);
    assert.deepEqual([trendMonths(new Date('2026-01-20T10:00:00Z'))[0], trendMonths(new Date('2026-12-20T10:00:00Z'))[0]], ['2024-02', '2025-01']);
    assert.equal(trendMonths(new Date('2026-12-31T23:30:00Z'))[23], '2027-01', 'the month is the one of Rome');
  });

  it('closes an empty accumulator with zeros everywhere and no ranking', () => {
    const stats = createStatsAccumulator(months).finish(context());
    assert.deepEqual(stats.totals, { groups: 0, companies: 0, places: 0, users: 0, excludedPlaces: 0, fliteAccounts: 0, fliteDemoExcluded: 0 });
    assert.deepEqual([stats.devices, stats.placesByPlan, stats.feeItems, stats.integrations, stats.byDealer], [[], [], [], [], null]);
    assert.deepEqual(stats.revenue, { monthlyCents: 0, annualCents: 0, byCategory: [{ category: 'plans', monthlyCents: 0 }, { category: 'devices', monthlyCents: 0 }, { category: 'api', monthlyCents: 0 }, { category: 'modules', monthlyCents: 0 }, { category: 'flite', monthlyCents: 0 }] });
    assert.ok(stats.trend.every((point) => point.places === 0 && point.monthlyCents === 0) && stats.trend.length === 24);
    assert.deepEqual(stats.anomalies.map((entry) => entry.count), [0, 0, 0, 0, 0, 0, 0]);
    assert.equal(stats.generatedAt, NOW.toISOString());
  });

  it('sums exact integer cents, counts a company once, a null plan apart and the activations of the trend by month', () => {
    const company = new ObjectId();
    const accumulator = createStatsAccumulator(months);
    const g = group(null);
    accumulator.add(line({ companyId: company, items: [item('plan:basic', 2000), item('extraDesk', 500, 2)], monthlyCents: 3000, flags: ['expired'] }), { devices: [{ type: ' desk ' }, { type: 'desk' }] }, g, 'none');
    accumulator.add(line({ companyId: company, plan: null, items: [item('plan:', 0)], monthlyCents: 0, activatedAt: new Date('2026-06-01T00:00:00Z'), flags: ['unpricedPlan', 'expired'] }), {}, g, 'none');
    accumulator.add(line({ activatedAt: new Date('2020-01-01T00:00:00Z'), items: [], monthlyCents: 7 }), { devices: 'x', integrations: { floodPay: { status: true }, qodeup: { status: 'true' }, phlex: null } }, group(null, true), 'none');
    accumulator.excluded(2);
    accumulator.excluded(1);
    const stats = accumulator.finish(context({ usersByRole: [{ role: 'SA', count: 2 }, { role: 'CA', count: 1 }] }));
    assert.deepEqual(stats.totals, { groups: 0, companies: 2, places: 3, users: 3, excludedPlaces: 3, fliteAccounts: 0, fliteDemoExcluded: 0 });
    assert.deepEqual(stats.usersByRole, [{ role: 'CA', count: 1 }, { role: 'SA', count: 2 }]);
    assert.deepEqual(stats.revenue.monthlyCents, 3007);
    assert.equal(stats.revenue.annualCents, 36084);
    assert.deepEqual(stats.devices, [{ type: 'desk', count: 2 }]);
    assert.deepEqual(stats.placesByPlan, [{ plan: 'basic', count: 2, monthlyCents: 2000 }, { plan: null, count: 1, monthlyCents: 0 }]);
    assert.deepEqual(stats.feeItems, [{ key: 'plan:basic', quantity: 1, places: 1, monthlyCents: 2000 }, { key: 'extraDesk', quantity: 2, places: 1, monthlyCents: 500 }, { key: 'plan:', quantity: 1, places: 1, monthlyCents: 0 }]);
    assert.deepEqual(stats.integrations, [{ key: 'floodPay', places: 1 }, { key: 'statmanager', places: 1 }]);
    assert.deepEqual(stats.anomalies, [{ flag: 'unpricedPlan', count: 1 }, { flag: 'activationDateFromId', count: 0 }, { flag: 'expired', count: 2 }, { flag: 'groupSuspended', count: 0 }, { flag: 'companyDisabled', count: 0 }, { flag: 'fliteDisabled', count: 0 }, { flag: 'fliteExpired', count: 0 }]);
    assert.deepEqual(stats.trend.filter((point) => point.places > 0), [{ month: '2026-05', places: 1, monthlyCents: 3000, fliteAccounts: 0, fliteMonthlyCents: 0 }, { month: '2026-06', places: 1, monthlyCents: 0, fliteAccounts: 0, fliteMonthlyCents: 0 }]);
  });

  it('counts the fLite accounts apart from the places, in the revenue, the trend, the dealers and the flags, and the demo ones as excluded', () => {
    const x = new ObjectId();
    const accumulator = createStatsAccumulator(months);
    accumulator.add(line({ monthlyCents: 100, items: [item('plan:basic', 100)] }), {}, group(x), x.toHexString());
    accumulator.addFlite(line({ monthlyCents: 1000, items: [item('fliteAccount', 1000)], flags: ['fliteDisabled', 'fliteExpired'], activatedAt: new Date('2026-05-10T10:00:00Z'), product: 'flite' }), x.toHexString());
    accumulator.addFlite(line({ monthlyCents: 500, items: [item('fliteAccount', 500)], activatedAt: new Date('2020-01-01T00:00:00Z'), product: 'flite' }), 'none');
    accumulator.addFlite(line({ monthlyCents: 0, items: [item('fliteAccount', 0)], activatedAt: new Date('2026-05-11T10:00:00Z'), product: 'flite' }), 'none');
    accumulator.fliteExcluded(2);
    accumulator.fliteExcluded(1);
    const stats = accumulator.finish(context({ groups: [group(x)], ranking: true, dealerName: (key: string) => (key === 'none' ? 'Senza' : 'Alfa') }));
    assert.deepEqual([stats.totals.places, stats.totals.fliteAccounts, stats.totals.fliteDemoExcluded], [1, 3, 3]);
    assert.equal(stats.revenue.monthlyCents, 1600);
    assert.deepEqual(stats.revenue.byCategory.find((entry) => entry.category === 'flite'), { category: 'flite', monthlyCents: 1500 });
    assert.deepEqual(stats.feeItems.find((entry) => entry.key === 'fliteAccount'), { key: 'fliteAccount', quantity: 3, places: 3, monthlyCents: 1500 });
    assert.deepEqual(stats.trend.filter((point) => point.fliteAccounts > 0), [{ month: '2026-05', places: 1, monthlyCents: 100, fliteAccounts: 2, fliteMonthlyCents: 1000 }]);
    assert.deepEqual(stats.anomalies.filter((entry) => entry.count > 0), [{ flag: 'fliteDisabled', count: 1 }, { flag: 'fliteExpired', count: 1 }]);
    assert.deepEqual(stats.byDealer?.map((dealer) => [dealer.dealerName, dealer.places, dealer.monthlyCents, dealer.fliteAccounts, dealer.fliteMonthlyCents]), [['Alfa', 1, 1100, 1, 1000], ['Senza', 0, 500, 2, 500]]);
  });

  it('names a device with no usable type unknown, and a line with no plan item still counts', () => {
    const accumulator = createStatsAccumulator(months);
    accumulator.add(line({ items: [], monthlyCents: 0 }), { devices: [{ type: 5 }, null, { type: '' }, { type: 'x'.repeat(100) }] }, group(null), 'none');
    const stats = accumulator.finish(context());
    assert.deepEqual(stats.devices, [{ type: 'unknown', count: 3 }, { type: 'x'.repeat(64), count: 1 }]);
    assert.deepEqual(stats.placesByPlan, [{ plan: 'basic', count: 1, monthlyCents: 0 }]);
  });

  it('ranks the dealers by fee with their groups, the ones with no place included, ties by name, and bounds every list', () => {
    const [x, y] = [new ObjectId(), new ObjectId()];
    const accumulator = createStatsAccumulator(months);
    accumulator.add(line({ monthlyCents: 100, items: [item('plan:basic', 100)] }), {}, group(x), x.toHexString());
    accumulator.add(line({ monthlyCents: 100, items: [item('plan:basic', 100)] }), {}, group(y), y.toHexString());
    accumulator.add(line({ monthlyCents: 500, items: [item('plan:basic', 500)] }), {}, group(null), 'none');
    const names: Record<string, string> = { [x.toHexString()]: 'Zeta', [y.toHexString()]: 'Alfa', none: 'Senza', [new ObjectId().toHexString()]: '' };
    const quiet = new ObjectId();
    const stats = accumulator.finish(context({ groups: [group(x), group(x), group(null), group(quiet)], ranking: true, dealerName: (key: string) => names[key] ?? 'Quiet' }));
    assert.deepEqual(stats.byDealer, [
      { dealerId: null, dealerName: 'Senza', groups: 1, places: 1, monthlyCents: 500, fliteAccounts: 0, fliteMonthlyCents: 0 },
      { dealerId: y.toHexString(), dealerName: 'Alfa', groups: 0, places: 1, monthlyCents: 100, fliteAccounts: 0, fliteMonthlyCents: 0 },
      { dealerId: x.toHexString(), dealerName: 'Zeta', groups: 2, places: 1, monthlyCents: 100, fliteAccounts: 0, fliteMonthlyCents: 0 },
      { dealerId: quiet.toHexString(), dealerName: 'Quiet', groups: 1, places: 0, monthlyCents: 0, fliteAccounts: 0, fliteMonthlyCents: 0 },
    ]);
    const many = createStatsAccumulator(months);
    const same = Array.from({ length: MAX_STATS_DEALERS + 5 }, () => new ObjectId());
    for (const [index, id] of same.entries()) {
      many.add(line({ plan: `p${String(index)}`, items: [item(`plan:p${String(index)}`, index)], monthlyCents: index }), { devices: [{ type: `d${String(index)}` }] }, group(id), id.toHexString());
    }
    const bounded = many.finish(context({ ranking: true, dealerName: (key: string) => key }));
    assert.equal(bounded.byDealer!.length, MAX_STATS_DEALERS);
    assert.deepEqual([bounded.feeItems.length, bounded.placesByPlan.length, bounded.devices.length], [MAX_STATS_DEALERS + 5, MAX_STATS_DEALERS + 5, MAX_STATS_DEALERS + 5].map((n) => Math.min(n, MAX_STATS_ENTRIES)));
    const tied = createStatsAccumulator(months);
    const [p, q] = [new ObjectId(), new ObjectId()].sort((a, b) => a.toHexString().localeCompare(b.toHexString()));
    tied.add(line(), {}, group(q!), q!.toHexString());
    tied.add(line(), {}, group(p!), p!.toHexString());
    assert.deepEqual(tied.finish(context({ ranking: true, dealerName: () => 'Same' })).byDealer!.map((row) => row.dealerId), [p!.toHexString(), q!.toHexString()]);
  });

  it('cuts the keyed lists at the limit, the largest first', () => {
    const accumulator = createStatsAccumulator(months);
    for (let index = 0; index < MAX_STATS_ENTRIES + 10; index += 1) {
      accumulator.add(line({ plan: `p${String(index)}`, items: [item(`plan:p${String(index)}`, index)], monthlyCents: index }), { devices: [{ type: `d${String(index)}` }] }, group(null), 'none');
    }
    const stats = accumulator.finish(context());
    assert.deepEqual([stats.feeItems.length, stats.placesByPlan.length, stats.devices.length], [MAX_STATS_ENTRIES, MAX_STATS_ENTRIES, MAX_STATS_ENTRIES]);
    assert.equal(stats.feeItems[0]!.monthlyCents, MAX_STATS_ENTRIES + 9);
  });
});
