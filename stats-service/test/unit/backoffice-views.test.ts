import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { VIEWS } from '../../src/views/registry.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import { HAS_BACKOFFICE, loadPageRequests } from '../helpers/backoffice-views.ts';

// The questions the backoffice pages ask are read from its sources and validated like the server does, so a page can never ship a query this service refuses (422).
test('every query of the backoffice statistics pages passes the validation, with each body the page sends', { skip: !HAS_BACKOFFICE && 'the backoffice sources are not next to this service' }, async () => {
  const { queries: requests } = await loadPageRequests();
  // guards against a loader that finds nothing: the pages of the backoffice (sales, payments, customers, time slots, dashboard, TGM, categories, operators, devices, channels, compare)
  assert.ok(requests.length >= 30, `only ${String(requests.length)} requests found`);
  const refused: string[] = [];
  for (const request of requests) {
    assert.ok(request.queries.length > 0, request.source);
    for (const body of request.bodies) {
      try {
        parseQueryRequest({ ...body, queries: request.queries } as Record<string, unknown>, { customerData: 'full' });
      } catch (error) {
        refused.push(`${request.source} ${JSON.stringify(body)}: ${JSON.stringify((error as { details?: unknown }).details)}`);
      }
    }
  }
  assert.deepEqual(refused, []);
});

// The pages that read a named view send the view, its parameters and the perimeter: each body passes the validation of the views.
test('every named view of the backoffice statistics pages passes the validation of the views, with each body the page sends', { skip: !HAS_BACKOFFICE && 'the backoffice sources are not next to this service' }, async () => {
  const { views } = await loadPageRequests();
  // ABC by each measure, margins, growth and the waterfalls of the comparison
  assert.ok(views.length >= 5, `only ${String(views.length)} views found`);
  const refused: string[] = [];
  for (const request of views) {
    for (const body of request.bodies) {
      try {
        parseViewRequest(body);
      } catch (error) {
        refused.push(`${request.source} ${JSON.stringify(body)}: ${JSON.stringify((error as { details?: unknown }).details)}`);
      }
    }
  }
  assert.deepEqual(refused, []);
});

/** The page tabs a view replaces: the tab, the view, its parameters and the grains the tab offers (`day` is the page as it is). */
const REPLACED = [
  // (the operators attention has no tables: its page sends the view alone, nothing to compare here)
  { source: 'time-slots.heatmap', view: 'weekdayHourHeat' },
  { source: 'time-slots.hours', view: 'placeHours' },
  { source: 'payments.methods', view: 'shareSeries', params: { mix: 'payments' }, grains: true },
  { source: 'channels.mix', view: 'shareSeries', params: { mix: 'orderChannels' }, grains: true },
  { source: 'sales.daily', view: 'salesByDay' },
  { source: 'tgm.wins', view: 'gamesBalance' },
  { source: 'tgm.trend', view: 'tgmTrend', grains: true },
] as const;

/** The page with its series by day read at another grain, as the backoffice does (`viewWithGrain`). */
const withGrain = (queries: readonly unknown[], grain: string): unknown[] =>
  queries.map((query) => {
    const one = query as { dimensions?: string[] };
    return one.dimensions?.includes('day') ? { ...one, dimensions: one.dimensions.map((dimension) => (dimension === 'day' ? grain : dimension)) } : one;
  });

// The queries a view sends for the tables of its page are the ones the page sends today, so the page can swap its queries for the view without changing a number.
test('the tables of every view that replaces a tab are the queries of the tab, at every grain', { skip: !HAS_BACKOFFICE && 'the backoffice sources are not next to this service' }, async () => {
  const { queries: pages } = await loadPageRequests();
  for (const one of REPLACED) {
    const page = pages.find((request) => request.source === one.source);
    assert.ok(page !== undefined, one.source);
    const definition = VIEWS.find((view) => view.id === one.view);
    assert.ok(definition !== undefined && definition.sides === 'one', one.view);
    const grains = 'grains' in one ? ['day', 'week', 'month'] : ['day'];
    for (const grain of grains) {
      const expected: unknown = grain === 'day' ? page.queries : withGrain(page.queries, grain);
      const params = { ...('params' in one ? one.params : {}), ...(grain === 'day' ? {} : { grain }) };
      const parsed = parseViewRequest({ view: one.view, from: '2026-05-01', to: '2026-05-31', params, ...(definition.tables ? { tables: true } : {}) });
      assert.equal(parsed.sides, 'one');
      const ours: unknown = definition.queries(parsed.params as never, true);
      assert.deepEqual(ours, expected, `${one.source} ${grain}`);
    }
  }
});

// The bodies a page would send to the new views are accepted by the validation.
test('the bodies of the new views pass the validation, with and without reference and tables', () => {
  const day = { from: '2026-05-01', to: '2026-05-31' };
  for (const view of ['operatorAttention', 'weekdayHourHeat', 'placeHours', 'shareSeries', 'salesByDay', 'gamesBalance', 'tgmTrend']) {
    const definition = VIEWS.find((one) => one.id === view);
    assert.ok(definition !== undefined && definition.sides === 'one');
    parseViewRequest({ view, ...day });
    parseViewRequest({ view, period: 'thisMonth' });
    if (definition.reference === 'optional') {
      parseViewRequest({ view, ...day, reference: 'previousYear' });
    }
    if (definition.tables) {
      parseViewRequest({ view, ...day, tables: true, reference: 'previous' });
    }
  }
});
