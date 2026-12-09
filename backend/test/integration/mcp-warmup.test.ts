import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBackofficeModules } from '../../src/composition.ts';
import { startFakeStats } from '../helpers/fake-stats.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger, testConfig } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';

/** The composition of the backoffice over throw-away databases and, when asked, a fake statistics service. */
async function compose(statsUp: boolean, reply?: object) {
  const ctx = await openTestDatabases();
  const fake = await startFakeStats();
  if (reply !== undefined) {
    fake.reply(reply as never);
  }
  const logs = memoryLogger();
  const config = testConfig(statsUp ? { STATS_SERVICE_URL: fake.url, STATS_TOKEN_PRIVATE_KEY: fake.privateKeyPem, STATS_TOKEN_KEY_ID: fake.keyId } : {});
  const modules = createBackofficeModules({ config, databases: ctx.databases, activityLog: memoryActivityLog(), logger: logs.logger, rateLimiter: memoryRateLimiter(), mediaStorage: null });
  return { modules, fake, logs, close: async () => (await fake.close(), await ctx.cleanup()) };
}

describe('the warm-up of the description of the layer and of the guides at start', () => {
  it('reads them in both languages with a token of the system the service accepts, and logs nothing', async () => {
    const world = await compose(true, { json: { data: { lang: 'x', schemas: {} } } });
    try {
      await world.modules.warmUp();
      assert.deepEqual(world.fake.seen.map((request) => [request.target, request.rejected, request.context!.lang, request.context!.groupId, request.context!.actor.role]).sort(), [
        ['/internal/v1/catalog', null, 'en', '0'.repeat(24), 'SA'],
        ['/internal/v1/catalog', null, 'it', '0'.repeat(24), 'SA'],
        ['/internal/v1/guides', null, 'en', '0'.repeat(24), 'SA'],
        ['/internal/v1/guides', null, 'it', '0'.repeat(24), 'SA'],
      ]);
      assert.equal(world.logs.events.some((event) => event['level'] === 'warn'), false);
    } finally {
      await world.close();
    }
  });

  it('only logs the name of the error when the service fails, and never fails', async () => {
    const world = await compose(true, { status: 500, json: { error: { code: 'SECRET_INTERNAL', message: 'internal text' } } });
    try {
      await world.modules.warmUp();
      const warned = world.logs.events.filter((event) => event['msg'] === 'the semantic layer and the guides of the statistics could not be read at start');
      assert.equal(warned.length, 1);
      assert.equal(warned[0]!['errorName'], 'AppError');
      assert.equal(world.logs.lines.join('').includes('internal text'), false);
    } finally {
      await world.close();
    }
  });

  it('does nothing without a statistics service', async () => {
    const world = await compose(false);
    try {
      await world.modules.warmUp();
      assert.deepEqual(world.fake.seen, []);
      assert.equal(world.logs.events.some((event) => event['level'] === 'warn'), false);
    } finally {
      await world.close();
    }
  });
});
