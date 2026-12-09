import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MIN_CUSTOMERS, MIN_RATE_COHORT, ROUND_AMOUNTS_TO, TOP_GROUP } from '../../../stats-service/src/crm/anonymity.ts';
import { HISTORY_FLOOR } from '../../../stats-service/src/crm/scan.ts';
import { CRM_PATHS } from '../../../stats-service/src/crm/paths.ts';
import { MAX_TREND_SEGMENTS, MAX_TREND_TAGS, TRENDS_MONTHS as SERVICE_MONTHS, TRENDS_SECTIONS as SERVICE_SECTIONS } from '../../../stats-service/src/crm/trends-schema.ts';
import { TRENDS_MONTHS, TRENDS_SECTIONS } from '../../src/modules/crm/crm.trends.ts';
import { TRENDS_MAX_SEGMENTS, TRENDS_MAX_TAGS } from '../../src/modules/crm/crm.trends.sets.ts';
import { TRENDS_AMOUNT_STEP, TRENDS_HISTORY_FLOOR, TRENDS_MIN_CUSTOMERS, TRENDS_MIN_RATE_COHORT, TRENDS_TOP_GROUP } from '../../src/modules/crm/crm.trends.output.ts';
import { CRM_CALLS, CRM_RESOURCES, crmCallPathsOf, crmPathsOf } from '../../src/modules/crm/crm.resources.ts';
import type { CrmExportResource } from '../../src/modules/crm/crm.resources.ts';

/** The resources that have an export route on the backend. */
const EXPORTED: readonly CrmExportResource[] = ['customers', 'overview', 'birthdays'];

describe('the contract between the CRM paths of the backend and the routes the statistics service registers', () => {
  const registered = new Set<string>(Object.values(CRM_PATHS));

  it('registers on the service every path the backend calls: the stream of each resource and the streamed export of each exported one', () => {
    for (const resource of CRM_RESOURCES) {
      assert.ok(registered.has(crmPathsOf(resource).stream), `the service has no ${crmPathsOf(resource).stream}`);
    }
    for (const resource of EXPORTED) {
      assert.ok(registered.has(crmPathsOf(resource).exportStream), `the service has no ${crmPathsOf(resource).exportStream}`);
    }
  });

  it('registers on the service every path the backend calls for the tags: the eligibility check and the streams of the two previews, for every call of the CRM that is not a resource', () => {
    for (const call of CRM_CALLS) {
      const paths = crmCallPathsOf(call);
      assert.ok(registered.has(paths.stream), `the service has no ${paths.stream}`);
      assert.ok(registered.has(paths.plain), `the service has no ${paths.plain}`);
    }
    assert.equal(crmCallPathsOf('eligibility').stream, crmCallPathsOf('eligibility').plain, 'the eligibility has no stream');
    assert.equal(crmCallPathsOf('tags/preview').stream, `${crmCallPathsOf('tags/preview').plain}/stream`);
  });

  it('has no CRM route on the service that the backend does not know, apart from the plain (not streamed) variants, which the backend never calls', () => {
    const called = new Set<string>([...CRM_RESOURCES.map((resource) => crmPathsOf(resource).stream), ...EXPORTED.map((resource) => crmPathsOf(resource).exportStream), ...CRM_CALLS.map((call) => crmCallPathsOf(call).stream)]);
    const unknown = [...registered].filter((path) => !called.has(path) && !called.has(`${path}/stream`) && !called.has(path.replace(/\/export$/, '/export/stream')));
    assert.deepEqual(unknown, []);
  });
});

describe('the catalog of the conditions, shared with the statistics service', () => {
  const blockOf = async (file: URL): Promise<string> => {
    const text = await readFile(file, 'utf8');
    const begin = text.indexOf('// BEGIN CATALOG DATA');
    const end = text.indexOf('// END CATALOG DATA');
    assert.ok(begin >= 0 && end > begin, 'the markers of the shared block are there');
    return text.slice(begin, end);
  };

  it('is the same block, byte for byte, in the backend and in the statistics service', async () => {
    const backend = await blockOf(new URL('../../src/modules/crm/crm.catalog.ts', import.meta.url));
    const service = await blockOf(new URL('../../../stats-service/src/crm/catalog.ts', import.meta.url));
    assert.equal(backend, service);
  });
});

describe('the contract of the trends with the statistics service', () => {
  it('asks the sections, the lengths and the number of definitions the service answers to', () => {
    assert.deepEqual([...TRENDS_SECTIONS], [...SERVICE_SECTIONS]);
    assert.deepEqual([...TRENDS_MONTHS], [...SERVICE_MONTHS]);
    assert.deepEqual([TRENDS_MAX_TAGS, TRENDS_MAX_SEGMENTS], [MAX_TREND_TAGS, MAX_TREND_SEGMENTS]);
  });

  it('checks the answer with the very thresholds of the protection of the service', () => {
    assert.deepEqual([TRENDS_MIN_CUSTOMERS, TRENDS_AMOUNT_STEP, TRENDS_MIN_RATE_COHORT, TRENDS_TOP_GROUP], [MIN_CUSTOMERS, ROUND_AMOUNTS_TO, MIN_RATE_COHORT, TOP_GROUP]);
    assert.equal(TRENDS_HISTORY_FLOOR, HISTORY_FLOOR);
  });
});
