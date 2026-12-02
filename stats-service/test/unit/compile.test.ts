import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { DIMENSION_NAMES, DIMENSIONS, MEASURE_NAMES, MEASURES } from '../../src/semantic/catalog.ts';
import type { DimensionContext, DimensionName, MeasureName } from '../../src/semantic/catalog.ts';
import { compileDocumentPipeline, compilePipeline, documentPerimeterMatch, perimeterMatch } from '../../src/semantic/compile.ts';
import type { CompiledQuery } from '../../src/semantic/compile.ts';
import { DOCUMENT_PROJECTION, SALE_PROJECTION, documentNormalizationStages, normalizationStages, perPlace, splitBillStages } from '../../src/semantic/normalize.ts';
import type { PlaceCalendar } from '../../src/semantic/scope.ts';

const calendar = (id: string, start: string | null, end: string | null, extra: Partial<PlaceCalendar> = {}): PlaceCalendar => ({
  id: id.repeat(24),
  name: null,
  companyId: null,
  timezone: 'Europe/Rome',
  dayStart: '05:00',
  dayStartMinutes: 300,
  dayStartSource: 'place',
  days: { from: '2026-05-04', to: '2026-05-05' },
  paymentTypes: [],
  interval: start === null || end === null ? null : { start: new Date(start), end: new Date(end) },
  ...extra,
});

const context: DimensionContext = { lang: 'it', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } };

const query = (overrides: Partial<CompiledQuery> = {}): CompiledQuery => ({ id: 'q', measures: ['revenue'], dimensions: [], limit: 1000, ...overrides });

test('the $match of the perimeter: one clause per interval, both id forms, the fiscal filter outside UM only', () => {
  const sameA = calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z');
  const sameB = calendar('2', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z');
  const other = calendar('3', '2026-05-04T07:00:00Z', '2026-05-06T07:00:00Z');
  const skipped = calendar('4', null, null);
  const { $match } = perimeterMatch([sameA, sameB, other, skipped], false) as { $match: Document };
  assert.equal($match['$or'].length, 2);
  const [first, second] = $match['$or'] as Array<{ placeId: { $in: unknown[] }; date: { $gte: Date; $lt: Date } }>;
  assert.equal(first?.placeId.$in.length, 4);
  assert.ok(first?.placeId.$in[0] instanceof ObjectId);
  assert.equal(first?.placeId.$in[1], '1'.repeat(24));
  assert.equal(second?.placeId.$in.length, 2);
  assert.deepEqual([first?.date.$gte.toISOString(), first?.date.$lt.toISOString()], ['2026-05-04T03:00:00.000Z', '2026-05-06T03:00:00.000Z']);
  assert.deepEqual($match['sType'], { $in: [false, null] });
  const um = (perimeterMatch([sameA], true) as { $match: Document }).$match;
  assert.equal(Object.hasOwn(um, 'sType'), false);
});

test('the pipeline starts with the $match, then an allowlist projection, and ends with one $facet branch per query', () => {
  const pipeline = compilePipeline({
    calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z')],
    um: false,
    context,
    queries: [query({ id: 'a' }), query({ id: 'b', measures: ['lineRevenue'], dimensions: ['product'] })],
  });
  assert.ok('$match' in (pipeline[0] as Document));
  assert.deepEqual(pipeline[1], { $project: { ...SALE_PROJECTION } });
  const facet = (pipeline.at(-1) as { $facet: Record<string, Document[]> }).$facet;
  assert.deepEqual(Object.keys(facet), ['a', 'b']);
  // every branch ends with the raw additive sums of its groups: no finalize, no order, no limit, no totals (merge.ts does them after the slices)
  for (const stages of Object.values(facet)) {
    assert.ok('$group' in (stages.at(-1) as Document));
    assert.ok(!JSON.stringify(stages).includes('$topN') && !JSON.stringify(stages).includes('$round') && !JSON.stringify(stages).includes('$project'));
  }
  const raw = (facet['b'] as Document[]).at(-1) as { $group: Document };
  assert.deepEqual(Object.keys(raw.$group), ['_id', 'l_product', 'x_productCode', 'x_productName', 'a_lineRevenue']);
  assert.deepEqual(Object.keys((facet['a'] as Document[]).at(-1)?.['$group'] as Document), ['_id', 'a_revenue']);
  assert.equal(((facet['a'] as Document[]).at(-1) as { $group: Document }).$group['_id'], null);
});

test('the projection never lets credentials, device settings or the loyalty card through', () => {
  const keys = Object.keys(SALE_PROJECTION);
  assert.ok(!keys.includes('device.settings') && !keys.includes('device'));
  assert.ok(keys.filter((key) => key.startsWith('device')).every((key) => key === 'device.settings.id' || key === 'device.settings.name'));
  assert.ok(!keys.some((key) => key.startsWith('fidelityCard')));
  assert.ok(!keys.includes('customer'));
  assert.ok(keys.filter((key) => key.startsWith('customer')).every((key) => ['customer._id', 'customer.companyName', 'customer.name', 'customer.surname'].includes(key)));
  assert.ok(Object.values(SALE_PROJECTION).every((value) => value === 1));
  // and no stage of any pipeline can run code or read the whole document
  const all = JSON.stringify(
    compilePipeline({
      calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z'), calendar('2', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z', { timezone: 'America/New_York', dayStartMinutes: 180 })],
      um: true,
      context,
      queries: [query({ measures: ['lineRevenue'], dimensions: ['product', 'day'] })],
    }),
  );
  for (const forbidden of ['$where', '$function', '$accumulator', '$out', '$merge', '$graphLookup']) {
    assert.ok(!all.includes(`"${forbidden}"`), forbidden);
  }
  // the only join is the parent of a split bill, on the sales, reading the allowlisted line fields and three amounts
  assert.equal(all.split('"$lookup"').length - 1, 1);
  // and the only second read is the one of the parts of split bills, on the sales, behind the same perimeter
  assert.equal(all.split('"$unionWith"').length - 1, 1);
  assert.ok(all.includes('"coll":"sales"'));
  const [lookup] = splitBillStages() as [{ $lookup: { from: string; pipeline: Array<Record<string, unknown>> } }];
  assert.equal(lookup.$lookup.from, 'sales');
  const parentFields = Object.keys(lookup.$lookup.pipeline.at(-1)?.['$project'] as Record<string, unknown>);
  assert.ok(parentFields.every((key) => key === '_id' || key === 'finalTotalCheckout' || key === 'adjustmentType' || key === 'discountValue' || (key.startsWith('products.') && key in SALE_PROJECTION)));
  assert.ok(!all.includes('fidelityCard'));
  assert.ok(!all.includes('"device.settings"') && !all.includes('"customer"'));
});

test('perPlace: a constant when the places agree, a $switch grouped by value otherwise', () => {
  const places = [
    { id: '1'.repeat(24), timezone: 'Europe/Rome', startMinutes: 300 },
    { id: '2'.repeat(24), timezone: 'Europe/Rome', startMinutes: 300 },
  ];
  assert.deepEqual(perPlace(places, (place) => place.timezone), { $literal: 'Europe/Rome' });
  const mixed = [...places, { id: '3'.repeat(24), timezone: 'America/New_York', startMinutes: 180 }];
  assert.deepEqual(perPlace(mixed, (place) => place.timezone), {
    $switch: {
      branches: [
        { case: { $in: ['$_pid', ['1'.repeat(24), '2'.repeat(24)]] }, then: { $literal: 'Europe/Rome' } },
        { case: { $in: ['$_pid', ['3'.repeat(24)]] }, then: { $literal: 'America/New_York' } },
      ],
      default: { $literal: 'Europe/Rome' },
    },
  });
  assert.deepEqual(perPlace(mixed, (place) => place.startMinutes), {
    $switch: {
      branches: [
        { case: { $in: ['$_pid', ['1'.repeat(24), '2'.repeat(24)]] }, then: { $literal: 300 } },
        { case: { $in: ['$_pid', ['3'.repeat(24)]] }, then: { $literal: 180 } },
      ],
      default: { $literal: 300 },
    },
  });
  assert.ok(normalizationStages(places).length > 5);
});

test('branches: the population of the sales, the expansions and the order', () => {
  const stagesOf = (q: CompiledQuery, ctx: DimensionContext = context): Document[] => {
    const facet = (compilePipeline({ calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z')], um: false, context: ctx, queries: [q] }).at(-1) as { $facet: Record<string, Document[]> }).$facet;
    return facet['q'] as Document[];
  };
  assert.deepEqual(stagesOf(query())[0], { $match: { _normal: true } });
  assert.deepEqual(stagesOf(query({ measures: ['canceledAmount'] }))[0], { $match: { _canceled: true } });
  assert.ok(!('$match' in (stagesOf(query({ measures: ['canceledAmount', 'revenue'] }))[0] as Document)));
  assert.deepEqual(stagesOf(query({ measures: ['lineRevenue'] })).slice(0, 3), [{ $match: { _normal: true } }, { $unwind: '$_lines' }, { $match: { '_lines.excl': false } }]);
  assert.ok(stagesOf(query({ measures: ['paymentAmount'], dimensions: ['paymentChannel'] })).some((stage) => '$unwind' in stage && stage['$unwind'] === '$_pc'));
  assert.ok(stagesOf(query({ measures: ['specificPaymentAmount'], dimensions: ['specificPayment'] })).some((stage) => '$unwind' in stage && stage['$unwind'] === '$_sp'));
  // invoices: the method dimension unwinds the entries plainly (an invoice is one row per method), the per-entry measures alone keep the index so `invoiceCount` counts each invoice once
  const unwinds = (q: CompiledQuery): unknown[] => stagesOf(q).filter((stage) => '$unwind' in stage).map((stage) => stage['$unwind']);
  assert.deepEqual(unwinds(query({ measures: ['invoicePaymentAmount'], dimensions: ['invoicePaymentMethod'] })), ['$_pe']);
  const indexed = { path: '$_pe', includeArrayIndex: '_pi', preserveNullAndEmptyArrays: true };
  assert.deepEqual(unwinds(query({ measures: ['invoiceCount', 'invoicePaymentAmount'], dimensions: ['invoiceType'] })), [indexed]);
  assert.deepEqual(unwinds(query({ measures: ['invoiceCount'], dimensions: ['invoiceType'] })), []);
  const category = stagesOf(query({ measures: ['lineRevenue'], dimensions: ['category'] }));
  assert.ok(category.some((stage) => '$unwind' in stage && typeof stage['$unwind'] === 'object' && stage['$unwind'].includeArrayIndex === '_cl'));
  // the order, the limit and the others row are not in the pipeline any more
  assert.ok(!JSON.stringify(stagesOf(query({ dimensions: ['hour'], sort: { measure: 'revenue', direction: 'asc' }, limit: 5 }))).includes('_sk'));
});

test('every dimension and every measure of the catalog compiles, and the first field of a dimension is its name', () => {
  const rich: DimensionContext = {
    lang: 'en',
    timeSlots: [
      { start: 9, end: 12 },
      { start: 22, end: 2 },
      { start: 20, end: 23 },
    ],
    categories: { foodIds: ['a'.repeat(24)], beverageIds: ['b'.repeat(24)], tgmIds: { tobacco: ['c'.repeat(24)], games: ['d'.repeat(24)] } },
  };
  for (const name of DIMENSION_NAMES) {
    const definition = DIMENSIONS[name];
    assert.equal(Object.keys(definition.fields(rich))[0], name);
    const measure: MeasureName = definition.level === 'line' ? 'lineRevenue' : definition.level === 'win' ? 'winsAmount' : definition.level === 'document' ? 'invoicePaymentAmount' : name === 'paymentChannel' ? 'paymentAmount' : name === 'specificPayment' ? 'specificPaymentAmount' : 'salesCount';
    const pipeline = compilePipeline({ calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z')], um: false, context: rich, queries: [query({ measures: [measure], dimensions: [name as DimensionName] })] });
    assert.ok(JSON.stringify(pipeline).length > 100);
  }
  for (const name of MEASURE_NAMES) {
    const definition = MEASURES[name];
    assert.ok(definition.accumulators.length > 0);
  }
  const slots = DIMENSIONS.timeSlot.fields(rich)['timeSlot'] as { $switch: { branches: Array<{ then: string }> } };
  assert.deepEqual(slots.$switch.branches.map((branch) => branch.then), ['09:00-13:00', '22:00-03:00', '20:00-24:00']);
  // a group without slots uses the four of six hours
  const defaults = DIMENSIONS.timeSlot.fields(context)['timeSlot'] as { $switch: { branches: Array<{ then: string }> } };
  assert.deepEqual(defaults.$switch.branches.map((branch) => branch.then), ['00:00-06:00', '06:00-12:00', '12:00-18:00', '18:00-24:00']);
});

test('the $match of the documents: one clause per interval with the types, both id forms, no fiscal flag to filter on', () => {
  const sameA = calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z');
  const sameB = calendar('2', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z');
  const other = calendar('3', '2026-05-04T07:00:00Z', '2026-05-06T07:00:00Z');
  const { $match } = documentPerimeterMatch([sameA, sameB, other, calendar('4', null, null)], ['credit-note']) as { $match: { $or: Array<{ type: { $in: string[] }; placeId: { $in: unknown[] }; date: { $gte: Date; $lt: Date } }> } };
  assert.deepEqual(Object.keys($match), ['$or']);
  assert.equal($match.$or.length, 2);
  assert.deepEqual($match.$or.map((clause) => clause.type), [{ $in: ['credit-note'] }, { $in: ['credit-note'] }]);
  const [first] = $match.$or;
  assert.equal(first?.placeId.$in.length, 4);
  assert.ok(first?.placeId.$in[0] instanceof ObjectId);
  assert.equal(first?.placeId.$in[1], '1'.repeat(24));
  assert.deepEqual([first?.date.$gte.toISOString(), first?.date.$lt.toISOString()], ['2026-05-04T03:00:00.000Z', '2026-05-06T03:00:00.000Z']);
});

test('the pipeline of the documents: match with only the types the measures need, allowlist projection, normalization, one branch per query', () => {
  const build = (queries: CompiledQuery[]): Document[] => compileDocumentPipeline({ calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z')], queries });
  const typesOf = (pipeline: Document[]): string[] => ((pipeline[0] as { $match: { $or: Array<{ type: { $in: string[] } }> } }).$match.$or[0] as { type: { $in: string[] } }).type.$in;
  assert.deepEqual(typesOf(build([query({ measures: ['creditNotesAmount'] })])), ['credit-note']);
  assert.deepEqual(typesOf(build([query({ measures: ['deferredInvoicesCount'] })])), ['invoice']);
  const both = build([query({ id: 'a', measures: ['creditNotesAmount', 'deferredInvoicesAmount'], dimensions: ['place'] }), query({ id: 'b', measures: ['creditNotesCount'], dimensions: ['day'] })]);
  assert.deepEqual(typesOf(both), ['credit-note', 'invoice']);
  assert.deepEqual(both[1], { $project: { ...DOCUMENT_PROJECTION } });
  const facet = (both.at(-1) as { $facet: Record<string, Document[]> }).$facet;
  assert.deepEqual(Object.keys(facet), ['a', 'b']);
  // a document has no population to narrow: the branch keeps the types of its own measures, then groups (a query never gets a row of a type it did not ask for)
  assert.deepEqual(facet['a']?.[0], { $match: { type: { $in: ['credit-note', 'invoice'] } } });
  assert.deepEqual(facet['b']?.[0], { $match: { type: { $in: ['credit-note'] } } });
  assert.ok('$group' in (facet['a']?.[1] as Document));
  for (const stages of Object.values(facet)) {
    assert.ok('$group' in (stages.at(-1) as Document));
  }
  const keys = Object.keys(DOCUMENT_PROJECTION);
  // of the XML ONLY the method and the amount of each payment
  assert.deepEqual(keys, [
    'type',
    'placeId',
    'companyId',
    'date',
    'total',
    'fattura_elettronica.tipo',
    'XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.ModalitaPagamento',
    'XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.ImportoPagamento',
  ]);
  assert.ok(!keys.includes('XML') && !keys.includes('counterpart') && !keys.includes('company') && !keys.includes('records'));
  const all = JSON.stringify(both);
  for (const forbidden of ['$where', '$function', '$accumulator', '$out', '$merge', '$lookup', '$unionWith', '$graphLookup']) {
    assert.ok(!all.includes(`"${forbidden}"`), forbidden);
  }
  assert.ok(documentNormalizationStages([{ id: '1'.repeat(24), timezone: 'Europe/Rome', startMinutes: 300 }]).length >= 5);
});
