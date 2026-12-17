import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BILL_LINES, buildLines, euroToCents, isBillSplit, lineTotalCents, paymentFacts, projectBill, reasonOf, unsyncedBill } from '../../src/modules/table-bills/table-bills.projection.ts';
import { ObjectId } from 'mongodb';
import { sanitizeName } from '../../src/modules/table-qr/table-qr.names.ts';
import type { BillContext } from '../../src/modules/table-bills/table-bills.projection.ts';

/** A stored line as the reader returns it. */
const line = (id: string, taxed: number, qt = 1, extra: Record<string, unknown> = {}) => ({ timestampId: id, code: 'X', name: { it: id }, qt, price: { taxed, discount: 0 }, ...extra });
const context: BillContext = { currency: 'EUR', ref: 'REF', lineIdOf: (id) => id, placeOnline: true, storeAccepts: true };
const bill = (stored: Record<string, unknown>, over: Partial<BillContext> = {}) => projectBill(stored, { ...context, ...over });

describe('the rounding of amounts', () => {
  it('rounds euros to cents symmetric about zero', () => {
    assert.equal(euroToCents(12.34), 1234);
    assert.equal(euroToCents(-12.34), -1234);
    assert.equal(euroToCents(0), 0);
    assert.equal(Object.is(euroToCents(-0), 0), true);
    assert.equal(euroToCents(0.005), 1);
    assert.equal(euroToCents(-0.005), -1);
    assert.equal(euroToCents(19.99), 1999);
  });

  it('rounds the total of a line half up like the till, without float drift', () => {
    assert.equal(lineTotalCents(1.005), 101);
    assert.equal(lineTotalCents(-1.005), -101);
    assert.equal(lineTotalCents(6.725), 673);
    assert.equal(lineTotalCents(0), 0);
    assert.equal(Object.is(lineTotalCents(-0), 0), true);
    assert.equal(lineTotalCents(0.1 + 0.2), 30);
    assert.equal(lineTotalCents(1.004), 100);
    // 3 x 33.33 and 2.5 x 3.5 do not drift
    assert.equal(lineTotalCents(33.33 * 3), 9999);
    assert.equal(lineTotalCents(3.5 * 2.5), 875);
  });
});

describe('the sanitization of the names', () => {
  it('turns controls into spaces, drops invisible format characters, trims and cuts by characters', () => {
    assert.equal(sanitizeName('  Pizza\nMargherita\t\u0007 '), 'Pizza Margherita');
    assert.equal(sanitizeName('a​b‮c'), 'abc');
    assert.equal(sanitizeName('a b c'), 'a b c');
    assert.equal(sanitizeName('\u0000\u001f'), '');
    assert.equal(sanitizeName(42), '');
    assert.equal(sanitizeName(null), '');
    assert.equal(sanitizeName('x'.repeat(300)).length, 120);
    const emoji = '\u{1F355}'.repeat(130);
    assert.equal(Array.from(sanitizeName(emoji)).length, 120);
    assert.equal(sanitizeName(`${'x'.repeat(119)} y`), 'x'.repeat(119));
    // Characters that show nothing: the Hangul fillers and private use ones are removed too.
    assert.equal(sanitizeName('a\u115Fb\u1160c\u3164d\uFFA0e\uE000f\u{F0000}g'), 'abcdefg');
    assert.equal(sanitizeName('\u3164\u115F'), '');
  });
});

describe('the lines of a bill', () => {
  it('reads kinds by code, names by language and the amounts', () => {
    const built = buildLines([
      line('a', 10, 2, { code: 'PZ', name: 'Pizza' }),
      line('b', 2.5, 1, { code: '000-seats', name: { en: 'Cover' } }),
      line('c', 1, 1, { code: '000-service', name: { fr: 'Service' } }),
      line('d', 3, 1, { code: '000-tip', name: { it: '', en: 'Tip' } }),
      line('e', -2, 1, { code: '000-discount', name: { it: 'Sconto' } }),
      line('f', 1, 1, { name: 12 }),
      line('g', 1, 1, { name: null }),
    ])!;
    assert.deepEqual(built.lines.map((l) => [l.lineId, l.kind, l.name, l.totalCents]), [
      ['a', 'product', 'Pizza', 2000],
      ['b', 'seats', 'Cover', 250],
      ['c', 'service', 'Service', 100],
      ['d', 'tip', 'Tip', 300],
      ['e', 'discountLine', 'Sconto', -200],
      ['f', 'product', '', 100],
      ['g', 'product', '', 100],
    ]);
    assert.equal(built.linesTotalCents, 2000 + 250 + 100 + 300 - 200 + 100 + 100);
    assert.deepEqual(built.lines.map((l) => l.selectable), [true, true, false, false, false, true, true]);
    assert.deepEqual(Object.keys(built.lines[0]!), ['lineId', 'kind', 'name', 'quantity', 'unitPriceCents', 'discountPercent', 'totalCents', 'paidQuantity', 'heldQuantity', 'selectable', 'children']);
  });

  it('puts variants and menu items under their parent, which totals them, and never reads selectedVariants', () => {
    const built = buildLines([
      line('burger', 8, 2, { selectedVariants: { plus: [{ timestampId: 'ghost', qt: 9, price: { taxed: 99, discount: 0 } }] } }),
      line('cheese', 1, 2, { variantParentId: 'burger' }),
      line('nobacon', -0.5, 2, { variantParentId: 'burger' }),
      line('menu', 15, 1),
      line('first', 0, 1, { menuParentId: 'menu' }),
      line('drink', 2, 1, { menuParentId: 'menu' }),
      line('ice', 0.5, 1, { variantParentId: 'drink' }),
    ])!;
    assert.equal(built.lines.length, 2);
    const [burger, menu] = built.lines;
    assert.equal(burger!.totalCents, 1600 + 200 - 100);
    assert.deepEqual(burger!.children.map((c) => [c.lineId, c.totalCents, c.selectable, c.children.length]), [['cheese', 200, false, 0], ['nobacon', -100, false, 0]]);
    assert.equal(menu!.totalCents, 1500 + 0 + 200 + 50);
    assert.deepEqual(menu!.children[1]!.children.map((c) => c.lineId), ['ice']);
    assert.equal(built.linesTotalCents, 1700 + 1750);
    assert.equal(JSON.stringify(built).includes('ghost'), false);
    assert.equal(burger!.quantity, 2);
    assert.equal(burger!.unitPriceCents, 800);
  });

  it('applies the discount of the line and keeps decimal quantities', () => {
    const [gift, partial, scale] = buildLines([line('gift', 10, 3, { price: { taxed: 10, discount: 100 } }), line('half', 9.99, 2, { price: { taxed: 9.99, discount: 12.5 } }), line('kg', 12.9, 0.35)])!.lines;
    assert.equal(gift!.totalCents, 0);
    assert.equal(gift!.selectable, false);
    assert.equal(gift!.discountPercent, 100);
    assert.equal(partial!.totalCents, lineTotalCents(9.99 * 0.875 * 2));
    assert.equal(partial!.discountPercent, 12.5);
    assert.equal(scale!.quantity, 0.35);
    assert.equal(scale!.totalCents, 452);
  });

  it('is an empty list for a bill without lines and null for lines that cannot be trusted', () => {
    assert.deepEqual(buildLines([]), { lines: [], linesTotalCents: 0, ids: new Set() });
    const bad: unknown[] = [
      undefined,
      'x',
      [null],
      [line('', 1)],
      [line('x'.repeat(65), 1)],
      [line('has space', 1)],
      [line('a.b', 1)],
      [line('a\u00e8', 1)],
      [line('big', 1e9, 1.5)],
      [line('huge', 1e9, 2)],
      [{ ...line('a', 1), timestampId: 5 }],
      [{ ...line('a', 1), price: null }],
      [{ ...line('a', 1), price: { taxed: 'x', discount: 0 } }],
      [line('a', Number.NaN)],
      [line('a', Number.POSITIVE_INFINITY)],
      [line('a', 2e9)],
      [line('a', 1, -1)],
      [line('a', 1, 2e6)],
      [line('a', 1, Number.NaN)],
      [{ ...line('a', 1), price: { taxed: 1, discount: -1 } }],
      [{ ...line('a', 1), price: { taxed: 1, discount: 101 } }],
      [{ ...line('a', 1), price: { taxed: 1 } }],
      [line('a', 1), line('a', 2)],
      [line('a', 1, 1, { variantParentId: 'missing' })],
      [line('a', 1, 1, { variantParentId: 'a' })],
      [line('a', 1, 1, { variantParentId: 'b' }), line('b', 1, 1, { menuParentId: 'a' })],
      [line('r', 1), line('a', 1, 1, { variantParentId: 'b' }), line('b', 1, 1, { variantParentId: 'a' })],
      Array.from({ length: MAX_BILL_LINES + 1 }, (_, i) => line(`l${i}`, 1)),
    ];
    for (const value of bad) {
      assert.equal(buildLines(value), null, JSON.stringify(value)?.slice(0, 80));
    }
    assert.notEqual(buildLines(Array.from({ length: MAX_BILL_LINES }, (_, i) => line(`l${i}`, 1))), null);
  });

  it('refuses a nesting that is too deep and takes the variant link before the menu one', () => {
    const chain = (depth: number) => Array.from({ length: depth }, (_, i) => line(`n${i}`, 1, 1, i === 0 ? {} : { menuParentId: `n${i - 1}` }));
    assert.notEqual(buildLines(chain(6)), null);
    assert.equal(buildLines(chain(7)), null);
    const both = buildLines([line('a', 1), line('b', 1), line('c', 1, 1, { variantParentId: 'a', menuParentId: 'b' }), line('d', 1, 1, { variantParentId: '', menuParentId: 'b' })])!;
    assert.deepEqual(both.lines.map((l) => [l.lineId, l.children.map((c) => c.lineId)]), [['a', ['c']], ['b', ['d']]]);
  });
});

describe('the ids of the lines that leave the server', () => {
  it('are the ones the function gives, for the lines and the children, while the links use the stored ids', () => {
    const built = buildLines([line('a', 1), line('b', 1, 1, { variantParentId: 'a' })], (id) => `L-${id}`)!;
    assert.deepEqual([built.lines[0]!.lineId, built.lines[0]!.children[0]!.lineId], ['L-a', 'L-b']);
    const projected = bill({ finalTotalCheckout: 2, products: [line('a', 1), line('b', 1, 1, { variantParentId: 'a' })] }, { lineIdOf: (id) => `X${id}` });
    assert.deepEqual([projected.lines[0]!.lineId, projected.lines[0]!.children[0]!.lineId, JSON.stringify(projected).includes('"lineId":"a"')], ['Xa', 'Xb', false]);
  });
});

describe('the payments of the till', () => {
  it('sums the completed ones with a valid amount and tells that there are any', () => {
    assert.deepEqual(paymentFacts(undefined), { paidCents: 0, any: false });
    assert.deepEqual(paymentFacts([]), { paidCents: 0, any: false });
    assert.deepEqual(paymentFacts([5, null, 'x']), { paidCents: 0, any: false });
    assert.deepEqual(paymentFacts([{ amount: 10.1 }, { amount: 5, metadata: { status: 'completed' } }, { amount: 2.25, metadata: {} }, { amount: 0 }]), { paidCents: 1010 + 500 + 225, any: true });
  });

  it('keeps the sum within a billion', () => {
    assert.equal(paymentFacts(Array.from({ length: 5 }, () => ({ amount: 9e8 }))).paidCents, 1e11);
  });

  it('does not count the pending, the invalid and the out of range', () => {
    const facts = paymentFacts([
      { amount: 7, metadata: { status: 'pending' } },
      { amount: 7, metadata: { status: 'failed' } },
      { amount: -3 },
      { amount: Number.NaN },
      { amount: '12' },
      { amount: 2e9 },
      { amount: Number.POSITIVE_INFINITY },
      { metadata: { status: 'completed' } },
      { amount: 1, metadata: 'x' },
    ]);
    assert.deepEqual(facts, { paidCents: 100, any: true });
  });
});

describe('the split bill', () => {
  it('is split by subtables, separation, groups of separation or partition, and not otherwise', () => {
    assert.equal(isBillSplit({}), false);
    assert.equal(isBillSplit({ table: 5, groupsSeparation: null, partition: false, separation: false, subtablesCount: 0 }), false);
    assert.equal(isBillSplit({ table: { partition: 'x' }, subtablesCount: 'x' }), false);
    assert.equal(isBillSplit({ subtablesCount: 1 }), true);
    assert.equal(isBillSplit({ separation: true }), true);
    assert.equal(isBillSplit({ partition: true }), true);
    assert.equal(isBillSplit({ groupsSeparation: [{}] }), true);
    assert.equal(isBillSplit({ groupsSeparation: [] }), false);
    assert.equal(isBillSplit({ groupsSeparation: { a: 1 } }), true);
    assert.equal(isBillSplit({ groupsSeparation: {} }), false);
    assert.equal(isBillSplit({ groupsSeparation: true }), true);
    assert.equal(isBillSplit({ groupsSeparation: 0 }), false);
    assert.equal(isBillSplit({ table: { partition: { quantity: 2 } } }), true);
    assert.equal(isBillSplit({ table: { partition: { quantity: 1 } } }), false);
    assert.equal(isBillSplit({ table: { partition: { quantity: Number.NaN } } }), false);
  });
});

describe('the reason of a bill', () => {
  const facts = { synced: true, split: false, remainingCents: 100, placeOnline: true, storeAccepts: true };
  it('is the first that holds, in order', () => {
    assert.equal(reasonOf({ ...facts, synced: false, split: true, remainingCents: 0, placeOnline: false, storeAccepts: false }), 'notSynced');
    assert.equal(reasonOf({ ...facts, split: true, remainingCents: 0, placeOnline: false, storeAccepts: false }), 'billSplit');
    assert.equal(reasonOf({ ...facts, remainingCents: 0, placeOnline: false, storeAccepts: false }), 'paid');
    assert.equal(reasonOf({ ...facts, placeOnline: false, storeAccepts: false }), 'placeOffline');
    assert.equal(reasonOf({ ...facts, storeAccepts: false }), 'notAccepting');
    assert.equal(reasonOf(facts), null);
  });
});

describe('the projection of a bill', () => {
  const stored = (extra: Record<string, unknown> = {}) => ({ finalTotalCheckout: 30, products: [line('a', 10, 2), line('b', 10, 1)], payments: [], floodCloud: { savedAt: 1_764_844_800_000 }, ...extra });

  it('gives lines, totals in cents, nothing paid and the moment of the save', () => {
    const projected = bill(stored());
    assert.deepEqual(Object.keys(projected), ['ref', 'currency', 'lines', 'totalCents', 'linesTotalCents', 'adjustmentCents', 'paidCents', 'heldCents', 'remainingCents', 'linesAvailable', 'acceptingPayments', 'reason', 'savedAt']);
    assert.deepEqual({ ...projected, lines: projected.lines.length }, { ref: 'REF', currency: 'EUR', lines: 2, totalCents: 3000, linesTotalCents: 3000, adjustmentCents: 0, paidCents: 0, heldCents: 0, remainingCents: 3000, linesAvailable: true, acceptingPayments: true, reason: null, savedAt: new Date(1_764_844_800_000).toISOString() });
    assert.deepEqual(projected.lines.map((l) => l.selectable), [true, true]);
  });

  it('is notAccepting without the capability, offline when the place is, and keeps the lines in both', () => {
    assert.equal(bill(stored(), { storeAccepts: false }).reason, 'notAccepting');
    const offline = bill(stored(), { placeOnline: false });
    assert.deepEqual([offline.reason, offline.acceptingPayments, offline.linesAvailable], ['placeOffline', false, true]);
  });

  it('a discount or surcharge on the bill is the adjustment and closes the lines', () => {
    const discounted = bill(stored({ finalTotalCheckout: 27 }));
    assert.deepEqual([discounted.totalCents, discounted.linesTotalCents, discounted.adjustmentCents, discounted.linesAvailable, discounted.acceptingPayments], [2700, 3000, -300, false, true]);
    assert.deepEqual(discounted.lines.map((l) => l.selectable), [false, false]);
    assert.equal(bill(stored({ finalTotalCheckout: 33 })).adjustmentCents, 300);
  });

  it('a return is part of the adjustment', () => {
    const returned = bill(stored({ finalTotalCheckout: 20, returnedGoods: [{ timestampId: 'r' }] }));
    assert.deepEqual([returned.totalCents, returned.adjustmentCents, returned.linesAvailable], [2000, -1000, false]);
  });

  it('what was paid at the till reduces what is left, closes the lines and never goes below zero', () => {
    const partial = bill(stored({ payments: [{ amount: 12.5 }, { amount: 100, metadata: { status: 'pending' } }] }));
    assert.deepEqual([partial.paidCents, partial.remainingCents, partial.linesAvailable, partial.acceptingPayments], [1250, 1750, false, true]);
    const over = bill(stored({ payments: [{ amount: 40 }] }));
    assert.deepEqual([over.paidCents, over.remainingCents, over.reason, over.acceptingPayments], [4000, 0, 'paid', false]);
    const pending = bill(stored({ payments: [{ amount: 5, metadata: { status: 'pending' } }] }));
    assert.deepEqual([pending.paidCents, pending.remainingCents, pending.linesAvailable], [0, 3000, false]);
  });

  it('a split bill takes no payment', () => {
    const split = bill(stored({ subtablesCount: 2 }));
    assert.deepEqual([split.reason, split.acceptingPayments, split.linesAvailable], ['billSplit', false, false]);
  });

  it('a bill with no lines that can be trusted gives the amount only', () => {
    for (const products of [undefined, [line('a', Number.NaN)], [line('a', 1), line('a', 1)], Array.from({ length: MAX_BILL_LINES + 1 }, (_, i) => line(`l${i}`, 1))]) {
      const projected = bill(stored({ products }));
      assert.deepEqual([projected.lines, projected.linesTotalCents, projected.adjustmentCents, projected.totalCents, projected.linesAvailable, projected.acceptingPayments], [[], 0, 3000, 3000, false, true]);
    }
  });

  it('a bill without a usable total is notSynced with a total of zero', () => {
    for (const finalTotalCheckout of [undefined, null, 'x', Number.NaN, Number.POSITIVE_INFINITY, 2e9]) {
      const projected = bill(stored({ finalTotalCheckout }));
      assert.deepEqual([projected.reason, projected.totalCents, projected.linesAvailable, projected.acceptingPayments, projected.ref], ['notSynced', 0, false, false, 'REF']);
    }
  });

  it('an empty paid bill and a negative total have nothing left to pay', () => {
    const empty = bill(stored({ finalTotalCheckout: 0, products: [] }));
    assert.deepEqual([empty.reason, empty.remainingCents, empty.linesAvailable, empty.lines], ['paid', 0, false, []]);
    assert.equal(bill(stored({ finalTotalCheckout: -5 })).remainingCents, 0);
  });

  it('the savedAt that is not an instant is null', () => {
    for (const savedAt of [undefined, 0, -1, 'x', Number.NaN, 9e15]) {
      assert.equal(bill(stored({ floodCloud: { savedAt } })).savedAt, null);
    }
    assert.equal(bill(stored({ floodCloud: null })).savedAt, null);
    assert.equal(bill(stored({ floodCloud: undefined })).savedAt, null);
  });

  it('keeps the exact fields and never lets another through', () => {
    const noisy = stored({
      customer: { name: 'SECRET' },
      userId: 'SECRET-OPERATOR',
      notes: 'SECRET-NOTE',
      metadata: { token: 'SECRET' },
      table: { note: 'SECRET-TABLE-NOTE' },
      products: [line('a', 10, 1, { sentBy: 'SECRET-OPERATOR', noteInternal: 'SECRET-LINE-NOTE', menuParentId: undefined })],
      finalTotalCheckout: 10,
      payments: [{ amount: 1, cardPan: 'SECRET-PAN', metadata: { mac: 'SECRET-MAC', status: 'completed' } }],
    });
    const text = JSON.stringify(bill(noisy));
    assert.equal(text.includes('SECRET'), false);
    assert.deepEqual(Object.keys(bill(noisy).lines[0]!), ['lineId', 'kind', 'name', 'quantity', 'unitPriceCents', 'discountPercent', 'totalCents', 'paidQuantity', 'heldQuantity', 'selectable', 'children']);
  });

  it('the bill that is not synced shows nothing but that it is open', () => {
    assert.deepEqual(unsyncedBill('USD'), { ref: null, currency: 'USD', lines: [], totalCents: 0, linesTotalCents: 0, adjustmentCents: 0, paidCents: 0, heldCents: 0, remainingCents: 0, linesAvailable: false, acceptingPayments: false, reason: 'notSynced', savedAt: null });
  });
});

describe('the projection of a bill with the payments of the cloud', () => {
  const cloudId = new ObjectId();
  const stored = (extra: Record<string, unknown> = {}) => ({ finalTotalCheckout: 30, products: [line('a', 10, 2), line('b', 10, 1)], payments: [], floodCloud: { savedAt: 1_764_844_800_000 }, ...extra });
  const facts = (over: Record<string, unknown> = {}) => ({ cloudPaymentIds: new Set<string>(), paidCents: 0, heldCents: 0, quantities: new Map(), ...over }) as never;

  it('adds what the cloud paid and holds, shows the quantities on the lines and keeps what is held out of the remaining', () => {
    const projected = bill(stored(), { ledger: facts({ paidCents: 1000, heldCents: 500, quantities: new Map([['a', { paid: 1, held: 1 }]]) }) });
    assert.deepEqual([projected.paidCents, projected.heldCents, projected.remainingCents, projected.reason, projected.linesAvailable], [1000, 500, 1500, null, true]);
    assert.deepEqual(projected.lines.map((l) => [l.paidQuantity, l.heldQuantity, l.selectable]), [[1, 1, false], [0, 0, true]]);
  });

  it('is paid only when nothing is left to pay even without the holds, and has no lines to pay when the cloud has taken everything', () => {
    const held = bill(stored(), { ledger: facts({ heldCents: 3000 }) });
    assert.deepEqual([held.reason, held.remainingCents, held.heldCents], [null, 0, 3000]);
    const paid = bill(stored(), { ledger: facts({ paidCents: 3000 }) });
    assert.deepEqual([paid.reason, paid.remainingCents, paid.linesAvailable], ['paid', 0, false]);
  });

  it('does not count twice a payment of the till that names a payment of the cloud, as text or as an ObjectId, and counts the ones that name nothing known', () => {
    const payments = [{ amount: 10, cloudPaymentId: cloudId }, { amount: 5, cloudPaymentId: cloudId.toHexString() }, { amount: 2, cloudPaymentId: new ObjectId() }, { amount: 1, cloudPaymentId: 7 }, { amount: 1 }];
    const projected = bill(stored({ payments }), { ledger: facts({ cloudPaymentIds: new Set([cloudId.toHexString()]), paidCents: 1500 }) });
    assert.equal(projected.paidCents, 1500 + 400);
    assert.equal(paymentFacts([{ amount: 10, cloudPaymentId: cloudId }], new Set([cloudId.toHexString()])).any, false);
    assert.equal(paymentFacts([{ amount: 10, cloudPaymentId: cloudId }]).paidCents, 1000);
  });

  it('gives only the amount when the cloud names a line the bill no longer has, or the bill has no trusted lines', () => {
    const drift = bill(stored(), { ledger: facts({ quantities: new Map([['gone', { paid: 1, held: 0 }]]) }) });
    assert.deepEqual([drift.linesAvailable, drift.lines.map((l) => l.selectable)], [false, [false, false]]);
    const none = bill(stored({ products: 'x' }), { ledger: facts({ quantities: new Map([['a', { paid: 1, held: 0 }]]) }) });
    assert.deepEqual([none.linesAvailable, none.lines], [false, []]);
  });

  it('shows no quantity for a child of a line', () => {
    const projected = bill(stored({ products: [line('a', 10, 1), line('c', 1, 1, { variantParentId: 'a' })] }), { ledger: facts({ quantities: new Map([['c', { paid: 1, held: 0 }]]) }) });
    assert.deepEqual(projected.lines[0]!.children.map((child) => child.paidQuantity), [0]);
  });
});
