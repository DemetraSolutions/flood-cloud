import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { sheetsOf } from '../helpers/export-file.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { createUmControl, UM_EXPIRED } from '../helpers/um.ts';
import type { UmControl } from '../helpers/um.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The pages of the receipts and of the charges (step DOC9a): the filters and the badges of the sales table, the CSV with the lines and the reset of the "invoiced" state, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let um: UmControl;
const call = async (...args: Parameters<StoreWorld['as']['call']>) => {
  await um.apply(args[0]);
  return world.as.call(...args);
};
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/sales`;
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const sid = (n: number): ObjectId => ObjectId.createFromHexString(`0a${n.toString(16).padStart(22, '0')}`);
const nums = (...numbers: number[]) => numbers.map((n) => hex(sid(n)));
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const PERIOD = 'from=2026-05-01T00:00:00Z&to=2026-05-31T00:00:00Z';
const list = async (query: string, actor = g().sa) => ids(await call(actor, 'GET', `${base()}?${PERIOD}&limit=100&${query}`));
const day = (text: string) => new Date(`2026-05-${text}Z`);
const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2] = [fixtureId('place', 1), fixtureId('place', 2)];
const contactA = new ObjectId();
const category = new ObjectId();
const productA = new ObjectId();
const TAG = (version: string) => ({ 'if-match': `"${version}"` });
const STALE = `"${'a'.repeat(43)}"`;

/** A sale as the legacy point of sale writes it. */
function sale(n: number, overrides: Document = {}): Document {
  return {
    _id: sid(n),
    userId: g().sa,
    timestampId: n,
    companyId: c1,
    placeId: p1,
    customer: { _id: contactA, name: 'Mario', surname: 'Rossi' },
    products: [],
    refund: [],
    receiptType: 'receipt',
    sType: false,
    fiscalState: '',
    cashAmount: 0,
    electronicAmount: 0,
    ticketsAmount: 0,
    chequeAmount: 0,
    paymentDiscountAmount: 0,
    unpaid: 0,
    date: day('01T10:00:00.000'),
    finalTotalCheckout: 1,
    finalTotalTaxable: 1,
    finalTotalTaxableWithoutDiscount: 1,
    finalTotalTax: 0,
    discountValue: 0,
    device: { settings: { name: 'Cassa 1' } },
    table: { originalTable: { name: 'T9' } },
    fiscalReceiptInfo: { date: day('01T10:01:00.000'), number: n, amount: 1, reportNumber: 100 + n },
    ...overrides,
  };
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: '40' } });
  um = createUmControl(ctx, (actor) => world.as.tokenOf(actor));
  const sales: Document[] = [
    sale(12, {
      date: day('11T10:00:00.000'),
      fiscalState: 'refunded',
      finalTotalCheckout: 10,
      cashAmount: 10,
      customer: { _id: contactA, companyName: 'Acme; Srl', name: 'Mario', surname: 'Rossi' },
      products: [{ _id: productA, name: { it: '=SUM(1)' }, qt: 2, price: { taxed: 5, discount: 10 }, categories: [category] }],
      refund: [
        { canceled: false, fiscalReceiptInfo: { date: day('11T12:00:00.000'), reportNumber: 5, number: 3 }, returnedGoodsValue: { totalNoTax: 4.1, taxValue: 0.9, priceTaxed: 5 }, returnedGoods: [{ _id: productA, name: { it: 'Pizza' }, qt: 1, price: { taxed: 5, discount: 0 }, categories: [category] }] },
        { canceled: true, fiscalReceiptInfo: { date: day('11T13:00:00.000'), reportNumber: 5, number: 4 }, returnedGoodsValue: { totalNoTax: 8, taxValue: 2, priceTaxed: 10 }, returnedGoods: [] },
      ],
    }),
    sale(1, { date: day('10T10:00:00.000'), cashAmount: 5, electronicAmount: 5, finalTotalCheckout: 10, table: { originalTable: { name: 'T1' } } }),
    sale(2, { date: day('09T10:00:00.000'), userId: g().pa, electronicAmount: 25.5, finalTotalCheckout: 25.5, table: { originalTable: { name: 'T2' } } }),
    sale(3, { date: day('08T10:00:00.000'), unpaid: 5, ticketsAmount: 25, finalTotalCheckout: 30 }),
    sale(4, { date: day('07T10:00:00.000'), unpaid: 5, status: 'invoiced', finalTotalCheckout: 12 }),
    sale(5, { date: day('06T10:00:00.000'), unpaid: 5, fiscalState: 'canceled', finalTotalCheckout: 12 }),
    sale(6, { date: day('05T11:00:00.000'), unpaid: 5, sType: true, status: 'invoiced', finalTotalCheckout: 12 }),
    sale(7, { date: day('05T10:00:00.000'), receiptType: 'charge', hotel: { roomId: 'r12', roomName: 'Room 12' }, unpaid: 40, finalTotalCheckout: 40, fiscalReceiptInfo: null, products: [{ _id: productA, name: { it: 'Cena' }, qt: 1.5, price: { taxed: 26, discount: 0 }, categories: [category] }] }),
    sale(8, { date: day('04T10:00:00.000'), receiptType: 'charge', hotel: { roomId: 'r7', roomName: 'Room 7' }, finalTotalCheckout: 15 }),
    sale(9, { date: day('03T10:00:00.000'), receiptType: 'charge', hotel: { roomId: 'r12', roomName: 'Room 12' }, unpaid: 40, status: 'invoiced', finalTotalCheckout: 20 }),
    sale(10, { date: day('02T10:00:00.000'), receiptType: 'invoice', unpaid: 5, status: 'invoiced' }),
    sale(11, { date: day('01T10:00:00.000'), companyId: c2, placeId: p2, unpaid: 5, status: 'invoiced', finalTotalCheckout: 7 }),
    sale(13, { date: day('01T11:00:00.000'), receiptType: 'partitioned', unpaid: 5, status: 'invoiced' }),
  ];
  await db().collection('sales').insertMany(sales);
  await db(1).collection('sales').insertOne(sale(20, { date: day('10T10:00:00.000'), companyId: fixtureId('company', 3), placeId: fixtureId('place', 3), unpaid: 5, status: 'invoiced' }));
  await db().collection('products_categories').insertOne({ _id: category, name: { it: 'Bevande' } });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});

const issues = (reply: Awaited<ReturnType<typeof call>>) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;

describe('the filters of the receipts and of the charges', () => {
  it('filters by operator, payment, closure number, number, amount range and table, and combines them with the kind of sale', async () => {
    const receipts = (query: string) => list(`receiptType=receipt&${query}`);
    assert.deepEqual(await receipts(`userId=${hex(g().pa)}`), nums(2));
    assert.deepEqual(await receipts(`userId=${hex(g().sa)}&payment=cash`), nums(12, 1));
    assert.deepEqual(await receipts('payment=electronic'), nums(1, 2));
    assert.deepEqual(await receipts('payment=tickets'), nums(3));
    assert.deepEqual(await receipts('payment=cheque'), []);
    assert.deepEqual(await receipts('payment=prepaid'), []);
    assert.deepEqual(await receipts('reportNumber=101'), nums(1));
    assert.deepEqual(await receipts('receiptNumber=2'), nums(2));
    assert.deepEqual(await receipts('reportNumber=102&receiptNumber=2'), nums(2));
    assert.deepEqual(await receipts('reportNumber=101&receiptNumber=2'), []);
    assert.deepEqual(await receipts('totalMin=20&totalMax=30'), nums(2, 3));
    assert.deepEqual(await receipts('totalMin=25.5&totalMax=25.5'), nums(2));
    assert.deepEqual(await receipts('totalMax=7'), nums(11));
    assert.deepEqual(await receipts('totalMin=30'), nums(3));
    assert.deepEqual(await receipts('table=T2'), nums(2));
    assert.deepEqual(await receipts('table=T1&userId=' + hex(g().pa)), []);
    // A user of another group, or one that does not exist, gives nothing: never an error that tells it.
    assert.deepEqual(await receipts(`userId=${hex(new ObjectId())}`), []);
  });

  it('filters the charges by room, which only charges have', async () => {
    assert.deepEqual(await list('receiptType=charge&room=Room 12'), nums(7, 9));
    assert.deepEqual(await list('receiptType=charge&room=Room 7'), nums(8));
    assert.deepEqual(await list('receiptType=charge&room=room 7'), []);
    assert.deepEqual(await list('receiptType=charge&room=Room 12&unpaid=true'), nums(7, 9));
    for (const query of ['room=Room 12', 'receiptType=receipt&room=Room 12', 'receiptType=invoice&room=Room 12']) {
      assert.deepEqual(issues(await call(g().sa, 'GET', `${base()}?${PERIOD}&${query}`)), [422, 'VALIDATION_ERROR', [{ field: 'room', issue: 'notAllowed' }]], query);
    }
  });

  it('shows the badges the legacy showed and the room, and says which sales a summary invoice can gather', async () => {
    const reply = await call(g().sa, 'GET', `${base()}?${PERIOD}&limit=100&nonFiscal=include`);
    const rows = new Map<string, any>(reply.body.data.map((row: { id: string }) => [row.id, row]));
    const flags = (n: number) => [rows.get(hex(sid(n)))!.invoiceable, rows.get(hex(sid(n)))!.invoiced, rows.get(hex(sid(n)))!.unpaid, rows.get(hex(sid(n)))!.fiscalState, rows.get(hex(sid(n)))!.nonFiscal];
    assert.deepEqual(flags(3), [true, false, 5, null, false]);
    assert.deepEqual(flags(7), [true, false, 40, null, false]);
    assert.deepEqual(flags(4), [false, true, 5, null, false]);
    assert.deepEqual(flags(5), [false, false, 5, 'canceled', false]);
    assert.deepEqual(flags(6), [false, true, 5, null, true]);
    assert.deepEqual(flags(8), [false, false, 0, null, false]);
    assert.deepEqual(flags(10), [false, true, 5, null, false]);
    assert.deepEqual(flags(12), [false, false, 0, 'refunded', false]);
    assert.deepEqual([rows.get(hex(sid(7)))!.room, rows.get(hex(sid(9)))!.room, rows.get(hex(sid(3)))!.room], ['Room 12', 'Room 12', null]);
    assert.deepEqual(rows.get(hex(sid(12)))!.refunds, [{ report: 5, number: 3 }, { report: 5, number: 4 }]);
    // The version of the row is the one of the detail (the `If-Match` of the writes).
    for (const n of [3, 7, 12]) {
      assert.equal(rows.get(hex(sid(n)))!.version, (await call(g().sa, 'GET', `${base()}/${hex(sid(n))}`)).body.data.version, String(n));
    }
  });

  it('lists the sales that can be gathered, without the ones of the other kinds, the canceled, the gathered, the paid and the ones that are not fiscal', async () => {
    assert.deepEqual(await list('invoiceable=true'), nums(3, 7));
    assert.deepEqual(await list('invoiceable=true&nonFiscal=include'), nums(3, 7));
    assert.deepEqual(await list('invoiceable=true&receiptType=charge'), nums(7));
    assert.deepEqual(await list('invoiceable=true&receiptType=invoice'), []);
    assert.deepEqual(await list(`invoiceable=true&companyId=${hex(c2)}`), []);
    assert.deepEqual(await list('invoiceable=true&payment=tickets'), nums(3));
    // The perimeter of a role: a company administrator the sales of his company, a place administrator those of his place.
    assert.deepEqual(await list('invoiceable=true', g().ca), nums(3, 7));
    assert.deepEqual(await list('invoiceable=true', g().pa), nums(3, 7));
    const summary = await call(g().sa, 'GET', `${base()}/summary?${PERIOD}&payment=cash&receiptType=receipt&reportNumber=101`);
    assert.deepEqual(summary.body.data, { total: 10, count: 1, average: 10, refunded: 0 });
  });

  it('refuses bad and unknown values, and the range that runs backward, before reading anything', async () => {
    const refused = async (query: string) => issues(await call(g().sa, 'GET', `${base()}?${PERIOD}&${query}`));
    assert.deepEqual(await refused('totalMin=20&totalMax=10'), [422, 'VALIDATION_ERROR', [{ field: 'totalMax', issue: 'incorrect' }]]);
    for (const query of ['payment=gold', 'userId=x', 'reportNumber=x', 'receiptNumber=-1', 'totalMin=abc', 'totalMax=1.234', 'invoiceable=false', 'room=', 'table=' + 'x'.repeat(101), 'operatorId=' + hex(g().sa), 'payment=cash&payment=cheque']) {
      assert.equal((await refused(query))[0], 422, query);
    }
    assert.equal((await call(g().sa, 'GET', `${base()}/summary?${PERIOD}&totalMin=20&totalMax=10`)).status, 422);
  });
});

describe('GET /v1/groups/{groupId}/sales.csv', () => {
  const csv = async (query: string, actor = g().sa) => {
    await um.apply(actor);
    const response = await world.office.call('GET', `${base()}.csv?${query}`, await world.as.tokenOf(actor));
    // `Response.text()` drops the byte order mark: it is part of what is checked.
    return { status: response.status, headers: response.headers, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
  };
  const cellsOf = (line: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index]!;
      if (quoted) {
        if (char === '"' && line[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else if (char === '"') {
          quoted = false;
        } else {
          cell += char;
        }
      } else if (char === '"') {
        quoted = true;
      } else if (char === ';') {
        cells.push(cell);
        cell = '';
      } else {
        cell += char;
      }
    }
    return [...cells, cell];
  };
  const HEADER = 'ID;DATA;ORA;AZIENDA;PUNTO VENDITA;DISPOSITIVO;UTENTE;TIPO;NUMERO;CAMERA;CLIENTE;CONTANTI;ELETTRONICO;ASSEGNO;TICKETS;PREPAGATO;NON RISCOSSO;IMPONIBILE;TASSE;SCONTO;TOTALE;TAVOLO;;ID PRODOTTO;QUANTITÀ;NOME;PREZZO UNITARIO;PREZZO x QT;SCONTO %;CATEGORIE';

  it('exports a line for each sale, one for each of its products and one for each of its refunds, every line as wide as the header', async () => {
    const reply = await csv(`${PERIOD}&receiptType=receipt&userId=${hex(g().sa)}&totalMin=10&totalMax=10`);
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control')], ['text/csv; charset=utf-8', 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="sales_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.ok(reply.text.startsWith(`﻿${HEADER}\r\n`));
    const lines = reply.text.slice(1).split('\r\n');
    assert.equal(lines.pop(), '');
    assert.ok(lines.every((line) => cellsOf(line).length === 30), 'every line has the 30 columns');
    const company = (await ctx.databases.common().collection('companies').findOne({ _id: c1 }))!['name'] as string;
    const place = (await ctx.databases.common().collection('places').findOne({ _id: p1 }))!['name'] as string;
    const operator = cellsOf(lines[1]!)[6]!;
    assert.notEqual(operator, '');
    const columns = HEADER.split(';');
    const line = (values: Record<string, string>): string[] => columns.map((column) => values[column] ?? '');
    const context = { AZIENDA: company, 'PUNTO VENDITA': place, DISPOSITIVO: 'Cassa 1', UTENTE: operator, TAVOLO: 'T9' };
    assert.deepEqual(lines.slice(1, 6).map(cellsOf), [
      line({ ID: hex(sid(12)), DATA: '11-05-2026', ORA: '12:00:00', ...context, TIPO: 'Scontrino', NUMERO: '0112-0012', CLIENTE: 'Acme; Srl', CONTANTI: '10,00', ELETTRONICO: '0,00', ASSEGNO: '0,00', TICKETS: '0,00', PREPAGATO: '0,00', 'NON RISCOSSO': '0,00', IMPONIBILE: '1,00', TASSE: '0,00', SCONTO: '0,00', TOTALE: '10,00' }),
      line({ 'ID PRODOTTO': hex(productA), 'QUANTITÀ': '2', NOME: "'=SUM(1)", 'PREZZO UNITARIO': '5,00', 'PREZZO x QT': '10,00', 'SCONTO %': '10,00', CATEGORIE: 'Bevande' }),
      line({ ID: hex(sid(12)), DATA: '11-05-2026', ORA: '14:00:00', ...context, TIPO: 'Reso', NUMERO: '0005-0003', IMPONIBILE: '4,10', TASSE: '0,90', TOTALE: '5,00' }),
      line({ 'ID PRODOTTO': hex(productA), 'QUANTITÀ': '1', NOME: 'Pizza', 'PREZZO UNITARIO': '5,00', 'PREZZO x QT': '5,00', 'SCONTO %': '0,00', CATEGORIE: 'Bevande' }),
      line({ ID: hex(sid(1)), DATA: '10-05-2026', ORA: '12:00:00', ...context, TAVOLO: 'T1', TIPO: 'Scontrino', NUMERO: '0101-0001', CLIENTE: 'Mario Rossi', CONTANTI: '5,00', ELETTRONICO: '5,00', ASSEGNO: '0,00', TICKETS: '0,00', PREPAGATO: '0,00', 'NON RISCOSSO': '0,00', IMPONIBILE: '1,00', TASSE: '0,00', SCONTO: '0,00', TOTALE: '10,00' }),
    ]);
    // The canceled refund is not written, and the totals of the sale are the ones of the sale.
    assert.ok(!reply.text.includes('0005-0004'));
  });

  it('writes the charges with their room, the quotes of the UM mode as quotes, and the same filters as the table', async () => {
    const charges = await csv(`${PERIOD}&receiptType=charge&room=Room 12`);
    const rows = charges.text.slice(1).split('\r\n').filter((line) => /^0a/.test(line)).map(cellsOf);
    assert.deepEqual(rows.map((cells) => [cells[0], cells[7], cells[8], cells[9], cells[16], cells[20]]), [
      [hex(sid(7)), 'Addebito', '', 'Room 12', '40,00', '40,00'],
      [hex(sid(9)), 'Addebito', '0109-0009', 'Room 12', '40,00', '20,00'],
    ]);
    const product = charges.text.split('\r\n').find((line) => line.includes('Cena'))!;
    assert.deepEqual(cellsOf(product).slice(23), [hex(productA), '1,5', 'Cena', '26,00', '39,00', '0,00', 'Bevande']);
    const withQuotes = await csv(`${PERIOD}&receiptType=receipt&nonFiscal=include&invoiceable=true`);
    assert.deepEqual([...withQuotes.text.matchAll(/^(0a[0-9a-f]{22});/gm)].map((match) => match[1]), nums(3));
    const quotes = await csv(`${PERIOD}&nonFiscal=include&receiptType=receipt&table=T9&payment=cash&userId=${hex(g().sa)}`);
    // The sale and its refund are two lines of the same sale.
    assert.deepEqual([...quotes.text.matchAll(/^(0a[0-9a-f]{22});/gm)].map((match) => match[1]), nums(12, 12));
    const sixth = await csv(`${PERIOD}&nonFiscal=include&receiptType=receipt&reportNumber=106`);
    assert.equal(cellsOf(sixth.text.split('\r\n')[1]!)[7], 'Preventivo');
    const empty = await csv(`${PERIOD}&receiptType=receipt&payment=cheque`);
    assert.equal(empty.text, `﻿${HEADER}\r\n`);
  });

  it('applies the perimeter of the role and keeps the groups apart', async () => {
    const own = (reply: { text: string }) => [...reply.text.matchAll(/^(0a[0-9a-f]{22});/gm)].map((match) => match[1]);
    assert.deepEqual(own(await csv(`${PERIOD}&receiptType=receipt&unpaid=true&nonFiscal=include`, g().sa)), nums(3, 4, 5, 6, 11));
    assert.deepEqual(own(await csv(`${PERIOD}&receiptType=receipt&unpaid=true`, g().ca)), nums(3, 4, 5));
    assert.deepEqual(own(await csv(`${PERIOD}&receiptType=receipt&unpaid=true&companyId=${hex(c2)}`, g().ca)), []);
    assert.equal((await csv(PERIOD, g(1).sa)).status, 404);
    assert.equal((await csv(PERIOD, world.office.cluster.dealerB)).status, 404);
    assert.equal((await world.office.call('GET', `${base()}.csv?${PERIOD}`, undefined)).status, 401);
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: false, w: true } } }) })).id;
    assert.equal((await csv(PERIOD, blind)).status, 403);
    const key = await world.activate(g().ownPlaceId);
    assert.equal((await world.asStore(key.key, 'GET', `${base()}.csv?${PERIOD}`)).status, 403);
  });

  it('is refused like the table: unknown parameters, no period, a period over a year, the pagination, and the quotes without the UM elevation', async () => {
    for (const query of [`${PERIOD}&limit=5`, `${PERIOD}&cursor=abc`, `${PERIOD}&nope=1`, 'receiptType=receipt', 'from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z', `${PERIOD}&room=Room 12`, `${PERIOD}&totalMin=5&totalMax=1`]) {
      assert.equal((await csv(query)).status, 422, query);
    }
    um.set(g().sa, UM_EXPIRED);
    assert.equal((await csv(`${PERIOD}&nonFiscal=include`)).status, 403);
    assert.equal((await csv(PERIOD)).status, 200);
    um.reset();
  });

  it('has the rate limit of the exports of the documents, per user, and counts every request', async () => {
    const user = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    const query = `${PERIOD}&payment=cheque`;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((await csv(query, user)).status, 200, String(attempt));
    }
    const refused = await csv(query, user);
    assert.deepEqual([refused.status, refused.headers.get('retry-after') === null], [429, false]);
    // The bucket is the one of the documents: their archive of XML files is refused too, and the table is not limited by it.
    assert.equal((await world.office.call('GET', `/groups/${hex(g().groupId)}/documents.zip?ids=${hex(sid(1))}`, await world.as.tokenOf(user))).status, 429);
    assert.equal((await call(user, 'GET', `${base()}?${PERIOD}`)).status, 200);
    assert.equal((await csv(query)).status, 200);
  });
});

describe('GET /v1/groups/{groupId}/sales.xlsx', () => {
  const csv = async (query: string, actor = g().sa) => {
    await um.apply(actor);
    const response = await world.office.call('GET', `${base()}.csv?${query}`, await world.as.tokenOf(actor));
    return { status: response.status, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
  };
  const xlsx = async (query: string, actor = g().sa) => {
    await um.apply(actor);
    const response = await world.office.call('GET', `${base()}.xlsx?${query}`, await world.as.tokenOf(actor));
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, rows: response.status === 200 ? sheetsOf(bytes, ['Vendite'])['Vendite']! : [] };
  };
  /** The cells of a line of a CSV (the quoted ones read back). */
  const cellsOf = (line: string): string[] => [...line.matchAll(/("(?:[^"]|"")*"|[^;]*)(;|$)/g)].slice(0, -1).map((match) => (match[1]!.startsWith('"') ? match[1]!.slice(1, -1).replaceAll('""', '"') : match[1]!));
  /** The columns of the amounts and of the quantity: numbers in the worksheet, a decimal comma in the CSV. */
  const NUMERIC = new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 24, 26, 27, 28]);

  it('is the same table of the CSV, a row for each line, with the amounts and the quantities as numbers', async () => {
    const query = `${PERIOD}&receiptType=receipt&userId=${hex(g().sa)}&totalMin=10&totalMax=10`;
    const reply = await xlsx(query);
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control')], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="sales_\d{4}-\d{2}-\d{2}\.xlsx"$/);
    const lines = (await csv(query)).text.slice(1).split('\r\n');
    assert.equal(lines.pop(), '');
    assert.equal(reply.rows.length, lines.length);
    assert.deepEqual(reply.rows[0]!.map((cell) => cell ?? ''), cellsOf(lines[0]!));
    let numbers = 0;
    for (const [index, row] of reply.rows.slice(1).entries()) {
      const expected = cellsOf(lines[index + 1]!);
      for (const [column, cell] of row.entries()) {
        if (NUMERIC.has(column) && expected[column] !== '') {
          assert.equal(cell, Number(expected[column]!.replace(',', '.')), `${String(index)}:${String(column)}`);
          numbers += 1;
        } else {
          assert.equal(cell ?? '', expected[column], `${String(index)}:${String(column)}`);
        }
      }
    }
    assert.ok(numbers > 10);
    assert.equal(reply.rows[1]![11], 10);
    assert.equal(reply.rows[1]![8], '0112-0012');
  });

  it('writes the charges with their room and the same filters as the table, and the header alone when there is nothing', async () => {
    const charges = await xlsx(`${PERIOD}&receiptType=charge&room=Room 12`);
    assert.deepEqual(charges.rows.filter((row) => /^0a/.test(String(row[0]))).map((row) => [row[0], row[7], row[9], row[16], row[20]]), [
      [hex(sid(7)), 'Addebito', 'Room 12', 40, 40],
      [hex(sid(9)), 'Addebito', 'Room 12', 40, 20],
    ]);
    const product = charges.rows.find((row) => row[25] === 'Cena')!;
    assert.deepEqual(product.slice(23), [hex(productA), 1.5, 'Cena', 26, 39, 0, 'Bevande']);
    const empty = await xlsx(`${PERIOD}&receiptType=receipt&payment=cheque`);
    assert.deepEqual([empty.status, empty.rows.length], [200, 1]);
  });

  it('applies the perimeter of the role, keeps the groups apart and refuses what the CSV refuses', async () => {
    const own = (reply: { rows: readonly (readonly unknown[])[] }) => reply.rows.filter((row) => /^0a/.test(String(row[0]))).map((row) => row[0]);
    assert.deepEqual(own(await xlsx(`${PERIOD}&receiptType=receipt&unpaid=true&nonFiscal=include`, g().sa)), nums(3, 4, 5, 6, 11));
    assert.deepEqual(own(await xlsx(`${PERIOD}&receiptType=receipt&unpaid=true`, g().ca)), nums(3, 4, 5));
    assert.deepEqual(own(await xlsx(`${PERIOD}&receiptType=receipt&unpaid=true&companyId=${hex(c2)}`, g().ca)), []);
    assert.equal((await xlsx(PERIOD, g(1).sa)).status, 404);
    assert.equal((await xlsx(PERIOD, world.office.cluster.dealerB)).status, 404);
    assert.equal((await world.office.call('GET', `${base()}.xlsx?${PERIOD}`, undefined)).status, 401);
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: false, w: true } } }) })).id;
    assert.equal((await xlsx(PERIOD, blind)).status, 403);
    const key = await world.activate(g().ownPlaceId);
    assert.equal((await world.asStore(key.key, 'GET', `${base()}.xlsx?${PERIOD}`)).status, 403);
    for (const query of [`${PERIOD}&limit=5`, `${PERIOD}&cursor=abc`, `${PERIOD}&nope=1`, 'receiptType=receipt', 'from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z', `${PERIOD}&room=Room 12`, `${PERIOD}&totalMin=5&totalMax=1`]) {
      assert.equal((await xlsx(query)).status, 422, query);
    }
    um.set(g().sa, UM_EXPIRED);
    assert.equal((await xlsx(`${PERIOD}&nonFiscal=include`)).status, 403);
    assert.equal((await xlsx(PERIOD)).status, 200);
    um.reset();
  });

  it('shares the rate limit of the exports with the CSV, per user', async () => {
    const user = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    const query = `${PERIOD}&payment=cheque`;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((attempt % 2 === 0 ? await xlsx(query, user) : await csv(query, user)).status, 200, String(attempt));
    }
    const refused = await xlsx(query, user);
    assert.deepEqual([refused.status, refused.headers.get('retry-after') === null], [429, false]);
    assert.equal((await csv(query, user)).status, 429);
    assert.equal((await xlsx(query)).status, 200);
  });
});

describe('POST /v1/groups/{groupId}/sales/{saleId}/invoicing-reset', () => {
  const reset = (actor: ObjectId, n: number | string, headers: Record<string, string>, index = 0) => call(actor, 'POST', `${base(index)}/${typeof n === 'number' ? hex(sid(n)) : n}/invoicing-reset`, undefined, headers);
  const versionOf = async (n: number, actor = g().sa) => (await call(actor, 'GET', `${base()}/${hex(sid(n))}`)).body.data.version as string;
  const stored = async (n: number) => (await db().collection('sales').findOne({ _id: sid(n) }))!;

  it('clears the invoiced state of a receipt and of a charge, changes nothing else, gives the new version and writes the activity log', async () => {
    for (const n of [4, 9]) {
      const before = await stored(n);
      const version = await versionOf(n);
      const mark = world.office.activity.entries.length;
      const reply = await reset(g().sa, n, TAG(version));
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual(reply.body.data, { id: hex(sid(n)), invoiced: false, version: reply.body.data.version });
      assert.equal(reply.headers.get('etag'), `"${reply.body.data.version}"`);
      assert.notEqual(reply.body.data.version, version);
      const after = await stored(n);
      assert.equal(after['status'], null);
      assert.ok((after['updateDate'] as Date).getTime() > ((before['updateDate'] as Date | undefined)?.getTime() ?? 0));
      assert.deepEqual({ ...after, status: undefined, updateDate: undefined }, { ...before, status: undefined, updateDate: undefined });
      assert.equal(await versionOf(n), reply.body.data.version);
      const entry = world.office.activity.entries.slice(mark).find((candidate) => candidate.action === 'sale.invoicingReset')!;
      assert.deepEqual([entry.category, entry.outcome, entry.resource?.id, entry.groupId?.toHexString(), entry.metadata], ['data', 'success', hex(sid(n)), hex(g().groupId), { receiptType: n === 4 ? 'receipt' : 'charge', total: n === 4 ? 12 : 20 }]);
      assert.equal(JSON.stringify(entry).includes('Mario'), false);
    }
    // The sales can be gathered again, and the same tag does not work twice.
    assert.deepEqual(await list('invoiceable=true'), nums(3, 4, 7, 9));
    assert.equal((await reset(g().sa, 4, TAG(await versionOf(4)))).status, 409);
  });

  it('is conditional on the version: a stale or a foreign tag is 412, a missing or a bad one is 422, and only one of two resets wins', async () => {
    await db().collection('sales').updateOne({ _id: sid(4) }, { $set: { status: 'invoiced' } });
    const version = await versionOf(4);
    assert.deepEqual(issues(await reset(g().sa, 4, {})), [422, 'VALIDATION_ERROR', [{ field: 'If-Match', issue: 'required' }]]);
    assert.deepEqual(issues(await reset(g().sa, 4, { 'if-match': 'W/"x"' })), [422, 'VALIDATION_ERROR', [{ field: 'If-Match', issue: 'format' }]]);
    assert.equal((await reset(g().sa, 4, { 'if-match': STALE })).status, 412);
    assert.equal((await stored(4))['status'], 'invoiced');
    const both = await Promise.all([reset(g().sa, 4, TAG(version)), reset(g().sa, 4, TAG(version))]);
    assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 412]);
    assert.equal((await stored(4))['status'], null);
    // The sale changed after it was read: its tag is the one of the old state.
    await db().collection('sales').updateOne({ _id: sid(4) }, { $set: { status: 'invoiced', updateDate: new Date('2026-06-01T00:00:00Z') } });
    assert.equal((await reset(g().sa, 4, TAG(version))).status, 412);
    // A stored `updateDate` shaped like a query operator is compared as a value, never run as an operator.
    const shaped = { ...(await stored(4)), updateDate: { $gt: new Date(0) } };
    await db().collection('sales').deleteOne({ _id: sid(4) });
    await db().collection('sales').insertOne(shaped);
    const odd = await versionOf(4);
    assert.equal((await reset(g().sa, 4, TAG(odd))).status, 200);
    assert.equal((await stored(4))['status'], null);
  });

  it('refuses a sale that is not gathered (409), an invoice (409), and finds nothing for a sale that is not fiscal, a split table, another company, another place or another group (404)', async () => {
    assert.deepEqual(issues(await reset(g().sa, 3, TAG(await versionOf(3)))), [409, 'CONFLICT', [{ field: 'status', issue: 'notInvoiced' }]]);
    assert.deepEqual(issues(await reset(g().sa, 10, TAG(await versionOf(10)))), [409, 'CONFLICT', [{ field: 'receiptType', issue: 'notAllowed' }]]);
    for (const n of [6, 13, 20, 99]) {
      assert.deepEqual(issues(await reset(g().sa, n, TAG(await versionOf(3)))).slice(0, 2), [404, 'NOT_FOUND'], String(n));
    }
    assert.equal((await reset(g().sa, 'x', { 'if-match': STALE })).status, 422);
    // The sale of another group of the same dealer is not found through the group of the request, and the dealer of another one finds no group.
    assert.equal((await reset(g().sa, 20, TAG(await versionOf(3)))).status, 404);
    assert.equal((await reset(world.office.cluster.dealerB, 11, TAG(await versionOf(3)))).status, 404);
    // The perimeter: a company administrator of another company and a place administrator of another place do not find the sale.
    const caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: c2, permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: true } } }) })).id;
    const paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: c2, placeId: p2, placesId: [p2], permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: true } } }) })).id;
    for (const actor of [caOther, paOther]) {
      assert.equal((await reset(actor, 9, TAG(await versionOf(9)))).status, 404);
      assert.equal((await reset(actor, 11, TAG(await versionOf(11, g().sa)))).status, 200);
      await db().collection('sales').updateOne({ _id: sid(11) }, { $set: { status: 'invoiced' } });
    }
  });

  it('needs documents:write: reading is not enough, a store key and the anonymous are refused, and a company administrator resets his own sales', async () => {
    await db().collection('sales').updateOne({ _id: sid(9) }, { $set: { status: 'invoiced' } });
    const version = await versionOf(9);
    const reader = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    const salesOnly = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { stats: { r: true, w: true } } }) })).id;
    for (const actor of [reader, salesOnly]) {
      assert.equal((await reset(actor, 9, TAG(version))).status, 403);
    }
    assert.equal((await stored(9))['status'], 'invoiced');
    const key = await world.activate(g().ownPlaceId);
    assert.equal((await world.asStore(key.key, 'POST', `${base()}/${hex(sid(9))}/invoicing-reset`, undefined, TAG(version))).status, 403);
    assert.equal((await world.office.call('POST', `${base()}/${hex(sid(9))}/invoicing-reset`, undefined, undefined, TAG(version))).status, 401);
    assert.equal((await reset(g().ca, 9, TAG(version))).status, 200);
    assert.equal((await stored(9))['status'], null);
    // A sale is never deleted from here.
    assert.equal(await db().collection('sales').countDocuments({ _id: sid(9) }), 1);
  });
});

describe('POST /v1/groups/{groupId}/sales/invoicing-reset', () => {
  const resetMany = (actor: ObjectId, list: string[], index = 0) => call(actor, 'POST', `${base(index)}/invoicing-reset`, { ids: list });
  const stored = async (n: number) => (await db().collection('sales').findOne({ _id: sid(n) }))!;

  it('clears the invoiced state of several sales, each as the single route does, and says what became of each', async () => {
    await db()
      .collection('sales')
      .insertMany([
        sale(60, { unpaid: 5, status: 'invoiced' }),
        sale(61, { receiptType: 'charge', unpaid: 5, status: 'invoiced' }),
        sale(62, { unpaid: 5 }),
        sale(63, { receiptType: 'invoice', status: 'invoiced' }),
        sale(64, { sType: true, status: 'invoiced' }),
        sale(65, { companyId: c2, placeId: p2, unpaid: 5, status: 'invoiced' }),
      ]);
    const missing = hex(new ObjectId());
    const mark = world.office.activity.entries.length;
    const reply = await resetMany(g().sa, [...nums(60, 61, 60, 62, 63, 64), missing]);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.results, [
      { id: hex(sid(60)), outcome: 'reset' },
      { id: hex(sid(61)), outcome: 'reset' },
      { id: hex(sid(62)), outcome: 'skipped', issue: 'notInvoiced' },
      { id: hex(sid(63)), outcome: 'skipped', issue: 'notAllowed' },
      { id: hex(sid(64)), outcome: 'skipped', issue: 'notFound' },
      { id: missing, outcome: 'skipped', issue: 'notFound' },
    ]);
    assert.deepEqual([(await stored(60))['status'], (await stored(61))['status'], (await stored(63))['status'], (await stored(64))['status']], [null, null, 'invoiced', 'invoiced']);
    assert.deepEqual(world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'sale.invoicingReset').map((entry) => entry.resource!.id).sort(), nums(60, 61).sort());
  });

  it('stays inside the perimeter, and closes the route to who cannot write documents, to the anonymous, to a store key and to another group', async () => {
    const caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: c2, permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: true } } }) })).id;
    assert.deepEqual((await resetMany(caOther, nums(65, 60))).body.data.results.map((item: { outcome: string; issue?: string }) => [item.outcome, item.issue]), [['reset', undefined], ['skipped', 'notFound']]);
    await db().collection('sales').updateOne({ _id: sid(65) }, { $set: { status: 'invoiced' } });
    assert.deepEqual((await resetMany(g().ca, nums(65))).body.data.results, [{ id: hex(sid(65)), outcome: 'skipped', issue: 'notFound' }]);
    const reader = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    assert.equal((await resetMany(reader, nums(65))).status, 403);
    assert.equal((await world.office.call('POST', `${base()}/invoicing-reset`, undefined, { ids: nums(65) })).status, 401);
    assert.equal((await resetMany(g(1).sa, nums(65))).status, 404);
    assert.equal((await resetMany(world.office.cluster.dealerB, nums(65))).status, 404);
    const key = await world.activate(g().ownPlaceId);
    assert.equal((await world.asStore(key.key, 'POST', `${base()}/invoicing-reset`, { ids: nums(65) })).status, 403);
    assert.equal((await stored(65))['status'], 'invoiced');
  });

  it('refuses a body that is not 1 to 100 valid ids', async () => {
    assert.deepEqual(issues(await resetMany(g().sa, [])), [422, 'VALIDATION_ERROR', [{ field: 'ids', issue: 'minLength' }]]);
    assert.equal((await resetMany(g().sa, Array.from({ length: 101 }, () => hex(new ObjectId())))).status, 422);
    assert.equal((await resetMany(g().sa, ['x'])).status, 422);
    assert.equal((await call(g().sa, 'POST', `${base()}/invoicing-reset`, { ids: nums(65), extra: 1 })).status, 422);
  });
});
