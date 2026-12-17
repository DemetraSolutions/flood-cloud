import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { productId, readZip } from '../helpers/documents.ts';
import { sheetsOf } from '../helpers/export-file.ts';
import { c1, c2, contactA, day, did, documentOf, groupDocuments, insertNames, p1, p2, p3, queued, unknownOperator } from '../helpers/documents-world.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { assertSorts } from '../helpers/sort-order.ts';
import { createUmControl, UM_EXPIRED, UM_FOREVER } from '../helpers/um.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

let ctx: TestDatabases;
let world: StoreWorld;
const limiter = memoryRateLimiter();
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const psa = () => world.office.cluster.psa;
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/documents`;
const groupDb = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const queue = () => ctx.client.db(`${ctx.prefix}development_queue`).collection('documents');
const PERIOD = 'from=2026-11-01T00:00:00Z&to=2026-12-01T00:00:00Z';
const clean = (document: Document): Document => Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined));
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const nums = (...numbers: number[]) => numbers.map((n) => hex(did(n)));
const okay = (reply: Awaited<ReturnType<typeof call>>) => assert.equal(reply.status, 200, JSON.stringify([reply.body, world.office.logEvents.slice(-2)]));
const list = (actor: ObjectId, query: string, index = 0) => call(actor, 'GET', `${base(index)}?${query}`);
const idsOf = async (actor: ObjectId, query: string, index = 0) => {
  const reply = await list(actor, `limit=100&${query}`, index);
  okay(reply);
  return ids(reply);
};
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });
const SECRETS = ['SECRET-XML', 'HUB-SECRET', 'internal-secret', 'hubId'];

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: '40' } });
  await insertNames(ctx, world);
  await groupDb().collection('documents').insertMany(groupDocuments(g().sa).map(clean));
  // Another group of the same dealer, with an invoice of its own and a queue record for the id of an invoice of the first group.
  await groupDb(1).collection('documents').insertOne(clean({ ...groupDocuments(g(1).sa)[0]!, _id: did(20) }));
  await queue().insertMany([
    queued(4, g().groupId, { error: { errorCode: '0034', errorDescription: 'File gia inviato', note: 'internal-secret' } }),
    queued(3, g().groupId, { type: 'credit-note', error: 'raw failure' }),
    queued(6, g().groupId, { error: null }),
    { ...queued(1, g(1).groupId, { error: { errorCode: '0099', errorDescription: 'Of another group' } }) },
    queued(20, g(1).groupId, { error: { errorCode: '0098' } }),
  ]);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(() => limiter.reset());

const as = async (role: 'CA' | 'PA' | 'E', scope: Document, modules: Record<string, Document> = { documents: { r: true, w: false } }) =>
  (await addUser(ctx, world.office, { role, ...scope, permissions: legacyPermissions({ status: false, modules }) })).id;

describe('documents: access', () => {
  it('follows documents:read (documents.r), keeps the groups apart, and is closed to a store key and to a public API key', async () => {
    const paths = [`${base()}?type=invoice&${PERIOD}`, `${base()}/${hex(did(1))}`, `${base()}/${hex(did(1))}/xml`, `${base()}.zip?ids=${hex(did(1))}`, `${base()}.csv?type=invoice&${PERIOD}`, `${base()}.xlsx?type=invoice&${PERIOD}`];
    // The body is read to its end: one export at a time runs for a user, and the next one would be refused (429) while a file is still being sent.
    const status = async (actor: ObjectId, path: string) => {
      const response = await world.office.call('GET', path, await world.as.tokenOf(actor));
      await response.arrayBuffer();
      return response.status;
    };
    for (const actor of [psa(), world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
      for (const path of paths) {
        assert.equal(await status(actor, path), 200, path);
      }
    }
    for (const path of paths) {
      assert.equal((await world.office.call('GET', path, undefined)).status, 401, path);
      assert.equal((await world.office.call('GET', path, `fc_pk_${'a'.repeat(43)}`)).status, 401, path);
    }
    // Another dealer, another group, a malformed group.
    assert.equal(failure(await call(world.office.cluster.dealerB, 'GET', paths[0]!)).status, 404);
    assert.equal(failure(await call(g(1).sa, 'GET', paths[0]!)).status, 404);
    assert.equal(failure(await call(g().sa, 'GET', `/groups/x/documents?type=invoice&${PERIOD}`)).status, 404);
    for (const path of paths.slice(1)) {
      assert.equal(await status(world.office.cluster.dealerB, path), 404, path);
      assert.equal(await status(g(1).sa, path), 404, path);
    }
    // The matrix of the user: documents.r gives the read, nothing else does,.
    const reader = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { documents: { r: false, w: true }, contacts: { r: true, w: true }, stats: { r: true, w: true } } }) })).id;
    for (const path of paths) {
      assert.equal(await status(reader, path), 200, path);
      assert.equal(await status(blind, path), 403, path);
    }
    const key = await world.activate(g().ownPlaceId);
    for (const path of paths) {
      assert.equal((await world.asStore(key.key, 'GET', path)).status, 403, path);
    }
    // Reads only here: PATCH is not a route; the writes (POST, PUT, DELETE) are those of step DOC3b and ask for their own permission, tested in their file.
    assert.ok([404, 405].includes((await call(g().sa, 'PATCH', `${base()}/${hex(did(1))}`, {})).status));
    for (const [method, path] of [['PUT', `${base()}/${hex(did(1))}`], ['DELETE', `${base()}/${hex(did(1))}`], ['POST', base()]] as const) {
      assert.equal((await call(reader, method, path, {}, { 'idempotency-key': randomUUID(), 'if-match': `W/"${'a'.repeat(43)}"` })).status, 403, method);
    }
  });
});

describe('GET /v1/groups/{groupId}/documents', () => {
  it('lists the invoices of a period, the newest first and by id at the same instant, with the columns of the table and nothing else', async () => {
    const reply = await list(g().sa, `type=invoice&${PERIOD}`);
    okay(reply);
    assert.deepEqual(ids(reply), nums(4, 1, 2, 5, 6));
    assert.deepEqual(reply.body.page, { limit: 20, next: null });
    assert.deepEqual(reply.body.data[1], {
      id: hex(did(1)),
      type: 'invoice',
      number: 42,
      prefixSuffix: null,
      displayNumber: '42',
      date: '2026-11-27T10:15:00.000Z',
      documentType: 'TD01',
      company: { id: hex(c1), name: 'Bar Esempio S.r.l.' },
      placeId: hex(p1),
      operator: { id: hex(g().sa), name: 'Name003 Surname003' },
      customer: { id: hex(contactA), displayName: 'Mario Rossi' },
      taxable: 2.54,
      tax: 0.46,
      total: 3,
      sendStatus: 'queued',
      flags: { hasCreditNote: true, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: false },
    });
    // Stored as text: the ids and the customer are read as well, the sectional goes before the number, and an operator of another group is unknown.
    assert.deepEqual([reply.body.data[2].displayNumber, reply.body.data[2].company.id, reply.body.data[2].placeId, reply.body.data[2].customer, reply.body.data[2].operator], ['A7', hex(c2), hex(p2), { id: hex(contactA), displayName: 'Acme Srl' }, null]);
    // The error of the queue, only of this group.
    assert.deepEqual(reply.body.data.map((row: { flags: { queueError: boolean } }) => row.flags.queueError), [true, false, false, false, false]);
    const text = JSON.stringify(reply.body);
    for (const secret of SECRETS) {
      assert.ok(!text.includes(secret), secret);
    }
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const etag = reply.headers.get('etag')!;
    assert.equal((await world.office.call('GET', `${base()}?type=invoice&${PERIOD}`, await world.as.tokenOf(g().sa), undefined, { 'if-none-match': etag })).status, 304);
  });

  it('lists each type, with the flags of its own and none of the others', async () => {
    const flags = async (type: string) => (await list(g().sa, `type=${type}&${PERIOD}`)).body.data.map((row: { id: string; flags: Document; sendStatus: unknown; documentType: unknown }) => [row.id, Object.entries(row.flags).filter(([, value]) => value !== null), row.sendStatus, row.documentType]);
    assert.deepEqual(await flags('credit-note'), [[hex(did(3)), [['queueError', true]], 'delivered', null]]);
    assert.deepEqual(await flags('delivery'), [[hex(did(9)), [['invoiced', true]], null, null], [hex(did(10)), [['invoiced', false]], null, null], [hex(did(11)), [['invoiced', false]], null, null]]);
    assert.deepEqual(await flags('estimate'), [[hex(did(12)), [['invoiced', false]], null, null]]);
    assert.deepEqual(await flags('customer-order'), [[hex(did(13)), [['orderStatus', 3]], null, null], [hex(did(14)), [['orderStatus', 5]], null, null], [hex(did(15)), [['orderStatus', 12]], null, null]]);
    assert.deepEqual(await flags('order'), [[hex(did(16)), [['downloaded', true], ['movementCreated', true]], null, null], [hex(did(17)), [['downloaded', false], ['movementCreated', false]], null, null]]);
  });

  it('never lists a document with no valid date, a type this step does not read, or another group', async () => {
    const all = await idsOf(g().sa, `type=invoice&from=2020-01-01T00:00:00Z&to=2020-12-31T00:00:00Z`);
    assert.deepEqual(all, []);
    assert.deepEqual(await idsOf(g().sa, `type=invoice&contactId=${hex(contactA)}`), nums(4, 1, 2, 5, 6));
    assert.equal(failure(await list(g().sa, `type=receipt&${PERIOD}`)).status, 422);
    assert.equal(failure(await call(g().sa, 'GET', `${base()}/${hex(did(20))}`)).status, 404);
  });

  it('pages with an opaque cursor, without repeating or losing a document, also across documents of the same instant', async () => {
    const first = await list(g().sa, `type=invoice&${PERIOD}&limit=2`);
    assert.deepEqual([ids(first), first.body.page.limit, typeof first.body.page.next], [nums(4, 1), 2, 'string']);
    const second = await list(g().sa, `type=invoice&${PERIOD}&limit=2&cursor=${encodeURIComponent(first.body.page.next)}`);
    assert.deepEqual(ids(second), nums(2, 5));
    const third = await list(g().sa, `type=invoice&${PERIOD}&limit=2&cursor=${encodeURIComponent(second.body.page.next)}`);
    assert.deepEqual([ids(third), third.body.page.next], [nums(6), null]);
    assert.deepEqual(failure(await list(g().sa, `type=invoice&${PERIOD}&cursor=garbage`)), { ...issues(['cursor', 'format']), details: [{ field: 'cursor', issue: 'format' }] });
  });

  it('sorts by date, number and total, both ways, with a stable cursor, a text number or a missing total sorting as no value, and the perimeter of the role unchanged', async () => {
    const query = `type=invoice&${PERIOD}`;
    const stored = await groupDb()
      .collection('documents')
      .find({ _id: { $in: (await idsOf(g().sa, query)).map((id) => ObjectId.createFromHexString(id)) } })
      .toArray();
    assert.equal(stored.length, 5);
    // The invoice 2 has its number as a text: it sorts as one with no number.
    assert.ok(stored.some((document) => typeof document['number'] !== 'number'));
    await assertSorts({
      documents: stored,
      read: async (extra) => {
        const reply = await list(g().sa, `${query}${extra}`);
        return { status: reply.status, ids: reply.status === 200 ? ids(reply) : [], next: reply.status === 200 ? reply.body.page.next : null };
      },
      sorts: [
        { name: 'date', field: 'date', kind: 'date' },
        { name: 'number', field: 'number', kind: 'number' },
        { name: 'total', field: 'total', kind: 'number' },
      ],
      defaultSort: '-date',
    });
    // The sort never widens the perimeter: a place administrator sees the same documents as without a sort.
    for (const sort of ['total', '-number', '-date']) {
      assert.deepEqual([...(await idsOf(g().pa, `${query}&sort=${sort}`))].sort(), [...(await idsOf(g().pa, query))].sort(), sort);
    }
  });

  it('filters by company, place, operator and customer, whether the ids are stored as ids or as text', async () => {
    const sa = g().sa;
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&companyId=${hex(c1)}`), nums(4, 1, 5, 6));
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&companyId=${hex(c2)}`), nums(2));
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&placeId=${hex(p1)}`), nums(1, 5, 6));
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&placeId=${hex(p2)}`), nums(2));
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&placeId=${hex(p3)}`), nums(4));
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&userId=${hex(sa)}`), nums(1));
    assert.deepEqual(await idsOf(sa, `type=invoice&${PERIOD}&userId=${hex(unknownOperator)}`), nums(2));
    assert.deepEqual(await idsOf(sa, `type=invoice&contactId=${hex(contactA)}`), nums(4, 1, 2, 5, 6));
    assert.deepEqual(await idsOf(sa, `type=invoice&contactId=${hex(new ObjectId())}`), []);
  });

  it('searches the customer by words, in any case, as plain text, never as a pattern', async () => {
    const sa = g().sa;
    const search = (text: string) => idsOf(sa, `type=invoice&${PERIOD}&q=${encodeURIComponent(text)}`);
    assert.deepEqual(await search('rossi'), nums(4, 1, 5, 6));
    assert.deepEqual(await search('MARIO rossi'), nums(4, 1, 5, 6));
    assert.deepEqual(await search('acme'), nums(2));
    assert.deepEqual(await search('mario acme'), []);
    assert.deepEqual(await search('RSSMRA80A01H501U'), nums(4, 1, 5));
    assert.deepEqual(await search('IT01879020517'), nums(2));
    for (const pattern of ['.*', 'ro.si', '^Mario', '(', '[a-z]+', '\\']) {
      assert.deepEqual(await search(pattern), [], pattern);
    }
    // A text of many words counts only the first five.
    assert.deepEqual(await search('mario rossi mario rossi mario nomatch'), nums(4, 1, 5, 6));
  });

  it('filters by sectional, number, amount and period, the end of the period excluded', async () => {
    const sa = g().sa;
    const query = (text: string) => idsOf(sa, `type=invoice&${PERIOD}&${text}`);
    assert.deepEqual(await query('prefixSuffix=A'), nums(2));
    assert.deepEqual(await query('prefixSuffix=B'), nums(4));
    assert.deepEqual(await query('prefixSuffix='), nums(1, 5, 6));
    assert.deepEqual(await query('number=7'), nums(2));
    assert.deepEqual(await query('number=42'), nums(1));
    assert.deepEqual(await query('totalMin=50'), nums(4, 2));
    assert.deepEqual(await query('totalMax=3'), nums(1, 5));
    assert.deepEqual(await query('totalMin=3&totalMax=7.5'), nums(1, 5, 6));
    assert.deepEqual(await idsOf(sa, `type=credit-note&${PERIOD}&totalMax=-2.5`), nums(3));
    assert.deepEqual(await idsOf(sa, `type=credit-note&${PERIOD}&totalMin=-5&totalMax=0`), nums(3));
    assert.deepEqual(await idsOf(sa, 'type=invoice&from=2026-11-26T00:00:00Z&to=2026-11-27T10:15:00Z'), nums(2));
    assert.deepEqual(await idsOf(sa, 'type=invoice&from=2026-11-27T10:15:00Z&to=2026-11-28T00:00:00Z'), nums(4, 1));
  });

  it('filters the invoices by type of electronic document and by state of sending, the errors of the queue included', async () => {
    const sa = g().sa;
    const query = (text: string) => idsOf(sa, `type=invoice&${PERIOD}&${text}`);
    assert.deepEqual(await query('documentType=TD24'), nums(4));
    assert.deepEqual(await query('documentType=TD01'), nums(1, 2, 5, 6));
    assert.deepEqual(await query('sendStatus=queued'), nums(4, 1));
    assert.deepEqual(await query('sendStatus=rejected'), nums(2));
    assert.deepEqual(await query('sendStatus=notQueued'), nums(5));
    assert.deepEqual(await query('sendStatus=sent'), nums(6));
    // A failed state, or an error of the queue for the group: the record of another group for the invoice 1 does not count, nor a null error.
    assert.deepEqual(await query('sendState=error'), nums(4, 2));
    assert.deepEqual(await idsOf(sa, 'type=invoice&sendState=error&from=2026-11-27T00:00:00Z&to=2026-11-28T00:00:00Z'), nums(4));
    assert.deepEqual(await idsOf(sa, `type=credit-note&${PERIOD}&sendState=error`), nums(3));
    assert.deepEqual(await idsOf(sa, `type=credit-note&${PERIOD}&sendStatus=delivered`), nums(3));
    assert.deepEqual(await query('sendState=error&sendStatus=rejected'), nums(2));
    assert.deepEqual(await query('hasCreditNote=true'), nums(1));
  });

  it('filters the deliveries by invoiced, and the customer orders by status', async () => {
    const sa = g().sa;
    assert.deepEqual(await idsOf(sa, `type=delivery&${PERIOD}&invoiced=true`), nums(9));
    assert.deepEqual(await idsOf(sa, `type=delivery&${PERIOD}&invoiced=false`), nums(10, 11));
    assert.deepEqual(await idsOf(sa, `type=customer-order&${PERIOD}&orderStatus=3`), nums(13));
    assert.deepEqual(await idsOf(sa, `type=customer-order&${PERIOD}&orderStatus=5`), nums(14));
    assert.deepEqual(await idsOf(sa, `type=customer-order&${PERIOD}&orderStatus=12`), nums(15));
    assert.deepEqual(await idsOf(sa, `type=customer-order&${PERIOD}&orderStatus=1`), []);
  });

  it('refuses a filter that is not for the type of the request, and what is not valid, with the field and the reason', async () => {
    for (const [type, filter, field] of [
      ['delivery', 'documentType=TD01', 'documentType'],
      ['credit-note', 'documentType=TD04', 'documentType'],
      ['delivery', 'sendStatus=sent', 'sendStatus'],
      ['order', 'sendState=error', 'sendState'],
      ['invoice', 'invoiced=true', 'invoiced'],
      ['invoice', 'orderStatus=3', 'orderStatus'],
      ['credit-note', 'hasCreditNote=true', 'hasCreditNote'],
      ['estimate', 'hasCreditNote=true', 'hasCreditNote'],
    ] as const) {
      const reply = failure(await list(g().sa, `type=${type}&${PERIOD}&${filter}`));
      assert.deepEqual([reply.status, reply.code, reply.details], [422, 'VALIDATION_ERROR', [{ field, issue: 'notAllowed' }]], `${type} ${filter}`);
    }
    for (const [query, field, issue] of [
      [`${PERIOD}`, 'type', 'required'],
      [`type=receipt&${PERIOD}`, 'type', 'enum'],
      [`type=invoice&${PERIOD}&limit=0`, 'limit', 'minimum'],
      [`type=invoice&${PERIOD}&limit=101`, 'limit', 'maximum'],
      [`type=invoice&${PERIOD}&limit=abc`, 'limit', 'type'],
      [`type=invoice&${PERIOD}&q=${'x'.repeat(101)}`, 'q', 'maxLength'],
      [`type=invoice&${PERIOD}&number=-1`, 'number', 'type'],
      [`type=invoice&${PERIOD}&totalMin=abc`, 'totalMin', 'pattern'],
      [`type=invoice&${PERIOD}&totalMax=1.234`, 'totalMax', 'pattern'],
      [`type=customer-order&${PERIOD}&orderStatus=13`, 'orderStatus', 'maximum'],
      [`type=customer-order&${PERIOD}&orderStatus=0`, 'orderStatus', 'minimum'],
      [`type=delivery&${PERIOD}&invoiced=yes`, 'invoiced', 'enum'],
      [`type=invoice&${PERIOD}&hasCreditNote=false`, 'hasCreditNote', 'enum'],
      [`type=invoice&${PERIOD}&documentType=TD99`, 'documentType', 'enum'],
      [`type=invoice&${PERIOD}&sendStatus=gone`, 'sendStatus', 'enum'],
      [`type=invoice&${PERIOD}&sendState=ok`, 'sendState', 'enum'],
      [`type=invoice&${PERIOD}&companyId=nope`, 'companyId', 'format'],
      [`type=invoice&${PERIOD}&unknown=1`, 'unknown', 'unknown'],
      ['type=invoice&from=2026-11-01T00:00:00Z', 'to', 'required'],
      ['type=invoice', 'from', 'required'],
    ] as const) {
      const reply = failure(await list(g().sa, query));
      assert.equal(reply.status, 422, query);
      assert.ok((reply.details as Array<{ field: string; issue: string }> | undefined)?.some((detail) => detail.field === field && detail.issue === issue), `${query}: ${JSON.stringify(reply.details)}`);
    }
  });
});

describe('documents: the perimeter of the role', () => {
  it('gives a company administrator the documents of his companies and a place administrator those of his places, in every read', async () => {
    const ca = g().ca;
    const pa = g().pa;
    assert.deepEqual(await idsOf(ca, `type=invoice&${PERIOD}`), nums(4, 1, 5, 6));
    assert.deepEqual(await idsOf(pa, `type=invoice&${PERIOD}`), nums(1, 5, 6));
    assert.deepEqual(await idsOf(ca, `type=invoice&contactId=${hex(contactA)}`), nums(4, 1, 5, 6));
    assert.deepEqual(await idsOf(g().sa, `type=invoice&${PERIOD}`), nums(4, 1, 2, 5, 6));
    // What is asked outside the perimeter gives nothing, never an error that tells it exists.
    for (const [actor, query] of [[ca, `companyId=${hex(c2)}`], [ca, `placeId=${hex(p2)}`], [pa, `companyId=${hex(c2)}`], [pa, `placeId=${hex(p2)}`], [pa, `placeId=${hex(p3)}`]] as const) {
      assert.deepEqual(await idsOf(actor, `type=invoice&${PERIOD}&${query}`), [], query);
    }
    // The detail, the XML and the download of several: inside the perimeter 200, outside 404.
    for (const [actor, id, status] of [[ca, 4, 200], [pa, 4, 404], [ca, 2, 404], [pa, 2, 404], [pa, 1, 200]] as const) {
      assert.equal((await call(actor, 'GET', `${base()}/${hex(did(id))}`)).status, status, `${id}`);
      assert.equal((await world.office.call('GET', `${base()}/${hex(did(id))}/xml`, await world.as.tokenOf(actor))).status, status, `${id} xml`);
    }
    const zip = readZip(Buffer.from(await (await world.office.call('GET', `${base()}.zip?ids=${nums(1, 2, 4).join(',')}`, await world.as.tokenOf(pa))).arrayBuffer()));
    assert.deepEqual(zip.map((entry) => entry.name), ['IT01879020517_7.xml', 'riepilogo.txt']);
    assert.match(zip[1]!.data.toString('utf8'), new RegExp(`${hex(did(2))}: non disponibile\\r\\n${hex(did(4))}: non disponibile`));
    const csv = await (await world.office.call('GET', `${base()}.csv?type=invoice&${PERIOD}`, await world.as.tokenOf(pa))).text();
    assert.deepEqual([...csv.matchAll(/^(0d[0-9a-f]{22});/gm)].map((match) => match[1]), nums(1, 5, 6));
  });

  it('links only the documents of the perimeter: the credit notes of an invoice and the invoice of a credit note', async () => {
    // A credit note in place p3 for invoice 1 (place p1), and one in place p1 for invoice 4 (place p3): both of company c1.
    await groupDb().collection('documents').insertMany([
      clean(documentOf(30, { type: 'credit-note', number: 90, placeId: p3, fromDocumentId: did(1), date: day('29T08:00:00.000') })),
      clean(documentOf(31, { type: 'credit-note', number: 91, fromDocumentId: did(4), date: day('29T09:00:00.000') })),
    ]);
    try {
      const linked = async (actor: ObjectId, n: number) => {
        const reply = await call(actor, 'GET', `${base()}/${hex(did(n))}`);
        okay(reply);
        const links = reply.body.data.links as { fromDocument: { id: string } | null; creditNotes: Array<{ id: string }> };
        return { from: links.fromDocument?.id ?? null, notes: links.creditNotes.map((note) => note.id) };
      };
      assert.deepEqual(await linked(g().pa, 1), { from: null, notes: nums(3) });
      assert.deepEqual(await linked(g().ca, 1), { from: null, notes: nums(30, 3) });
      assert.deepEqual(await linked(g().pa, 31), { from: null, notes: [] });
      assert.deepEqual(await linked(g().ca, 31), { from: hex(did(4)), notes: [] });
      // The credit note of p3 itself stays out of reach of the place administrator of p1.
      assert.equal(failure(await call(g().pa, 'GET', `${base()}/${hex(did(30))}`)).status, 404);
    } finally {
      await groupDb().collection('documents').deleteMany({ _id: { $in: [did(30), did(31)] } });
    }
  });

  it('works for the administrators of the other company and place, who see their own documents only', async () => {
    const ca2 = await as('CA', { groupId: g().groupId, companyId: c2 });
    const pa2 = await as('PA', { groupId: g().groupId, companyId: c2, placeId: p2, placesId: [p2] });
    for (const actor of [ca2, pa2]) {
      assert.deepEqual(await idsOf(actor, `type=invoice&${PERIOD}`), nums(2));
      assert.equal((await call(actor, 'GET', `${base()}/${hex(did(2))}`)).status, 200);
      assert.equal(failure(await call(actor, 'GET', `${base()}/${hex(did(1))}`)).status, 404);
    }
  });

  it('keeps the groups apart, in the table, in the detail and in the errors of the queue', async () => {
    assert.deepEqual(await idsOf(g(1).sa, `type=invoice&${PERIOD}`, 1), nums(20));
    assert.deepEqual(await idsOf(g(1).sa, `type=invoice&${PERIOD}&sendState=error`, 1), nums(20));
    assert.equal((await call(g(1).sa, 'GET', `${base(1)}/${hex(did(20))}`)).status, 200);
    assert.equal(failure(await call(g(1).sa, 'GET', `${base(1)}/${hex(did(1))}`)).status, 404);
    // The record of the queue of another group, with the id of an invoice of this one, is no error of it.
    const detail = await call(g().sa, 'GET', `${base()}/${hex(did(1))}`);
    assert.equal(detail.body.data.send.lastError, null);
    assert.deepEqual(await idsOf(g().sa, `type=invoice&${PERIOD}&sendState=error`), nums(4, 2));
  });
});

describe('GET /v1/groups/{groupId}/documents/{documentId}', () => {
  const detail = async (n: number, actor = g().sa) => {
    const reply = await call(actor, 'GET', `${base()}/${hex(did(n))}`);
    okay(reply);
    return reply.body.data;
  };

  it('shows an invoice whole: the company, the customer, the lines, the totals, the blocks of the XML, the links and the state of sending', async () => {
    const reply = await call(g().sa, 'GET', `${base()}/${hex(did(1))}`);
    okay(reply);
    const document = reply.body.data;
    assert.deepEqual(
      [document.id, document.type, document.displayNumber, document.documentType, document.date, document.placeId, document.operator],
      [hex(did(1)), 'invoice', '42', 'TD01', '2026-11-27T10:15:00.000Z', hex(p1), { id: hex(g().sa), name: 'Name003 Surname003' }],
    );
    assert.deepEqual(document.company, { id: hex(c1), name: 'Bar Esempio S.r.l.', vatNumber: 'IT01879020517', taxCode: '01879020517', address: 'Via Roma 1', postcode: '00100', city: 'Roma', sectionalPosition: null });
    assert.deepEqual(document.counterpart, {
      id: hex(contactA),
      displayName: 'Mario Rossi',
      companyName: null,
      name: 'Mario',
      surname: 'Rossi',
      vatNumber: null,
      companyTaxCode: null,
      taxCode: 'RSSMRA80A01H501U',
      address: 'Via Milano 10',
      postcode: '20100',
      city: 'Milano',
      countryCode: 'IT',
      recipientCode: 'abcdefg',
      pec: null,
      format: 'FPR12',
    });
    assert.deepEqual(document.lines[0], { index: 0, productId: hex(productId(1)), code: null, name: 'Caffè espresso', quantity: 2, netPrice: 0.81967213, grossPrice: 1, taxRate: 22, taxNature: null, discount: 0, netTotal: 1.64, grossTotal: 2, free: false, generic: false, taxId: null, timestampId: null, lot: null, serials: [] });
    assert.deepEqual([document.lines.length, document.linesTruncated], [2, false]);
    assert.deepEqual(document.totals, { taxableWithoutDiscount: 2.54, taxable: 2.54, tax: 0.46, totalWithoutDiscount: 0, total: 3, adjustmentType: null, discountPercentage: 0, discountValue: 0 });
    assert.deepEqual(document.xml, {
      paymentConditions: 'TP02',
      payments: [{ beneficiary: 'Bar Esempio S.r.l.', method: 'MP05', dueDate: '2026-12-27', amount: 3, iban: 'IT60X0542811101000000123456' }],
      transport: { carrier: 'Corriere Veloce S.r.l.', means: 'Furgone', reason: 'Vendita', packages: 2, description: 'Scatole', grossWeight: 12.5, netWeight: 11, startedAt: '2026-11-26', deliveredAt: '2026-11-27T15:30:00.000Z', deliveryTerms: 'EXW',
        body: {
          carrier: { countryCode: 'IT', vatNumber: '01111111111', companyName: 'Corriere Veloce S.r.l.' },
          means: 'Furgone',
          reason: 'Vendita',
          packages: 2,
          description: 'Scatole',
          weightUnit: 'KG',
          grossWeight: 12.5,
          netWeight: 11,
          startDate: '2026-11-26',
          deliveryTerms: 'EXW',
          deliveryAddress: { street: 'Via Napoli', streetNumber: '3', postcode: '80100', city: 'Napoli', province: 'NA', country: 'IT' },
          deliveredAt: '2026-11-27T15:30:00.000Z',
        },
      },
      purchaseOrders: [{ reference: 'ORD-1', date: '2026-11-02', cup: 'CUP1', cig: 'ZA12345678' }],
      splitPayment: true,
      buildable: true,
      issues: [],
    });
    assert.equal(document.note, 'Nota <b>libera</b>');
    assert.deepEqual(document.links, { fromDocument: null, creditNotes: [{ id: hex(did(3)), type: 'credit-note', number: 5, displayNumber: '5', date: '2026-11-28T08:00:00.000Z' }], saleId: null, invoiceId: null, gathered: { fromDocumentId: null, deliveryIds: [], saleIds: [] } });
    assert.deepEqual(document.send, { status: 'queued', progressive: '7', lastError: null });
    assert.deepEqual([document.credit, document.edit], [null, { customerType: 'private', priceListId: null, storageId: null, warehouseRuleId: null, useLoadMeasureUnit: null }]);
    assert.deepEqual(document.flags, { hasCreditNote: true, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: false });
    const text = JSON.stringify(reply.body);
    for (const secret of SECRETS) {
      assert.ok(!text.includes(secret), secret);
    }
    const etag = reply.headers.get('etag')!;
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal((await world.office.call('GET', `${base()}/${hex(did(1))}`, await world.as.tokenOf(g().sa), undefined, { 'if-none-match': etag })).status, 304);
  });

  it('names the sale of a document only when it is fiscal or the UM mode is active, and never one that does not exist', async () => {
    const fiscalSale = new ObjectId();
    const hiddenSale = new ObjectId();
    // Both sales keep the warehouse rule the invoice moved with: the detail gives it back (`edit.warehouseRuleId`) only when it may name the sale.
    await groupDb().collection('sales').insertMany([{ _id: fiscalSale, sType: false, floodCloud: { warehouse: { ruleId: 'fiscal-rule' } } }, { _id: hiddenSale, sType: true, floodCloud: { warehouse: { ruleId: 'hidden-rule' } } }]);
    await groupDb().collection('documents').insertMany([
      clean(documentOf(41, { saleId: fiscalSale })),
      clean(documentOf(42, { saleId: hex(hiddenSale) })),
      clean(documentOf(43, { saleId: new ObjectId() })),
      clean(documentOf(44, { saleId: 'not an id' })),
    ]);
    const um = createUmControl(ctx, (actor) => world.as.tokenOf(actor));
    const read = async (n: number, until: Date | null) => {
      um.set(g().sa, until);
      await um.apply(g().sa);
      const reply = await call(g().sa, 'GET', `${base()}/${hex(did(n))}`);
      okay(reply);
      return [reply.body.data.links.saleId, reply.headers.get('etag'), reply.body.data.edit.warehouseRuleId] as const;
    };
    for (const until of [null, UM_EXPIRED, UM_FOREVER]) {
      assert.deepEqual((await read(41, until)).filter((_, i) => i !== 1), [hex(fiscalSale), 'fiscal-rule']);
      assert.equal((await read(43, until))[0], null);
      assert.equal((await read(44, until))[0], null);
    }
    const [hidden, hiddenTag, hiddenRule] = await read(42, null);
    const [expired, , expiredRule] = await read(42, UM_EXPIRED);
    const [shown, shownTag, shownRule] = await read(42, UM_FOREVER);
    assert.deepEqual([hidden, expired, shown], [null, null, hex(hiddenSale)]);
    // The rule of a sale that is not fiscal would tell that the sale exists: it is given only with the UM mode.
    assert.deepEqual([hiddenRule, expiredRule, shownRule], [null, null, 'hidden-rule']);
    assert.notEqual(hiddenTag, shownTag);
    um.reset();
    await um.apply(g().sa);
    // The documents of the other tests are left as they were.
    await groupDb().collection('documents').deleteMany({ _id: { $in: [41, 42, 43, 44].map(did) } });
    await groupDb().collection('sales').deleteMany({ _id: { $in: [fiscalSale, hiddenSale] } });
  });

  it('leaves out of the gathered sales of an invoice the ones that are not fiscal, unless the UM mode is active', async () => {
    // A summary invoice of the legacy could gather sales that are not fiscal: without the UM mode its detail does not name them.
    const fiscal = new ObjectId();
    const unflagged = new ObjectId();
    const hidden = new ObjectId();
    const missing = new ObjectId();
    await groupDb().collection('sales').insertMany([{ _id: fiscal, sType: false }, { _id: unflagged }, { _id: hidden, sType: true }]);
    await groupDb().collection('documents').insertMany([clean(documentOf(45, { metadata: { unpaidIds: [hex(fiscal), unflagged, hex(hidden), hex(missing)] } })), clean(documentOf(46, { metadata: { unpaidIds: [] } }))]);
    const um = createUmControl(ctx, (actor) => world.as.tokenOf(actor));
    const gathered = async (n: number, until: Date | null) => {
      um.set(g().sa, until);
      await um.apply(g().sa);
      const reply = await call(g().sa, 'GET', `${base()}/${hex(did(n))}`);
      okay(reply);
      return reply.body.data.links.gathered.saleIds as string[];
    };
    const withoutHidden = [hex(fiscal), hex(unflagged), hex(missing)];
    assert.deepEqual([await gathered(45, null), await gathered(45, UM_EXPIRED), await gathered(45, UM_FOREVER)], [withoutHidden, withoutHidden, [hex(fiscal), hex(unflagged), hex(hidden), hex(missing)]]);
    assert.deepEqual(await gathered(46, null), []);
    um.reset();
    await um.apply(g().sa);
    await groupDb().collection('documents').deleteMany({ _id: { $in: [45, 46].map(did) } });
    await groupDb().collection('sales').deleteMany({ _id: { $in: [fiscal, unflagged, hidden] } });
  });

  it('links a credit note to the invoice it corrects, and the invoice to its credit notes, with the last error of the queue', async () => {
    const note = await detail(3);
    assert.deepEqual(note.links.fromDocument, { id: hex(did(1)), type: 'invoice', number: 42, displayNumber: '42', date: '2026-11-27T10:15:00.000Z' });
    assert.deepEqual(note.links.creditNotes, []);
    assert.deepEqual([note.documentType, note.flags.hasCreditNote, note.send], [null, null, { status: 'delivered', progressive: '7', lastError: { code: null, message: 'raw failure' } }]);
    assert.deepEqual(note.xml.issues.map((issue: { code: string; severity: string }) => [issue.code, issue.severity]), [['TOTAL', 'warning']]);
    const invoice = await detail(4);
    assert.deepEqual(invoice.send.lastError, { code: '0034', message: 'File gia inviato' });
    assert.deepEqual([invoice.company.sectionalPosition, invoice.prefixSuffix, invoice.displayNumber, invoice.operator, invoice.flags.queueError], [null, 'B', '43', null, true]);
    // The original of a credit note outside the perimeter of the reader is not linked.
    const second = await detail(2, g().sa);
    assert.deepEqual([second.company.sectionalPosition, second.displayNumber, second.links.fromDocument, second.counterpart.vatNumber, second.counterpart.displayName], ['prefix', 'A7', null, 'IT01879020517', 'Acme Srl']);
  });

  it('tells whether the XML can be built and what is wrong with it, without building it for the types that have none', async () => {
    const missing = await detail(5);
    assert.deepEqual([missing.xml.buildable, missing.xml.issues], [false, [{ field: 'FatturaElettronicaHeader.CedentePrestatore.DatiAnagrafici.IdFiscaleIVA.IdCodice', code: 'MAPPING', severity: 'error', message: 'Dato obbligatorio mancante' }]]);
    assert.equal(missing.company.vatNumber, null);
    const wrong = await detail(6);
    assert.deepEqual(wrong.xml.issues.map((issue: { code: string; severity: string }) => [issue.code, issue.severity]), [['FISCAL_ID', 'error'], ['TOTAL', 'warning']]);
    for (const n of [9, 12, 13, 16]) {
      const other = await detail(n);
      assert.deepEqual([other.xml.buildable, other.xml.issues, other.send], [null, null, null], `${n}`);
    }
  });

  it('shows the flags of each type and the customer of a document that has a company only', async () => {
    assert.deepEqual((await detail(9)).flags, { hasCreditNote: null, invoiced: true, orderStatus: null, downloaded: null, movementCreated: null, queueError: null });
    assert.equal((await detail(10)).flags.invoiced, false);
    assert.deepEqual(await Promise.all([13, 14, 15].map(async (n) => (await detail(n)).flags.orderStatus)), [3, 5, 12]);
    assert.deepEqual((await detail(16)).flags, { hasCreditNote: null, invoiced: null, orderStatus: null, downloaded: true, movementCreated: true, queueError: null });
    assert.deepEqual((await detail(12)).counterpart, { ...(await detail(12)).counterpart, id: null, displayName: 'Preventivi Srl', companyName: 'Preventivi Srl', name: null });
    const delivery = await detail(10);
    assert.deepEqual([delivery.lines.map((line: { name: string | null }) => line.name), delivery.lines.map((line: { grossTotal: number }) => line.grossTotal)], [['@evil', '-2+3', null, 'Only english'], [4.05, 2, 0, 2]]);
  });

  it('is a 404 for a document that does not exist, is of another group or is of a type this step does not read, and a 422 for an id that is not one', async () => {
    for (const id of [did(99), did(20), did(18)]) {
      assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(id)}`)), { status: 404, code: 'NOT_FOUND', details: undefined }, hex(id));
    }
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/not-an-id`)), { status: 422, code: 'VALIDATION_ERROR', details: [{ field: 'documentId', issue: 'format' }] });
    assert.equal((await world.office.call('GET', `${base()}/not-an-id/xml`, await world.as.tokenOf(g().sa))).status, 422);
  });
});

describe('GET /v1/groups/{groupId}/documents/{documentId}/xml', () => {
  const xml = async (n: number, actor = g().sa) => world.office.call('GET', `${base()}/${hex(did(n))}/xml`, await world.as.tokenOf(actor));

  it('downloads the electronic invoice with the name of the SdI, and tells how many anomalies the validator found', async () => {
    const reply = await xml(1);
    assert.equal(reply.status, 200);
    assert.deepEqual(
      [reply.headers.get('content-type'), reply.headers.get('content-disposition'), reply.headers.get('x-xml-issues'), reply.headers.get('cache-control')],
      ['application/xml; charset=utf-8', 'attachment; filename="IT01879020517_7.xml"', 'errors=0;warnings=0', 'no-store'],
    );
    const text = await reply.text();
    assert.match(text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<p:FatturaElettronica /);
    for (const part of ['<IdCodice>01879020517</IdCodice>', '<TipoDocumento>TD01</TipoDocumento>', '<ProgressivoInvio>7</ProgressivoInvio>', 'Caffè espresso', 'RSSMRA80A01H501U']) {
      assert.ok(text.includes(part), part);
    }
    assert.ok(!SECRETS.some((secret) => text.includes(secret)));
  });

  it('cites the invoice of a credit note, still downloads a file with anomalies and says so, and refuses what cannot be built with the fields', async () => {
    const note = await xml(3);
    assert.deepEqual([note.status, note.headers.get('x-xml-issues')], [200, 'errors=0;warnings=1']);
    assert.ok((await note.text()).includes('<DatiFattureCollegate>'));
    const wrong = await xml(6);
    assert.deepEqual([wrong.status, wrong.headers.get('x-xml-issues')], [200, 'errors=1;warnings=1']);
    const missing = await xml(5);
    assert.equal(missing.status, 422);
    assert.deepEqual((await missing.json()).error, { code: 'VALIDATION_ERROR', message: 'The electronic invoice cannot be built: some data of the document are missing or not valid', details: [{ field: 'FatturaElettronicaHeader.CedentePrestatore.DatiAnagrafici.IdFiscaleIVA.IdCodice', issue: 'required' }] });
    assert.equal(missing.headers.get('content-disposition'), null);
  });

  it('is a 404 for what has no electronic invoice, is of another group or outside the perimeter', async () => {
    for (const n of [9, 12, 13, 16, 18, 20, 99]) {
      assert.equal((await xml(n)).status, 404, `${n}`);
    }
  });
});

describe('GET /v1/groups/{groupId}/documents.zip', () => {
  const zip = async (idsText: string, actor = g().sa, headers: Record<string, string> = {}) => world.office.call('GET', `${base()}.zip?ids=${idsText}`, await world.as.tokenOf(actor), undefined, headers);
  const entriesOf = async (reply: Response) => readZip(Buffer.from(await reply.arrayBuffer()));
  const listOf = (...numbers: number[]) => numbers.map((n) => hex(did(n))).join(',');

  it('packs the XML files in the order asked, with a summary of what is not in it, and the same name of two files made different by the id', async () => {
    const reply = await zip(listOf(4, 1, 5, 9, 99, 20), g().sa, { 'accept-encoding': 'gzip' });
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('content-encoding'), reply.headers.get('cache-control')], ['application/zip', null, 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="documents_\d{4}-\d{2}-\d{2}\.zip"$/);
    const entries = await entriesOf(reply);
    assert.deepEqual(entries.map((entry) => entry.name), ['IT01879020517_7.xml', `IT01879020517_7_${hex(did(1))}.xml`, 'riepilogo.txt']);
    assert.ok(entries[0]!.data.toString('utf8').startsWith('<?xml'));
    const summary = entries[2]!.data.toString('utf8');
    assert.ok(summary.startsWith('Documenti richiesti: 6\r\nXML inclusi: 2\r\nNon inclusi: 4\r\n\r\n'));
    assert.ok(summary.includes(`${hex(did(4))}: IT01879020517_7.xml\r\n  - avviso TOTAL `));
    assert.ok(summary.includes(`${hex(did(5))}: XML non costruibile\r\n  - FatturaElettronicaHeader.CedentePrestatore.DatiAnagrafici.IdFiscaleIVA.IdCodice: Dato obbligatorio mancante\r\n`));
    for (const n of [9, 99, 20]) {
      assert.ok(summary.includes(`${hex(did(n))}: non disponibile\r\n`), `${n}`);
    }
    assert.ok(!summary.includes('0d00000000000000000000'.concat('12')));
  });

  it('writes the errors of format of a file in the summary and reads a repeated id once', async () => {
    const entries = await entriesOf(await zip(`${listOf(6)},${listOf(6)}`));
    assert.deepEqual(entries.map((entry) => entry.name), ['IT01879020517_7.xml', 'riepilogo.txt']);
    const summary = entries[1]!.data.toString('utf8');
    assert.ok(summary.startsWith('Documenti richiesti: 1\r\n'));
    assert.ok(summary.includes(`${hex(did(6))}: IT01879020517_7.xml (con 1 errori di formato)\r\n  - errore FISCAL_ID `));
  });

  it('is a 404 when none of the documents is an invoice or a credit note the caller may read, and a 422 for a list that is not valid', async () => {
    for (const idsText of [listOf(9), listOf(99), listOf(20), listOf(9, 12, 99)]) {
      assert.equal((await zip(idsText)).status, 404, idsText);
    }
    assert.equal((await zip(listOf(2), g().pa)).status, 404);
    const many = Array.from({ length: 101 }, (_, index) => hex(did(1000 + index))).join(',');
    for (const idsText of ['', 'abc', `${listOf(1)},`, `,${listOf(1)}`, listOf(1).toUpperCase(), `${listOf(1)};${listOf(3)}`, many, 'a'.repeat(3000)]) {
      const reply = await zip(idsText);
      assert.equal(reply.status, 422, idsText.slice(0, 40));
    }
    assert.equal((await world.office.call('GET', `${base()}.zip`, await world.as.tokenOf(g().sa))).status, 422);
    const exactly = Array.from({ length: 100 }, (_, index) => hex(did(index === 0 ? 1 : 1000 + index))).join(',');
    assert.equal((await zip(exactly)).status, 200);
  });
});

describe('GET /v1/groups/{groupId}/documents.csv', () => {
  const HEADER = 'ID;DATA;ORA;AZIENDA;PUNTO VENDITA;UTENTE;TIPO;NUMERO;CLIENTE;IMPONIBILE;TASSE;SCONTO;TOTALE;;ID PRODOTTO;QUANTITÀ;NOME;PREZZO UNITARIO;PREZZO x QT;SCONTO %;CATEGORIE';
  const csv = async (query: string, actor = g().sa) => {
    const response = await world.office.call('GET', `${base()}.csv?${query}`, await world.as.tokenOf(actor));
    // `Response.text()` drops the byte order mark: it is part of what is checked.
    return { status: response.status, headers: response.headers, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
  };
  /** The cells of a line, as a spreadsheet reads them: `;` separates, a quoted cell may hold the separator and doubled quotation marks. */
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

  it('exports a line for each document and one for each of its products, with the columns of the legacy file and every line as wide as the header', async () => {
    const reply = await csv(`type=invoice&${PERIOD}`);
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control'), reply.headers.get('content-encoding')], ['text/csv; charset=utf-8', 'no-store', reply.headers.get('content-encoding')]);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="documents_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.ok(reply.text.startsWith(`﻿${HEADER}\r\n`));
    const lines = reply.text.slice(1).split('\r\n');
    assert.equal(lines.pop(), '');
    assert.ok(lines.every((line) => cellsOf(line).length === 21), 'every line has the 21 columns');
    assert.deepEqual(lines.slice(1, 4), [
      `${hex(did(4))};27-11-2026;11:15:00;Bar Esempio S.r.l.;;;Fattura;43;Mario Rossi;2,54;0,46;0,00;50,00;;;;;;;;`,
      `;;;;;;;;;;;;;;${hex(productId(1))};2;Caffè espresso;1,00;2,00;0,00;`,
      `;;;;;;;;;;;;;;${hex(productId(2))};1;Cornetto;1,00;1,00;0,00;`,
    ]);
    assert.deepEqual(lines.slice(4, 7), [
      `${hex(did(1))};27-11-2026;11:15:00;Bar Esempio S.r.l.;Bar Centro;Name003 Surname003;Fattura;42;Mario Rossi;2,54;0,46;0,00;3,00;;;;;;;;`,
      `;;;;;;;;;;;;;;${hex(productId(1))};2;Caffè espresso;1,00;2,00;0,00;Bevande`,
      `;;;;;;;;;;;;;;${hex(productId(2))};1;Cornetto;1,00;1,00;0,00;`,
    ]);
    // The document with ids stored as text, a sectional before the number, a place whose name has the separator.
    assert.equal(lines[7], `${hex(did(2))};26-11-2026;10:00:00;Bar Esempio S.r.l.;"Bar; Due";;Fattura;A7;Acme Srl;2,54;0,46;0,00;100,00;;;;;;;;`);
    assert.deepEqual(lines.filter((line) => /^0d/.test(line)).map((line) => line.slice(0, 24)), nums(4, 1, 2, 5, 6));
  });

  it('writes the other types with their name, and keeps a text that could be read as a formula a text', async () => {
    const reply = await csv(`type=delivery&${PERIOD}`);
    const lines = reply.text.slice(1).split('\r\n');
    assert.deepEqual(lines.filter((line) => /^0d/.test(line)).map((line) => cellsOf(line).slice(0, 9).join('|')), [
      `${hex(did(9))}|25-11-2026|11:00:00|Bar Esempio S.r.l.|Bar Centro||DDT|1|Mario Rossi`,
      `${hex(did(10))}|24-11-2026|11:00:00|Bar Esempio S.r.l.|Bar Centro||DDT|2|'=HYPERLINK("http://example.test")`,
      `${hex(did(11))}|24-11-2026|10:00:00|Bar Esempio S.r.l.|Bar Centro||DDT|3|Mario Rossi`,
    ]);
    const products = lines.filter((line) => line.startsWith(';;;;;;;;;;;;;;')).map(cellsOf).map((cells) => cells.slice(14));
    assert.deepEqual(products.slice(2, 5), [
      [hex(productId(1)), '1,5', "'@evil", '3,00', '4,50', '10,00', 'Bevande'],
      [hex(productId(2)), '2', "'-2+3", '1,00', '2,00', '0,00', ''],
      [hex(productId(4)), '1', 'Only english', '2,00', '2,00', '0,00', ''],
    ]);
    assert.ok(lines.every((line) => line === '' || cellsOf(line).length === 21));
    for (const [type, name] of [['credit-note', 'Nota di credito'], ['estimate', 'Preventivo'], ['customer-order', 'Ordine cliente'], ['order', 'Ordine fornitore']] as const) {
      assert.equal(cellsOf((await csv(`type=${type}&${PERIOD}`)).text.split('\r\n')[1]!)[6], name);
    }
  });

  it('applies the filters of the table, and exports the header alone when nothing matches', async () => {
    const ofIds = async (query: string) => [...(await csv(query)).text.matchAll(/^(0d[0-9a-f]{22});/gm)].map((match) => match[1]);
    assert.deepEqual(await ofIds(`type=invoice&${PERIOD}&q=acme`), nums(2));
    assert.deepEqual(await ofIds(`type=invoice&${PERIOD}&sendState=error`), nums(4, 2));
    assert.deepEqual(await ofIds(`type=invoice&contactId=${hex(contactA)}&placeId=${hex(p1)}&totalMax=3`), nums(1, 5));
    assert.deepEqual(await ofIds(`type=customer-order&${PERIOD}&orderStatus=5`), nums(14));
    const empty = await csv(`type=invoice&${PERIOD}&q=nobody`);
    assert.equal(empty.text, `﻿${HEADER}\r\n`);
  });

  it('refuses the filters and the periods of the table the same way, and what is not for the type of the request', async () => {
    for (const query of [`${PERIOD}`, `type=invoice`, `type=delivery&${PERIOD}&sendStatus=sent`, `type=invoice&${PERIOD}&limit=5`, `type=invoice&${PERIOD}&cursor=abc`, 'type=invoice&from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z']) {
      assert.equal((await csv(query)).status, 422, query);
    }
  });

  it('has a rate limit of its own per user, shared with the download of the XML files, and counts every request', async () => {
    const query = `type=invoice&${PERIOD}&q=nobody`;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((await csv(query)).status, 200);
    }
    const refused = await world.office.call('GET', `${base()}.csv?${query}`, await world.as.tokenOf(g().sa));
    assert.deepEqual([refused.status, refused.headers.get('retry-after') === null], [429, false]);
    assert.equal((await world.office.call('GET', `${base()}.zip?ids=${hex(did(1))}`, await world.as.tokenOf(g().sa))).status, 429);
    // Another user has his own count, and the table is not limited by it.
    assert.equal((await csv(query, psa())).status, 200);
    assert.equal((await list(g().sa, `type=invoice&${PERIOD}`)).status, 200);
  });
});

describe('GET /v1/groups/{groupId}/documents.xlsx', () => {
  const csv = async (query: string, actor = g().sa) => {
    const response = await world.office.call('GET', `${base()}.csv?${query}`, await world.as.tokenOf(actor));
    return { status: response.status, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
  };
  const xlsx = async (query: string, actor = g().sa) => {
    const response = await world.office.call('GET', `${base()}.xlsx?${query}`, await world.as.tokenOf(actor));
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, rows: response.status === 200 ? sheetsOf(bytes, ['Documenti'])['Documenti']! : [] };
  };
  /** The cells of a line of a CSV (the quoted ones read back). */
  const cellsOf = (line: string): string[] => [...line.matchAll(/("(?:[^"]|"")*"|[^;]*)(;|$)/g)].slice(0, -1).map((match) => (match[1]!.startsWith('"') ? match[1]!.slice(1, -1).replaceAll('""', '"') : match[1]!));
  /** The columns of the amounts and of the quantity: numbers in the worksheet, a decimal comma in the CSV. */
  const NUMERIC = new Set([9, 10, 11, 12, 15, 17, 18, 19]);

  it('is the same table of the CSV, a row for each line, with the amounts and the quantities as numbers', async () => {
    const reply = await xlsx(`type=invoice&${PERIOD}`);
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control')], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="documents_\d{4}-\d{2}-\d{2}\.xlsx"$/);
    const lines = (await csv(`type=invoice&${PERIOD}`)).text.slice(1).split('\r\n');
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
    assert.deepEqual(reply.rows[1]!.slice(0, 13), [hex(did(4)), '27-11-2026', '11:15:00', 'Bar Esempio S.r.l.', null, null, 'Fattura', '43', 'Mario Rossi', 2.54, 0.46, 0, 50].map((cell) => cell ?? null));
    assert.deepEqual(reply.rows[2]!.slice(14), [hex(productId(1)), 2, 'Caffè espresso', 1, 2, 0]);
  });

  it('writes the other types with their name, neutralises a text a spreadsheet would run, and exports the header alone when nothing matches', async () => {
    const reply = await xlsx(`type=delivery&${PERIOD}`);
    assert.deepEqual(reply.rows.filter((row) => /^0d/.test(String(row[0]))).map((row) => [row[6], row[7], row[8]]), [['DDT', '1', 'Mario Rossi'], ['DDT', '2', `'=HYPERLINK("http://example.test")`], ['DDT', '3', 'Mario Rossi']]);
    assert.deepEqual(reply.rows.filter((row) => row[0] === null && row[16] !== null).map((row) => row[16]).slice(2, 5), ['\'@evil', "'-2+3", 'Only english']);
    const empty = await xlsx(`type=invoice&${PERIOD}&q=nobody`);
    assert.deepEqual([empty.status, empty.rows.length], [200, 1]);
    const ofIds = async (query: string) => (await xlsx(query)).rows.filter((row) => /^0d/.test(String(row[0]))).map((row) => row[0]);
    assert.deepEqual(await ofIds(`type=invoice&${PERIOD}&sendState=error`), nums(4, 2));
  });

  it('keeps the groups apart, applies the perimeter of the role and refuses what the CSV refuses', async () => {
    assert.equal((await xlsx(`type=invoice&${PERIOD}`, g(1).sa)).status, 404);
    assert.equal((await world.office.call('GET', `${base()}.xlsx?type=invoice&${PERIOD}`, undefined)).status, 401);
    const blind = await as('PA', { groupId: g().groupId, companyId: c1, placeId: p1, placesId: [p1] }, { documents: { r: false, w: false } });
    assert.equal((await xlsx(`type=invoice&${PERIOD}`, blind)).status, 403);
    const own = await as('PA', { groupId: g().groupId, companyId: c1, placeId: p1, placesId: [p1] });
    assert.equal((await xlsx(`type=invoice&${PERIOD}`, own)).rows.filter((row) => /^0d/.test(String(row[0]))).length > 0, true);
    for (const query of [`${PERIOD}`, `type=invoice`, `type=delivery&${PERIOD}&sendStatus=sent`, `type=invoice&${PERIOD}&limit=5`, `type=invoice&${PERIOD}&cursor=abc`, 'type=invoice&from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z']) {
      assert.equal((await xlsx(query)).status, 422, query);
    }
  });

  it('shares the rate limit of the exports with the CSV and the download of the XML files, per user', async () => {
    const query = `type=invoice&${PERIOD}&q=nobody`;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((attempt % 2 === 0 ? await xlsx(query) : await csv(query)).status, 200);
    }
    const refused = await xlsx(query);
    assert.deepEqual([refused.status, refused.headers.get('retry-after') === null], [429, false]);
    assert.equal((await csv(query)).status, 429);
    assert.equal((await world.office.call('GET', `${base()}.zip?ids=${hex(did(1))}`, await world.as.tokenOf(g().sa))).status, 429);
    assert.equal((await xlsx(query, psa())).status, 200);
  });
});

describe('documents: the absent queue', () => {
  it('reads as no errors when the legacy queue database does not exist', async () => {
    await ctx.client.db(`${ctx.prefix}development_queue`).dropDatabase();
    assert.deepEqual(await idsOf(g().sa, `type=invoice&${PERIOD}&sendState=error`), nums(2));
    assert.deepEqual((await list(g().sa, `type=invoice&${PERIOD}`)).body.data.map((row: { flags: { queueError: boolean } }) => row.flags.queueError), [false, false, false, false, false]);
    assert.equal((await call(g().sa, 'GET', `${base()}/${hex(did(4))}`)).body.data.send.lastError, null);
  });
});
