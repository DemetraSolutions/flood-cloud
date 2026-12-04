import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';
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
        parseQueryRequest({ ...body, queries: request.queries } as Record<string, unknown>);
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
