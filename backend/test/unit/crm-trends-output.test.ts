import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ANONYMITY_CONSTANTS_FOR_TESTS, protectedPartition } from '../helpers/trends-service.ts';
import { CATALOG_RFM_SEGMENTS } from '../../src/modules/crm/crm.catalog.ts';
import { RESULT_READERS, TRENDS_AMOUNT_STEP, TRENDS_HISTORY_FLOOR, expectedDatesOf, TRENDS_MIN_CUSTOMERS, TRENDS_MIN_RATE_COHORT, TrendsInvariantError, metaAt, setsAt } from '../../src/modules/crm/crm.trends.output.ts';
import type { SelectedSet } from '../../src/modules/crm/crm.trends.output.ts';

type Json = Record<string, unknown>;

const HEX = 'a'.repeat(24);
const HEX2 = 'b'.repeat(24);
const HEX3 = 'c'.repeat(24);

/** A published slice. */
const cell = (customers: number, revenue: number | null = customers * 100, extra: Json = {}): Json => ({ customers, customerShare: 0.1, revenue, revenueShare: revenue === null ? null : 0.1, suppressed: false, ...extra });
/** A slice of counts only, as `new` and `returning` are published. */
const counts = (customers: number, extra: Json = {}): Json => ({ customers, customerShare: 0.1, suppressed: false, ...extra });
const HIDDEN_COUNTS: Json = { customers: null, customerShare: null, suppressed: true };
const HIDDEN: Json = { customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true };

/** A copy of `value` with the member at `path` (`a.b.0.c`) replaced; `undefined` removes it. */
function mutated<T>(value: T, path: string, replacement: unknown): T {
  const copy = structuredClone(value) as Json;
  const steps = path.split('.');
  let at: Json = copy;
  for (const step of steps.slice(0, -1)) {
    at = at[step] as Json;
  }
  const last = steps.at(-1)!;
  if (replacement === undefined) {
    delete at[last];
  } else {
    at[last] = replacement;
  }
  return copy as T;
}

/** Asserts that a reader refuses `answer` with the invariant `reason`. */
function refuses(read: (raw: unknown) => unknown, answer: unknown, reason: string): void {
  let caught: unknown = null;
  try {
    read(answer);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof TrendsInvariantError, `expected ${reason}, got ${caught === null ? 'an answer' : String(caught)}`);
  assert.equal(caught.reason, reason);
  assert.equal(caught.name, 'TrendsInvariantError');
  assert.doesNotMatch(caught.message, /\d{3}/);
}

/** The dates a call for the three months that end with 2026-11, over a profiling window of 12 months, must give back. */
const EXPECTED = expectedDatesOf('2026-11', 3, 12);
const readMeta = (raw: unknown) => metaAt(raw, EXPECTED);

const META: Json = {
  period: { from: '2026-09', to: '2026-11' },
  window: { from: '2025-12-01', to: '2026-11-30', months: 12 },
  horizon: 'window',
  historyFrom: null,
  dataSince: null,
  places: [HEX],
  minCustomers: 10,
  amountsRoundedTo: 10,
};

describe('the constants of the protection', () => {
  it('are the ones of the statistics service', () => {
    assert.deepEqual([TRENDS_MIN_CUSTOMERS, TRENDS_AMOUNT_STEP, TRENDS_MIN_RATE_COHORT], [ANONYMITY_CONSTANTS_FOR_TESTS.minCustomers, ANONYMITY_CONSTANTS_FOR_TESTS.roundTo, ANONYMITY_CONSTANTS_FOR_TESTS.minRateCohort]);
  });
});

describe('the dates of a trends answer', () => {
  it('are computed from the request: the period, the window of the group (the day after the same day of the month a window earlier, clamped) and the last day of the month', () => {
    assert.deepEqual(expectedDatesOf('2026-11', 3, 12), { to: '2026-11', periodFrom: '2026-09', window: { from: '2025-12-01', to: '2026-11-30', months: 12 } });
    assert.deepEqual(expectedDatesOf('2026-02', 1, 12), { to: '2026-02', periodFrom: '2026-02', window: { from: '2025-03-01', to: '2026-02-28', months: 12 } });
    // The same day clamped to a shorter month: 31 March minus one month is 28 February, and the window starts the day after.
    assert.deepEqual(expectedDatesOf('2026-03', 12, 1).window, { from: '2026-03-01', to: '2026-03-31', months: 1 });
    assert.deepEqual(expectedDatesOf('2024-03', 6, 13).window, { from: '2023-03-01', to: '2024-03-31', months: 13 });
    assert.equal(expectedDatesOf('2026-01', 12, 36).periodFrom, '2025-02');
  });

  it('are refused when the answer says other ones: a day of birth in the window, the history, the data start or the period', () => {
    refuses(readMeta, mutated(META, 'window.from', '1983-07-19'), 'meta.window');
    refuses(readMeta, mutated(META, 'window.to', '1983-07-19'), 'meta.window');
    refuses(readMeta, mutated(META, 'window.to', '2026-11-29'), 'meta.window');
    refuses(readMeta, mutated(META, 'period.from', '1983-07'), 'meta.period');
    refuses(readMeta, mutated(META, 'period.to', '2026-10'), 'meta.period');
    // The floor of the history is a constant: a window read has none, a history read has exactly it.
    refuses(readMeta, mutated(META, 'historyFrom', '1983-07-19'), 'meta.historyFrom');
    refuses(readMeta, mutated(mutated(META, 'horizon', 'history'), 'historyFrom', '1983-07-19'), 'meta.historyFrom');
    refuses(readMeta, mutated(mutated(META, 'horizon', 'history'), 'historyFrom', null), 'meta.historyFrom');
    refuses(readMeta, mutated(META, 'horizon', 'history'), 'meta.historyFrom');
    // The data start is a month and never after the last one asked for.
    refuses(readMeta, mutated(META, 'dataSince', '1983-07-19'), 'meta.dataSince');
    // The first sale is not before the floor of the history: a month of birth is not a month of data.
    refuses(readMeta, mutated(META, 'dataSince', '1985-07'), 'meta.dataSince');
    refuses(readMeta, mutated(META, 'dataSince', '2009-12'), 'meta.dataSince');
    assert.equal(readMeta(mutated(META, 'dataSince', '2010-01')).dataSince, '2010-01');
    refuses(readMeta, mutated(META, 'places', [HEX, HEX2, HEX]), 'meta.places');
    refuses(readMeta, mutated(META, 'dataSince', '2026-12'), 'meta.dataSince');
    assert.equal(readMeta(mutated(META, 'dataSince', '2026-11')).dataSince, '2026-11');
  });
});

describe('the meta of a trends answer', () => {
  it('keeps the period, the window, the places as ids and the constants, and drops everything else', () => {
    const meta = readMeta({ ...META, historyFrom: TRENDS_HISTORY_FLOOR, dataSince: '2023-05', horizon: 'history', extra: 'x', secret: { a: 1 } });
    assert.deepEqual(meta, { ...META, historyFrom: TRENDS_HISTORY_FLOOR, dataSince: '2023-05', horizon: 'history' });
    assert.equal('extra' in meta, false);
    assert.deepEqual(readMeta(META), META);
  });

  it('refuses a meta that is not of the expected form, with the fixed code of the broken invariant', () => {
    refuses(readMeta, null, 'meta');
    refuses(readMeta, [], 'meta');
    refuses(readMeta, mutated(META, 'period', 'x'), 'meta.period');
    refuses(readMeta, mutated(META, 'window', null), 'meta.window');
    refuses(readMeta, mutated(META, 'window.months', 'x'), 'meta.window');
    refuses(readMeta, mutated(META, 'horizon', 'forever'), 'meta.horizon');
    refuses(readMeta, mutated(META, 'historyFrom', '2024-01'), 'meta.historyFrom');
    refuses(readMeta, mutated(META, 'dataSince', '2024-01-01'), 'meta.dataSince');
    refuses(readMeta, mutated(META, 'places', 'x'), 'meta.places');
    refuses(readMeta, mutated(META, 'places', ['Bar Roma']), 'meta.places');
    refuses(readMeta, mutated(META, 'places', Array.from({ length: 1001 }, () => HEX)), 'meta.places');
    refuses(readMeta, mutated(META, 'minCustomers', 5), 'meta.protection');
    refuses(readMeta, mutated(META, 'amountsRoundedTo', 1), 'meta.protection');
    refuses(readMeta, mutated(META, 'window.months', 0), 'meta.window');
    refuses(readMeta, mutated(META, 'window.months', 11), 'meta.window');
    refuses(readMeta, mutated(META, 'period.from', '2026-13'), 'meta.period');
    refuses(readMeta, mutated(META, 'period.to', null), 'meta.period');
    refuses(readMeta, mutated(META, 'window.from', '2025-12'), 'meta.window');
    refuses(readMeta, mutated(META, 'window.to', undefined), 'meta.window');
  });
});

const OVERVIEW: Json = {
  status: 'ok',
  activeCustomers: 100,
  new: counts(30),
  returning: counts(70),
  dormant: { customers: 15, suppressed: false, asOf: '2026-11-30' },
  frequency: [
    { bucket: '1', ...cell(40) },
    { bucket: '2-3', ...cell(30) },
    { bucket: '4-9', ...cell(20) },
    { bucket: '10+', ...cell(10) },
  ],
  concentration: { top10Share: 0.2, top10PercentShare: 0.5 },
};

describe('the overview of a trends answer', () => {
  const read = (raw: unknown) => RESULT_READERS.overview(raw, EXPECTED);

  it('reads a published overview, hidden parts and an insufficient one', () => {
    assert.deepEqual(read(OVERVIEW), OVERVIEW);
    // Both slices of a partition hidden, the dormant ones hidden, the shares of the best customers hidden.
    const hidden = { ...OVERVIEW, activeCustomers: 15, new: HIDDEN_COUNTS, returning: HIDDEN_COUNTS, frequency: ['1', '2-3', '4-9', '10+'].map((bucket) => ({ bucket, ...HIDDEN })), dormant: { customers: null, suppressed: true, asOf: '2026-11-30' }, concentration: { top10Share: null, top10PercentShare: null } };
    assert.equal(read(hidden).dormant.customers, null);
    // A slice with nothing in it is shown (it hides nobody).
    assert.equal(read(mutated(OVERVIEW, 'new', counts(0))).new.customers, 0);
    // The active customers are not published, nothing is.
    const none = { ...OVERVIEW, status: 'insufficient', activeCustomers: null, new: HIDDEN_COUNTS, returning: HIDDEN_COUNTS, dormant: { customers: null, suppressed: true, asOf: '2026-11-30' }, frequency: ['1', '2-3', '4-9', '10+'].map((bucket) => ({ bucket, ...HIDDEN })), concentration: { top10Share: null, top10PercentShare: null } };
    assert.equal(read(none).status, 'insufficient');
    // The slices of new and returning are counts: nothing else comes out of them (the amounts are the ones of the frequency).
    assert.deepEqual(Object.keys(read(OVERVIEW)['new']!).sort(), ['customerShare', 'customers', 'suppressed']);
    assert.equal('revenue' in read(mutated(OVERVIEW, 'new', counts(30, { revenue: null, revenueShare: null }))).new, false);
    // Only the best ten, with twenty customers; and only the best tenth, with a tenth and a rest of at least the minimum.
    assert.equal(read({ ...OVERVIEW, activeCustomers: 20, new: counts(10), returning: counts(10), frequency: [{ bucket: '1', ...cell(10) }, { bucket: '2-3', ...cell(10) }, { bucket: '4-9', ...cell(0, 0) }, { bucket: '10+', ...cell(0, 0) }], concentration: { top10Share: 0.4, top10PercentShare: null } }).concentration.top10Share, 0.4);
    assert.equal(read({ ...OVERVIEW, activeCustomers: 100, concentration: { top10Share: null, top10PercentShare: 0.6 } }).concentration.top10PercentShare, 0.6);
    // Members outside the list never pass.
    assert.equal('secret' in read({ ...OVERVIEW, secret: 1 }), false);
  });

  it('refuses an overview that breaks an invariant', () => {
    refuses(read, null, 'overview');
    refuses(read, mutated(OVERVIEW, 'status', 'maybe'), 'overview.status');
    refuses(read, mutated(OVERVIEW, 'activeCustomers', -1), 'overview.activeCustomers');
    refuses(read, mutated(OVERVIEW, 'new', null), 'overview.new');
    refuses(read, mutated(OVERVIEW, 'returning.customers', 3), 'overview.returning');
    refuses(read, mutated(OVERVIEW, 'frequency', 'x'), 'overview.frequency');
    refuses(read, mutated(OVERVIEW, 'frequency', [OVERVIEW['frequency'] as unknown[]][0]!.slice(0, 3)), 'overview.frequency');
    refuses(read, mutated(OVERVIEW, 'frequency.0', 1), 'overview.frequency');
    refuses(read, mutated(OVERVIEW, 'frequency.1.bucket', '4-9'), 'overview.frequency');
    refuses(read, mutated(OVERVIEW, 'frequency.1.customers', 4), 'overview.frequency');
    refuses(read, mutated(OVERVIEW, 'dormant', 1), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'dormant.suppressed', 'no'), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'dormant.customers', 4), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'dormant.suppressed', true), 'overview.dormant');
    refuses(read, mutated(mutated(OVERVIEW, 'dormant.customers', null), 'dormant.suppressed', false), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'dormant.asOf', '2026-11'), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'dormant.asOf', '1983-07-19'), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'dormant.asOf', '2026-11-29'), 'overview.dormant');
    refuses(read, mutated(OVERVIEW, 'concentration', null), 'overview.concentration');
    refuses(read, mutated(OVERVIEW, 'concentration.top10Share', 0.12345), 'overview.concentration');
    refuses(read, mutated(OVERVIEW, 'concentration.top10PercentShare', 2), 'overview.concentration');
    // The best ten of fewer than twenty customers would say the amount of one of them.
    refuses(read, { ...OVERVIEW, activeCustomers: 19, new: counts(10), returning: counts(0), frequency: [], concentration: { top10Share: null, top10PercentShare: null } }, 'overview.frequency');
    refuses(read, { ...OVERVIEW, activeCustomers: 19, new: counts(10), returning: counts(0), frequency: [{ bucket: '1', ...cell(10) }, { bucket: '2-3', ...cell(0, 0) }, { bucket: '4-9', ...cell(0, 0) }, { bucket: '10+', ...cell(0, 0) }], concentration: { top10Share: 0.3, top10PercentShare: null } }, 'overview.concentration');
    refuses(read, { ...OVERVIEW, activeCustomers: null, new: HIDDEN_COUNTS, returning: HIDDEN_COUNTS, concentration: { top10Share: 0.3, top10PercentShare: null } }, 'overview.concentration');
    refuses(read, { ...OVERVIEW, activeCustomers: 40, new: counts(20), returning: counts(20), frequency: [{ bucket: '1', ...cell(10) }, { bucket: '2-3', ...cell(10) }, { bucket: '4-9', ...cell(10) }, { bucket: '10+', ...cell(10) }], concentration: { top10Share: null, top10PercentShare: 0.5 } }, 'overview.concentration');
    refuses(read, { ...OVERVIEW, activeCustomers: null, new: HIDDEN_COUNTS, returning: HIDDEN_COUNTS, concentration: { top10Share: null, top10PercentShare: 0.5 } }, 'overview.concentration');
    // A tenth of 105 customers is 11, and 94 are left: fine; of 109 it is 11 too; but a tenth that is under the minimum is not.
    refuses(read, { ...OVERVIEW, activeCustomers: 85, new: counts(25), returning: counts(60), frequency: [{ bucket: '1', ...cell(35) }, { bucket: '2-3', ...cell(30) }, { bucket: '4-9', ...cell(10) }, { bucket: '10+', ...cell(10) }], concentration: { top10Share: null, top10PercentShare: 0.5 } }, 'overview.concentration');
    // An overview that says it has too few customers has nothing at all.
    const insufficient = { ...OVERVIEW, status: 'insufficient', activeCustomers: null, new: HIDDEN_COUNTS, returning: HIDDEN_COUNTS, dormant: { customers: null, suppressed: true, asOf: '2026-11-30' }, frequency: ['1', '2-3', '4-9', '10+'].map((bucket) => ({ bucket, ...HIDDEN })), concentration: { top10Share: null, top10PercentShare: null } };
    refuses(read, mutated(insufficient, 'activeCustomers', 50), 'overview.status');
    refuses(read, mutated(insufficient, 'new', counts(30)), 'overview.status');
    refuses(read, mutated(insufficient, 'dormant', { customers: null, suppressed: false, asOf: '2026-11-30' }), 'overview.dormant');
    refuses(read, mutated(insufficient, 'dormant', { customers: 12, suppressed: false, asOf: '2026-11-30' }), 'overview.status');
    refuses(read, mutated(insufficient, 'concentration.top10Share', 0.3), 'overview.concentration');
    // A partition that hides a single slice, or whose hidden part can be read back from the total.
    refuses(read, mutated(OVERVIEW, 'new', HIDDEN), 'overview.new');
    refuses(read, { ...OVERVIEW, activeCustomers: 100, new: counts(95), returning: HIDDEN_COUNTS }, 'overview.new');
    refuses(read, { ...OVERVIEW, activeCustomers: 5, new: cell(10, 100), returning: counts(10), concentration: { top10Share: null, top10PercentShare: null } }, 'overview.new');
    refuses(read, mutated(OVERVIEW, 'frequency.0', { bucket: '1', ...HIDDEN }), 'overview.frequency');
    // The whole of the partition is hidden or none of it is.
    refuses(read, { ...OVERVIEW, activeCustomers: null, new: counts(30), returning: HIDDEN_COUNTS, concentration: { top10Share: null, top10PercentShare: null } }, 'overview.new');
    // A slice that is hidden shows nothing; a slice that is shown shows its customers, and no share of an amount it does not show.
    refuses(read, mutated(OVERVIEW, 'new', { ...HIDDEN, customerShare: 0.1 }), 'overview.new');
    refuses(read, mutated(OVERVIEW, 'new', { ...cell(30), customers: null }), 'overview.new');
    refuses(read, mutated(OVERVIEW, 'new', cell(30, null, { revenueShare: 0.1 })), 'overview.new');
    refuses(read, mutated(OVERVIEW, 'new', cell(30, 15)), 'overview.new');
    // new and returning with an amount, whatever it is: the amount of the frequency, taken from it, would give back a slice that the frequency hides.
    refuses(read, mutated(OVERVIEW, 'new', cell(30)), 'overview.new');
    refuses(read, mutated(OVERVIEW, 'returning', cell(70)), 'overview.returning');
    refuses(read, mutated(OVERVIEW, 'returning', counts(70, { revenue: 1330 })), 'overview.returning');
    refuses(read, mutated(OVERVIEW, 'new', counts(30, { revenueShare: 0.2 })), 'overview.new');
    // An amount that is not a whole multiple of ten is refused wherever it is published.
    refuses(read, mutated(OVERVIEW, 'frequency.0', { bucket: '1', ...cell(40, 15) }), 'overview.frequency');
    // The shares of the amounts need an amount in every slice that is shown.
    refuses(read, mutated(OVERVIEW, 'frequency.1', { bucket: '2-3', ...cell(30, null) }), 'overview.frequency');
    // The best tenth: of 91 to 100 customers it is the best ten; of 101 to 190 it is 11 to 19 customers, and against the best ten it would give the amount of 1 to 9 of them; from 191 it is 20 or more.
    const wide = (active: number): Json => ({ ...OVERVIEW, activeCustomers: active, new: counts(active / 2), returning: counts(active / 2), frequency: [{ bucket: '1', ...cell(active / 2) }, { bucket: '2-3', ...cell(active / 2 - 20) }, { bucket: '4-9', ...cell(10) }, { bucket: '10+', ...cell(10) }], concentration: { top10Share: 0.2, top10PercentShare: 0.3 } });
    for (const active of [102, 110, 150, 190]) {
      refuses(read, wide(active), 'overview.concentration');
    }
    for (const active of [100, 192, 200, 400]) {
      assert.equal(read(wide(active)).concentration.top10PercentShare, 0.3, String(active));
    }
  });
});

const COHORTS: Json = {
  status: 'ok',
  cohorts: [
    {
      month: '2026-01',
      customers: 40,
      suppressed: false,
      returns: [
        { months: 1, rate: 0.25, complete: true },
        { months: 3, rate: null, complete: false },
      ],
    },
    { month: '2026-02', customers: null, suppressed: true, returns: [] },
    { month: '2026-03', customers: 12, suppressed: false, returns: [{ months: 6, rate: null, complete: true }] },
  ],
};

describe('the cohorts of a trends answer', () => {
  const read = (raw: unknown) => RESULT_READERS.cohorts(raw, EXPECTED);

  it('reads published and hidden cohorts and an empty insufficient answer', () => {
    assert.deepEqual(read(COHORTS), COHORTS);
    assert.deepEqual(read({ status: 'insufficient', cohorts: [] }), { status: 'insufficient', cohorts: [] });
    assert.equal(read(mutated(COHORTS, 'cohorts.0.returns.0.rate', 0.55)).cohorts[0]!.returns[0]!.rate, 0.55);
  });

  it('refuses a cohort that breaks an invariant', () => {
    refuses(read, 5, 'cohorts');
    refuses(read, mutated(COHORTS, 'status', 'x'), 'cohorts.status');
    refuses(read, mutated(COHORTS, 'cohorts', 'x'), 'cohorts.cohorts');
    refuses(read, mutated(COHORTS, 'cohorts', Array.from({ length: 37 }, () => (COHORTS['cohorts'] as unknown[])[1])), 'cohorts.cohorts');
    refuses(read, mutated(COHORTS, 'cohorts.0', null), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.0.suppressed', 'no'), 'cohorts.cohort');
    const noRate = mutated(COHORTS, 'cohorts.0.returns.0.rate', null);
    refuses(read, mutated(noRate, 'cohorts.0.customers', 4), 'cohorts.cohort');
    refuses(read, mutated(noRate, 'cohorts.0.customers', 0), 'cohorts.cohort');
    refuses(read, mutated(noRate, 'cohorts.0.customers', null), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.1.customers', 30), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.0.suppressed', true), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.1.returns', [{ months: 1, rate: null, complete: true }]), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.0.month', '2026-1'), 'cohorts.cohort');
    // A month outside the window of the profiling, before it or after the period.
    refuses(read, mutated(COHORTS, 'cohorts.0.month', '1983-07'), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.0.month', '2025-11'), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.0.month', '2026-12'), 'cohorts.cohort');
    const alone = (month: string): unknown => ({ status: 'ok', cohorts: [{ ...(COHORTS['cohorts'] as Json[])[0], month }] });
    assert.equal(read(alone('2025-12')).cohorts[0]!.month, '2025-12');
    assert.equal(read(alone('2026-11')).cohorts[0]!.month, '2026-11');
    // One row per month, strictly increasing: a month that repeats or goes back is refused.
    refuses(read, mutated(COHORTS, 'cohorts.1.month', '2026-01'), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.2.month', '2026-01'), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.1.month', '2025-12'), 'cohorts.cohort');
    refuses(read, mutated(COHORTS, 'cohorts.0.returns', 'x'), 'cohorts.returns');
    refuses(read, mutated(COHORTS, 'cohorts.0.returns', [1, 3, 6, 12, 12].map((months) => ({ months, rate: null, complete: true }))), 'cohorts.returns');
    refuses(read, mutated(COHORTS, 'cohorts.0.returns.0', 'x'), 'cohorts.returns');
    refuses(read, mutated(COHORTS, 'cohorts.0.returns.0.rate', 0.255), 'cohorts.returns');
    refuses(read, mutated(COHORTS, 'cohorts.0.returns.0.months', 2), 'cohorts.returns');
    refuses(read, mutated(COHORTS, 'cohorts.0.returns.0.complete', 1), 'cohorts.returns');
    // A rate over a cohort of fewer than twenty customers says who came back.
    refuses(read, mutated(COHORTS, 'cohorts.2.returns.0.rate', 0.5), 'cohorts.rate');
    refuses(read, mutated(mutated(COHORTS, 'cohorts.1.returns', [{ months: 1, rate: 0.5, complete: true }]), 'cohorts.1.suppressed', true), 'cohorts.rate');
    refuses(read, { status: 'insufficient', cohorts: COHORTS['cohorts'] }, 'cohorts.status');
  });
});

/** The eleven segments of an RFM answer, with `counts` customers each. */
const segmentsOf = (cells: Json[]): Json[] => CATALOG_RFM_SEGMENTS.map((segment, at) => ({ segment, ...cells[at]! }));
const RFM: Json = {
  status: 'ok',
  method: 'quintiles',
  customers: 220,
  discriminating: { recency: true, frequency: false, monetary: true },
  segments: segmentsOf(CATALOG_RFM_SEGMENTS.map(() => cell(20))),
};

describe('the RFM segments of a trends answer', () => {
  const read = (raw: unknown) => RESULT_READERS.rfm(raw, EXPECTED);

  it('reads the eleven segments, hidden ones included, and an insufficient answer', () => {
    assert.deepEqual(read(RFM), RFM);
    const some = { ...RFM, customers: 120, segments: segmentsOf([cell(30), cell(30), cell(30), cell(10), ...CATALOG_RFM_SEGMENTS.slice(4).map((_, at) => (at < 2 ? HIDDEN : cell(0, 0)))]) };
    assert.equal(read(some).segments[4]!.suppressed, true);
    const none = { ...RFM, status: 'insufficient', method: 'terciles', customers: null, segments: segmentsOf(CATALOG_RFM_SEGMENTS.map(() => HIDDEN)) };
    assert.equal(read(none).method, 'terciles');
  });

  it('refuses an RFM answer that breaks an invariant', () => {
    refuses(read, [], 'rfm');
    refuses(read, mutated(RFM, 'status', 'x'), 'rfm.status');
    refuses(read, mutated(RFM, 'customers', 4), 'rfm.customers');
    refuses(read, mutated(RFM, 'discriminating', null), 'rfm.discriminating');
    refuses(read, mutated(RFM, 'discriminating.recency', 'yes'), 'rfm.discriminating');
    refuses(read, mutated(RFM, 'segments', 'x'), 'rfm.segments');
    refuses(read, mutated(RFM, 'segments', (RFM['segments'] as unknown[]).slice(1)), 'rfm.segments');
    refuses(read, mutated(RFM, 'segments.0', 1), 'rfm.segments');
    refuses(read, mutated(RFM, 'segments.0.segment', 'lost'), 'rfm.segments');
    refuses(read, mutated(RFM, 'segments.0.customers', 4), 'rfm.segments');
    refuses(read, mutated(RFM, 'method', 'deciles'), 'rfm.method');
    refuses(read, mutated(RFM, 'segments.0', { segment: 'champions', ...HIDDEN }), 'rfm.segments');
    refuses(read, { ...RFM, status: 'insufficient', customers: 220 }, 'rfm.status');
    refuses(read, { ...RFM, status: 'insufficient', customers: null }, 'rfm.status');
    // a slice that shows no amount (one customer holds most of it) and shares of the amounts of the others: the missing amount would come back from the total
    refuses(read, mutated(RFM, 'segments.3', { segment: CATALOG_RFM_SEGMENTS[3], ...cell(20, null) }), 'rfm.segments');
    // all or nothing: a slice that is shown with no amount while another one shows its amount (with or without the share) is refused; with no amount anywhere it is fine
    refuses(read, { ...RFM, segments: segmentsOf(CATALOG_RFM_SEGMENTS.map((_, at) => (at === 3 ? cell(20, null) : cell(20, 200, { revenueShare: null })))) }, 'rfm.segments');
    assert.equal(read({ ...RFM, segments: segmentsOf(CATALOG_RFM_SEGMENTS.map(() => cell(20, null))) }).segments[3]!.revenue, null);
  });
});

const BIRTHDAYS: Json = {
  status: 'ok',
  withBirthDate: 240,
  months: Array.from({ length: 12 }, (_, at) => ({ month: at + 1, customers: 20, customerShare: 0.083, suppressed: false })),
};
const NO_MONTHS = Array.from({ length: 12 }, (_, at) => ({ month: at + 1, customers: null, customerShare: null, suppressed: true }));
/** What the service says when the caller has no contact data: the months, and no figure, and nothing hidden for a reason. */
const UNAVAILABLE_MONTHS = NO_MONTHS.map((month) => ({ ...month, suppressed: false }));

describe('the birthdays of a trends answer', () => {
  const read = (raw: unknown) => RESULT_READERS.birthdays(raw, EXPECTED);

  it('reads published months, hidden ones, an insufficient answer and an unavailable one', () => {
    assert.deepEqual(read(BIRTHDAYS), BIRTHDAYS);
    assert.deepEqual(read({ status: 'insufficient', withBirthDate: null, months: NO_MONTHS }).months, NO_MONTHS);
    const unavailable = { status: 'unavailable', withBirthDate: null, months: UNAVAILABLE_MONTHS };
    assert.equal(read(unavailable).status, 'unavailable');
    // The amount of a month is never read, whatever is sent.
    assert.equal('revenue' in read(mutated(BIRTHDAYS, 'months.0.revenue', 500)).months[0]!, false);
  });

  it('refuses a birthdays answer that breaks an invariant', () => {
    refuses(read, null, 'birthdays');
    refuses(read, mutated(BIRTHDAYS, 'status', 'x'), 'birthdays.status');
    refuses(read, mutated(BIRTHDAYS, 'withBirthDate', 3), 'birthdays.withBirthDate');
    refuses(read, mutated(BIRTHDAYS, 'months', 'x'), 'birthdays.months');
    refuses(read, mutated(BIRTHDAYS, 'months', (BIRTHDAYS['months'] as unknown[]).slice(1)), 'birthdays.months');
    refuses(read, mutated(BIRTHDAYS, 'months.0', 1), 'birthdays.months');
    refuses(read, mutated(BIRTHDAYS, 'months.0.customers', 4), 'birthdays.months');
    refuses(read, mutated(BIRTHDAYS, 'months.0.month', 2), 'birthdays.months');
    refuses(read, mutated(BIRTHDAYS, 'months.0', { month: 1, ...HIDDEN }), 'birthdays.months');
    refuses(read, { status: 'unavailable', withBirthDate: 40, months: UNAVAILABLE_MONTHS }, 'birthdays.status');
    refuses(read, { status: 'unavailable', withBirthDate: null, months: BIRTHDAYS['months'] }, 'birthdays.months');
    refuses(read, { status: 'unavailable', withBirthDate: null, months: NO_MONTHS }, 'birthdays.months');
    refuses(read, { status: 'unavailable', withBirthDate: null, months: mutated(UNAVAILABLE_MONTHS, '0.customerShare', 0.1) }, 'birthdays.months');
    refuses(read, { status: 'insufficient', withBirthDate: 40, months: NO_MONTHS }, 'birthdays.status');
    refuses(read, { status: 'insufficient', withBirthDate: null, months: BIRTHDAYS['months'] }, 'birthdays.status');
  });
});

const sel = (id: string, extra: Partial<SelectedSet> = {}): SelectedSet => ({ id, label: null, labelSource: 'hidden', rule: null, sent: true, ...extra });
const RULE = {
  match: 'all' as const,
  groups: [
    {
      match: 'any' as const,
      conditions: [
        { measure: 'visits', operator: 'between', value: 1, valueTo: 5, window: 'window' },
        { measure: 'rfmSegment', operator: 'in', value: ['loyal', 'lost'] },
        { measure: 'productQuantity', operator: 'gte', value: 2, param: HEX3 },
        { measure: 'hasCard', operator: 'eq' },
      ],
    },
  ],
};
const SETS: Json = {
  status: 'ok',
  population: 200,
  items: [
    { id: HEX, state: 'ok', customers: 40, share: 0.2, suppressed: false },
    { id: HEX2, state: 'ok', customers: null, share: null, suppressed: true },
    { id: HEX3, state: 'stale', customers: null, share: null, suppressed: false },
  ],
};

describe('the tags and the segments of a trends answer', () => {
  const selected = [sel(HEX, { label: 'Nuovo cliente', labelSource: 'library', kind: 'automatic', mode: 'dynamic', rule: RULE as never }), sel(HEX2, { kind: 'manual' }), sel(HEX3, { kind: 'automatic' }), sel('d'.repeat(24), { sent: false })];

  it('puts together what the backend knows of each definition and what the service counted, and copies the rule member by member', () => {
    const result = setsAt(SETS, selected, true);
    assert.equal(result.more, true);
    assert.equal(result.population, 200);
    assert.deepEqual(
      result.items.map((item) => [item.id, item.state, item.customers, item.share, item.suppressed, item.label, item.labelSource]),
      [
        [HEX, 'ok', 40, 0.2, false, 'Nuovo cliente', 'library'],
        [HEX2, 'ok', null, null, true, null, 'hidden'],
        [HEX3, 'stale', null, null, false, null, 'hidden'],
        ['d'.repeat(24), 'unavailable', null, null, false, null, 'hidden'],
      ],
    );
    assert.deepEqual(result.items[0]!.rule, RULE);
    assert.equal(result.items[0]!.kind, 'automatic');
    assert.equal(result.items[0]!.mode, 'dynamic');
    assert.equal(result.items[1]!.rule, null);
    // A segment has no kind and no mode.
    assert.equal('kind' in setsAt(SETS, [sel(HEX), sel(HEX2), sel(HEX3)], false).items[0]!, false);
    // A tag without a mode (a manual one) says none.
    assert.equal(setsAt(SETS, [sel(HEX, { kind: 'manual' }), sel(HEX2), sel(HEX3)], false).items[0]!.mode, null);
    // Nothing of the rule is shared with the stored one.
    assert.notEqual((result.items[0]!.rule as Json)['groups'], RULE.groups);
  });

  it('answers without a call when there is nothing to count, and drops the members it does not know', () => {
    const none = setsAt(null, [sel(HEX, { sent: false })], false);
    assert.deepEqual([none.status, none.population, none.items[0]!.state], ['ok', null, 'unavailable']);
    assert.equal(setsAt(null, [], false).items.length, 0);
    assert.equal('secret' in setsAt({ ...SETS, secret: 1 }, selected, false), false);
    // The count of a set needs the population and the rest of it.
    assert.equal(setsAt({ status: 'insufficient', population: null, items: [{ id: HEX, state: 'ok', customers: null, share: null, suppressed: true }] }, [sel(HEX)], false).status, 'insufficient');
    assert.equal(setsAt({ status: 'ok', population: null, items: [{ id: HEX, state: 'unavailable', customers: null, share: null, suppressed: false }] }, [sel(HEX)], false).items[0]!.state, 'unavailable');
  });

  it('refuses an answer that breaks an invariant', () => {
    const one = [sel(HEX), sel(HEX2), sel(HEX3)];
    const read = (raw: unknown): unknown => setsAt(raw, one, false);
    refuses(read, 5, 'sets');
    refuses(read, mutated(SETS, 'status', 'x'), 'sets.status');
    refuses(read, mutated(SETS, 'population', 'x'), 'sets.population');
    refuses(read, mutated(SETS, 'population', 5), 'sets.population');
    refuses(read, mutated(SETS, 'items', 'x'), 'sets.items');
    refuses(read, mutated(SETS, 'items', [...(SETS['items'] as unknown[]), (SETS['items'] as unknown[])[0]]), 'sets.items');
    refuses(read, mutated(SETS, 'items.0', 1), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.id', 'Mario Rossi'), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.id', 'e'.repeat(24)), 'sets.items');
    refuses(read, mutated(SETS, 'items.1.id', HEX), 'sets.items');
    refuses(read, mutated(SETS, 'items', (SETS['items'] as unknown[]).slice(0, 2)), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.state', 'broken'), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.suppressed', 'no'), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.customers', -3), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.share', 0.12345), 'sets.items');
    // A set that is not counted shows no figure; a hidden one shows none; a published one shows both, from a large enough set and rest.
    refuses(read, mutated(SETS, 'items.2.customers', 40), 'sets.items');
    refuses(read, mutated(SETS, 'items.2.suppressed', true), 'sets.items');
    refuses(read, mutated(SETS, 'items.2.share', 0.1), 'sets.items');
    refuses(read, mutated(SETS, 'items.1.customers', 40), 'sets.items');
    refuses(read, mutated(SETS, 'items.1.share', 0.2), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.customers', null), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.share', null), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.customers', 5), 'sets.items');
    refuses(read, mutated(SETS, 'items.0.customers', 195), 'sets.items');
    refuses(read, mutated(SETS, 'population', null), 'sets.items');
    refuses(read, mutated(SETS, 'status', 'insufficient'), 'sets.items');
  });
});

describe('what the statistics service publishes is always accepted (a seeded property test over the real rules of the service)', () => {
  /** A small deterministic generator, so a failure is reproducible. */
  const generator = (seed: number): (() => number) => {
    let state = seed;
    return () => {
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return state / 4_294_967_296;
    };
  };

  it('accepts the partitions the service protects, for the eleven segments of the RFM and the twelve months of the birthdays', () => {
    const random = generator(20_261_204);
    let hiddenPartitions = 0;
    let wholeHidden = 0;
    for (let round = 0; round < 400; round += 1) {
      const sizes = CATALOG_RFM_SEGMENTS.map((_, at) => {
        // Every twentieth round has a single small slice: the whole partition is hidden.
        if (round % 20 === 0) {
          return at === 3 ? 4 : 0;
        }
        const kind = random();
        return kind < 0.25 ? 0 : kind < 0.55 ? Math.floor(random() * 14) : Math.floor(random() * 400);
      });
      const documents = sizes.map((size) => (random() < 0.15 ? Math.floor(size / 3) : size + Math.floor(random() * 50)));
      const tops = sizes.map((size) => (random() < 0.2 ? size * 90 : size * 5));
      const partition = protectedPartition(sizes, documents, tops, true);
      const answer = { status: partition.total === null ? 'insufficient' : 'ok', method: 'quintiles', customers: partition.total, discriminating: { recency: true, frequency: true, monetary: true }, segments: segmentsOf([...partition.cells] as unknown as Json[]) };
      hiddenPartitions += partition.cells.some((one) => one.suppressed) ? 1 : 0;
      wholeHidden += partition.total === null ? 1 : 0;
      const read = RESULT_READERS.rfm(answer, EXPECTED);
      assert.equal(read.segments.length, 11);
      // The months of the birthdays are twelve slices without an amount.
      const months = protectedPartition(sizes.slice(0, 11).concat([Math.floor(random() * 60)]), documents.slice(0, 11).concat([100]), tops.slice(0, 11).concat([1]), false);
      const born = { status: months.total === null ? 'insufficient' : 'ok', withBirthDate: months.total, months: months.cells.map((one, at) => ({ month: at + 1, customers: one.customers, customerShare: one.customerShare, suppressed: one.suppressed })) };
      assert.equal(RESULT_READERS.birthdays(born, EXPECTED).months.length, 12);
    }
    // The generator really exercises hidden slices and hidden partitions.
    assert.ok(hiddenPartitions > 50 && wholeHidden > 0, `${String(hiddenPartitions)} ${String(wholeHidden)}`);
  });

  it('refuses a partition whose hidden part can be read back, which the service never publishes', () => {
    const sizes = CATALOG_RFM_SEGMENTS.map((_, at) => (at === 0 ? 4 : 30));
    const partition = protectedPartition(sizes, sizes, sizes, true);
    assert.ok(partition.cells.filter((one) => one.suppressed).length >= 2);
    // Showing the second hidden slice again leaves a single hidden one: its size is the total minus the rest.
    const leaky = partition.cells.map((one, at) => (at === 0 ? one : { ...cell(30), ...(one.suppressed ? { customers: 30 } : {}), suppressed: false }));
    refuses((raw) => RESULT_READERS.rfm(raw, EXPECTED), { status: 'ok', method: 'quintiles', customers: partition.total, discriminating: { recency: true, frequency: true, monetary: true }, segments: segmentsOf(leaky as Json[]) }, 'rfm.segments');
  });
});
