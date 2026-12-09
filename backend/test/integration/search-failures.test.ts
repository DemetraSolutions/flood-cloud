import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError } from 'mongodb';
import { createSearchController } from '../../src/modules/search/search.controller.ts';
import { createSearchRoutes } from '../../src/modules/search/search.routes.ts';
import type { SearchService } from '../../src/modules/search/search.service.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { startApp, testConfig } from '../helpers/app.ts';
import type { TestServer } from '../helpers/app.ts';
import { TEST_USER_HEADER, isolationGroupAccess, seedIsolationCluster, testAuthenticator } from '../helpers/isolation.ts';
import type { IsolationCluster } from '../helpers/isolation.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';

let ctx: TestDatabases;
let cluster: IsolationCluster;
let app: TestServer;
let behaviour: () => Promise<unknown>;

before(async () => {
  ctx = await openTestDatabases();
  cluster = await seedIsolationCluster(ctx.databases);
  const service: SearchService = {
    searchGroup: async () => (await behaviour()) as never,
    searchAll: async () => (await behaviour()) as never,
  };
  app = await startApp({
    routes: { v1: createSearchRoutes(createSearchController(service), createRateLimitRules(testConfig())) },
    authenticate: { v1: testAuthenticator(ctx.databases) },
    groupAccess: isolationGroupAccess(ctx.databases),
  });
});
after(async () => {
  await app.close();
  await ctx.cleanup();
});

const get = (path: string) => fetch(`${app.baseUrl}/v1${path}`, { headers: { [TEST_USER_HEADER]: cluster.psa.toHexString() } });

describe('global search: the answer of the HTTP layer', () => {
  it('sends the partial types the service reports, with no-store', async () => {
    behaviour = async () => ({ sections: [], partial: ['contacts'] });
    const response = await get(`/groups/${cluster.groups[0]!.groupId.toHexString()}/search?q=ab`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { data: { sections: [], partial: ['contacts'] } });
    behaviour = async () => ({ sections: [], partial: [] });
    assert.equal((await get('/search?q=ab')).status, 200);
  });

  it('answers a 500 envelope without any detail when the service fails with something else than the time limit', async () => {
    behaviour = async () => {
      throw new MongoServerError({ message: 'connection to db.internal.example failed', code: 13 });
    };
    for (const path of [`/groups/${cluster.groups[0]!.groupId.toHexString()}/search?q=SEARCHEDTEXT`, '/search?q=SEARCHEDTEXT']) {
      const response = await get(path);
      const text = await response.text();
      assert.equal(response.status, 500);
      assert.equal(text.includes('SEARCHEDTEXT'), false);
      assert.equal(JSON.parse(text).error.code, 'INTERNAL_ERROR');
      assert.equal(text.includes('db.internal.example'), false);
    }
  });
});
