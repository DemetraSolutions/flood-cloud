import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { API_KEY_PATTERN } from '../../src/modules/groups/group.mapper.ts';
import { PROVIDERS } from '../../src/modules/groups/group.types.ts';
import type { Provider } from '../../src/modules/groups/group.types.ts';
import { createManagedGroupsRepository } from '../../src/modules/groups/groups.repository.ts';
import type { ManagedGroupsRepository } from '../../src/modules/groups/groups.repository.ts';
import { createGroupsService } from '../../src/modules/groups/groups.service.ts';
import type { GroupsServiceDeps } from '../../src/modules/groups/groups.service.ts';
import { INERT_INTEGRATION_KEY, INERT_INTEGRATION_VARIANT_KEY } from '../../src/shared/legacy-write/inert-integration.ts';
import { idleStockTracking } from '../helpers/stock-tracking.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const psa = () => world.office.cluster.psa;
const dealer = () => world.office.cluster.dealerA;
const g = (index = 0) => world.group(index);
const groupPath = (index = 0, rest = '') => `/groups/${g(index).groupId.toHexString()}${rest}`;
const keyPath = (provider: string, index = 0) => groupPath(index, `/integrations/${provider}/key`);
const groups = () => ctx.databases.common().collection('groups');
const stored = async (index = 0): Promise<Document> => (await groups().findOne({ _id: g(index).groupId }))!;
const integrationOf = async (provider: Provider, index = 0): Promise<Document> => (await stored(index))['settings'].integrations[provider];
const patch = (body: unknown, index = 0, actor = psa()) => call(actor, 'PATCH', groupPath(index), body);
const entries = () => world.office.activity.entries;
const GENERATED = /^[A-Za-z0-9_-]{43}$/;
const MANUAL = 'manual-key-0123456789-abcdef'; // gitleaks:allow (fake test value)
const denied = { status: 403, code: 'FORBIDDEN', details: undefined };
const notFound = { status: 404, code: 'NOT_FOUND', details: undefined };

/** Every provider off with no key, in group `index`, and the placeholder of the legacy POS as it would be. */
const reset = async (index: number, overrides: Document = {}): Promise<void> => {
  const integrations = Object.fromEntries(PROVIDERS.map((provider) => [provider, { status: false, apiKey: null }]));
  await groups().updateOne({ _id: g(index).groupId }, { $set: { 'settings.integrations': { ...integrations, ...overrides } } });
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  for (const index of [0, 1, 2, 3]) {
    await reset(index);
  }
  await groups().updateMany({}, { $set: { status: true, trash: false } });
  entries().length = 0;
});

describe('the keys of the integrations the server generates', () => {
  it('generates a key when an integration is turned on without one, stores it in the same update and tells only that one is set, never the key', async () => {
    const reply = await patch({ integrations: { yellgo: { enabled: true } } });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.integrations.yellgo, { enabled: true, apiKeySet: true });
    const { status, apiKey } = await integrationOf('yellgo');
    assert.equal(status, true);
    assert.match(apiKey, GENERATED);
    assert.ok(API_KEY_PATTERN.test(apiKey));
    // The others are untouched.
    assert.deepEqual(await integrationOf('leggimenu'), { status: false, apiKey: null });
    const event = entries().find((entry) => entry.action === 'group.updated')!;
    assert.deepEqual(
      event.changes!.map((change) => [change.field, change.before, change.after]).filter(([field]) => String(field).includes('yellgo') || String(field).includes('Keys')),
      [
        ['enabledIntegrations.yellgo', false, true],
        ['integrationKeysConfigured.yellgo', false, true],
        ['integrationKeysChanged.yellgo', undefined, true],
      ],
    );
    assert.ok(!JSON.stringify([reply.body, entries(), world.office.logEvents, (await call(psa(), 'GET', groupPath())).body]).includes(apiKey));
  });

  it('generates one for an integration that is on and has no key when the request names it, even with nothing else to change, and only for the ones it names', async () => {
    await reset(0, { yellgo: { status: true, apiKey: null }, leggimenu: { status: true }, cooperto: { status: true, apiKey: '' } });
    assert.equal((await patch({ integrations: { yellgo: {}, cooperto: {} } })).status, 200);
    assert.match((await integrationOf('yellgo')).apiKey, GENERATED);
    assert.match((await integrationOf('cooperto')).apiKey, GENERATED, 'an empty text is not a key');
    assert.deepEqual(await integrationOf('leggimenu'), { status: true }, 'not named, not touched');
    assert.equal((await call(psa(), 'GET', groupPath())).body.data.integrations.leggimenu.apiKeySet, false);
  });

  it('never regenerates a key that is there, whatever else the request says about the integration', async () => {
    assert.equal((await patch({ integrations: { yellgo: { enabled: true } } })).status, 200);
    const first = (await integrationOf('yellgo')).apiKey as string;
    const mark = entries().length;
    for (const state of [{}, { enabled: true }, { enabled: false }, { enabled: true }]) {
      assert.equal((await patch({ integrations: { yellgo: state } })).status, 200);
      assert.equal((await integrationOf('yellgo')).apiKey, first, JSON.stringify(state));
    }
    // The ones that changed nothing wrote nothing: of the four requests only the two that switched it off and on again left a trace.
    assert.deepEqual(entries().slice(mark).filter((entry) => entry.action === 'group.updated').length, 2);
    for (const entry of entries().slice(mark)) {
      assert.ok(!(entry.changes ?? []).some((change) => String(change.field).startsWith('integrationKeysChanged')));
    }
  });

  it('generates a new key when the request removes the current one with null and the integration is, or becomes, on', async () => {
    assert.equal((await patch({ integrations: { yellgo: { enabled: true }, qodeup: { enabled: true } } })).status, 200);
    const [yellgo, qodeup] = [(await integrationOf('yellgo')).apiKey as string, (await integrationOf('qodeup')).apiKey as string];
    const mark = entries().length;
    const reply = await patch({ integrations: { yellgo: { apiKey: null }, qodeup: { enabled: true, apiKey: null } } });
    assert.equal(reply.status, 200);
    for (const [provider, old] of [['yellgo', yellgo], ['qodeup', qodeup]] as const) {
      const next = (await integrationOf(provider)).apiKey as string;
      assert.match(next, GENERATED);
      assert.notEqual(next, old);
      assert.deepEqual(reply.body.data.integrations[provider], { enabled: true, apiKeySet: true });
    }
    const event = entries().slice(mark).find((entry) => entry.action === 'group.updated')!;
    assert.deepEqual(event.changes!.filter((change) => String(change.field).startsWith('integrationKeysChanged')).map((change) => change.field).sort(), ['integrationKeysChanged.qodeup', 'integrationKeysChanged.yellgo']);
    assert.ok(!JSON.stringify([entries(), world.office.logEvents]).includes(yellgo) && !JSON.stringify([entries(), world.office.logEvents]).includes(qodeup));
    // A turned on integration with null turned on at once: removed and regenerated, the new key is read by the read route.
    assert.deepEqual((await call(psa(), 'GET', keyPath('yellgo'))).body.data, { provider: 'yellgo', apiKey: (await integrationOf('yellgo')).apiKey });
  });

  it('removes the key of an integration that is turned off, and generates one again only when it is turned on', async () => {
    assert.equal((await patch({ integrations: { yellgo: { enabled: true } } })).status, 200);
    const removed = await patch({ integrations: { yellgo: { enabled: false, apiKey: null } } });
    assert.deepEqual(removed.body.data.integrations.yellgo, { enabled: false, apiKeySet: false });
    assert.deepEqual(await integrationOf('yellgo'), { status: false, apiKey: null });
    // Removing the key of an integration that is off and has one is a removal too.
    await reset(0, { qodeup: { status: false, apiKey: MANUAL } });
    assert.deepEqual((await patch({ integrations: { qodeup: { apiKey: null } } })).body.data.integrations.qodeup, { enabled: false, apiKeySet: false });
    assert.deepEqual(await integrationOf('qodeup'), { status: false, apiKey: null });
    // Turning it on gives it a key.
    assert.deepEqual((await patch({ integrations: { yellgo: { enabled: true } } })).body.data.integrations.yellgo, { enabled: true, apiKeySet: true });
    assert.match((await integrationOf('yellgo')).apiKey, GENERATED);
  });

  it('keeps a key the client sets by hand, on an integration that is on or off, and does not generate beside it', async () => {
    assert.equal((await patch({ integrations: { yellgo: { enabled: true, apiKey: MANUAL }, cooperto: { apiKey: MANUAL } } })).status, 200);
    assert.deepEqual(await integrationOf('yellgo'), { status: true, apiKey: MANUAL });
    assert.deepEqual(await integrationOf('cooperto'), { status: false, apiKey: MANUAL });
    assert.deepEqual((await call(psa(), 'GET', keyPath('yellgo'))).body.data, { provider: 'yellgo', apiKey: MANUAL });
    // The manual key replaces a generated one too.
    assert.equal((await patch({ integrations: { leggimenu: { enabled: true } } })).status, 200);
    assert.equal((await patch({ integrations: { leggimenu: { apiKey: MANUAL } } })).status, 200);
    assert.equal((await integrationOf('leggimenu')).apiKey, MANUAL);
    // The dealer generates as well.
    assert.equal((await patch({ integrations: { plateform: { enabled: true } } }, 0, dealer())).status, 200);
    assert.match((await integrationOf('plateform')).apiKey, GENERATED);
  });

  it('refuses to generate where the role may not touch integrations, and writes nothing', async () => {
    const reply = await patch({ integrations: { yellgo: { enabled: true } } }, 0, g().sa);
    assert.deepEqual(failure(reply), { status: 403, code: 'FORBIDDEN', details: [{ field: 'integrations', issue: 'notAllowed' }] });
    assert.deepEqual(await integrationOf('yellgo'), { status: false, apiKey: null });
  });

  it('leaves the placeholder of the legacy POS, in the document or beside it, as it is when it generates', async () => {
    const placeholder = { status: true, apiKey: 'placeholder-integration-key' };
    await reset(0, { [INERT_INTEGRATION_KEY]: placeholder });
    assert.equal((await patch({ integrations: { yellgo: { enabled: true } } })).status, 200);
    assert.deepEqual((await stored())['settings'].integrations[INERT_INTEGRATION_KEY], placeholder);
  });

  it('writes one key when two requests turn the same integration on at the same time, and both tell the truth about it', async () => {
    const replies = await Promise.all(Array.from({ length: 4 }, () => patch({ integrations: { yellgo: { enabled: true } } })));
    for (const reply of replies) {
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual(reply.body.data.integrations.yellgo, { enabled: true, apiKeySet: true });
    }
    const { apiKey } = await integrationOf('yellgo');
    assert.match(apiKey, GENERATED);
    assert.deepEqual((await call(psa(), 'GET', keyPath('yellgo'))).body.data, { provider: 'yellgo', apiKey });
    // The keys that were generated and lost the race are in no document, no answer and no log.
    assert.equal(JSON.stringify([replies.map((reply) => reply.body), entries(), world.office.logEvents]).includes(apiKey), false);
  });
});

describe('a generated key that loses the race', () => {
  const deps = (repository: ManagedGroupsRepository, generated: string[]): GroupsServiceDeps => ({
    groups: repository,
    users: { findIdsOfGroup: () => Promise.resolve([]), clearLegacyTokensOfMany: () => Promise.resolve(0) },
    sessions: { revokeAllOfUsers: () => Promise.resolve(0) },
    mcpTokens: { revokeAllOfUsers: () => Promise.resolve(0) },
    stockTracking: idleStockTracking,
    activityLog: memoryActivityLog(),
    logger: memoryLogger().logger,
    transaction: (work) => work(undefined as never),
    now: Date.now,
    generateKey: () => {
      const key = `generated-${String(generated.length).padStart(4, '0')}-0123456789`;
      generated.push(key);
      return key;
    },
  });
  const access = (index = 0) => ({ groupId: g(index).groupId, clusterId: 'cluster0', crossGroup: true, features: {} }) as never;
  const client = { requestId: 'req-12345678', ip: null, userAgent: null };

  it('is not written: the key another request wrote meanwhile stays, and the request ends as if it had not asked for a key', async () => {
    const real = createManagedGroupsRepository(ctx.databases);
    const generated: string[] = [];
    let writes = 0;
    const racing: ManagedGroupsRepository = {
      ...real,
      updateOwned: async (id, update) => {
        writes += 1;
        if (writes === 1) {
          // The competing request writes its key between the read of the group and the write of this one.
          await groups().updateOne({ _id: id }, { $set: { 'settings.integrations.yellgo': { status: true, apiKey: 'winner-integration-key' } } });
        }
        return real.updateOwned(id, update);
      },
    };
    const service = createGroupsService(deps(racing, generated));
    const answer = await service.update(principalOf('PSA'), access(), { integrations: { yellgo: { enabled: true }, cooperto: { enabled: true, apiKey: MANUAL } }, name: 'Raced group' }, client);
    assert.equal(generated.length, 1, 'one key was generated, and the second attempt generated none');
    assert.deepEqual(await integrationOf('yellgo'), { status: true, apiKey: 'winner-integration-key' });
    assert.ok(!JSON.stringify(answer).includes(generated[0]!));
    assert.deepEqual([writes, answer.name, answer.integrations.yellgo, answer.integrations.cooperto], [2, 'Raced group', { enabled: true, apiKeySet: true }, { enabled: true, apiKeySet: true }]);
    assert.equal((await integrationOf('cooperto')).apiKey, MANUAL, 'what the request set by hand is written by the second attempt');
  });

  it('does not remove the key the winner wrote when the request had asked to remove one with null', async () => {
    const real = createManagedGroupsRepository(ctx.databases);
    let writes = 0;
    const racing: ManagedGroupsRepository = {
      ...real,
      updateOwned: async (id, update) => {
        writes += 1;
        if (writes === 1) {
          await groups().updateOne({ _id: id }, { $set: { 'settings.integrations.yellgo': { status: true, apiKey: 'winner-integration-key' } } });
        }
        return real.updateOwned(id, update);
      },
    };
    const service = createGroupsService(deps(racing, []));
    await service.update(principalOf('PSA'), access(), { integrations: { yellgo: { enabled: true, apiKey: null } } }, client);
    assert.deepEqual(await integrationOf('yellgo'), { status: true, apiKey: 'winner-integration-key' });
  });

  it('never leaves an integration on without a key when a request removes the key of an off integration while another switches it on', async () => {
    await reset(0, { yellgo: { status: false, apiKey: 'stored-key-0123456789' } });
    const real = createManagedGroupsRepository(ctx.databases);
    const generated: string[] = [];
    let writes = 0;
    const racing: ManagedGroupsRepository = {
      ...real,
      updateOwned: async (id, update) => {
        writes += 1;
        if (writes === 1) {
          // The competing request removes the key between the read of the group and the write of this one.
          await groups().updateOne({ _id: id }, { $set: { 'settings.integrations.yellgo.apiKey': null } });
        }
        return real.updateOwned(id, update);
      },
    };
    const answer = await createGroupsService(deps(racing, generated)).update(principalOf('PSA'), access(), { integrations: { yellgo: { enabled: true } } }, client);
    assert.deepEqual([writes, generated.length, answer.integrations.yellgo], [2, 1, { enabled: true, apiKeySet: true }]);
    assert.deepEqual(await integrationOf('yellgo'), { status: true, apiKey: generated[0] });
  });

  it('never leaves an integration on without a key when a request switches on an off integration while another removes its key', async () => {
    await reset(0, { yellgo: { status: false, apiKey: 'stored-key-0123456789' } });
    const real = createManagedGroupsRepository(ctx.databases);
    const generated: string[] = [];
    let writes = 0;
    const racing: ManagedGroupsRepository = {
      ...real,
      updateOwned: async (id, update) => {
        writes += 1;
        if (writes === 1) {
          // The competing request switches the integration on between the read of the group and the write of this one.
          await groups().updateOne({ _id: id }, { $set: { 'settings.integrations.yellgo.status': true } });
        }
        return real.updateOwned(id, update);
      },
    };
    const answer = await createGroupsService(deps(racing, generated)).update(principalOf('PSA'), access(), { integrations: { yellgo: { apiKey: null } } }, client);
    // The second attempt sees the integration on: removing its key asks for a new one.
    assert.deepEqual([writes, generated.length, answer.integrations.yellgo], [2, 1, { enabled: true, apiKeySet: true }]);
    assert.deepEqual(await integrationOf('yellgo'), { status: true, apiKey: generated[0] });
  });

  it('answers 409 when the guard refuses the second attempt too, and writes nothing', async () => {
    const real = createManagedGroupsRepository(ctx.databases);
    let writes = 0;
    const service = createGroupsService(
      deps(
        {
          ...real,
          updateOwned: () => {
            writes += 1;
            return Promise.resolve('raced');
          },
        },
        [],
      ),
    );
    await assert.rejects(service.update(principalOf('PSA'), access(), { integrations: { yellgo: { enabled: true } } }, client), { code: 'CONFLICT' });
    assert.equal(writes, 2);
    assert.deepEqual(await integrationOf('yellgo'), { status: false, apiKey: null });
  });

  it('applies an update guarded by a key still present or an integration still off only while they hold, and says raced otherwise', async () => {
    const repository = createManagedGroupsRepository(ctx.databases);
    const key = 'settings.integrations.yellgo.apiKey';
    const status = 'settings.integrations.yellgo.status';
    const needsKey = { $set: { [status]: true }, requirePresent: [key] };
    const removesKey = { $set: { [key]: null }, requireOff: [status] };
    for (const missing of [undefined, null, '', 5]) {
      await reset(0, { yellgo: missing === undefined ? { status: false } : { status: false, apiKey: missing } });
      assert.equal(await repository.updateOwned(g().groupId, needsKey), 'raced', String(missing));
      assert.equal((await integrationOf('yellgo')).status, false);
    }
    await reset(0, { yellgo: { status: false, apiKey: 'stored-key-0123456789' } });
    assert.equal(await repository.updateOwned(g().groupId, needsKey), 'updated');
    assert.equal(await repository.updateOwned(g().groupId, removesKey), 'raced');
    assert.deepEqual(await integrationOf('yellgo'), { status: true, apiKey: 'stored-key-0123456789' });
    await groups().updateOne({ _id: g().groupId }, { $set: { [status]: 'yes' } });
    assert.equal(await repository.updateOwned(g().groupId, removesKey), 'updated', 'only a status that is true counts as on');
    await assert.rejects(repository.updateOwned(g().groupId, { $set: { name: 'x' }, requirePresent: ['apiKey'] }), /do not own|does not own/);
    await assert.rejects(repository.updateOwned(g().groupId, { $set: { name: 'x' }, requireOff: ['apiKey'] }), /do not own|does not own/);
  });

  it('refuses to read the key of something that is not a provider, before building any path', async () => {
    await assert.rejects(createManagedGroupsRepository(ctx.databases).findIntegrationKey(g().groupId, 'name.x' as Provider), /not in the list of providers/);
  });

  it('is told apart by the repository: written when the key is absent, null or empty, raced when there is one, malformed when a container is not an object', async () => {
    const repository = createManagedGroupsRepository(ctx.databases);
    const path = 'settings.integrations.yellgo.apiKey';
    const update = (key: string) => ({ $set: { [path]: key, name: 'Guarded' }, requireAbsent: [path] });
    for (const absent of [undefined, null, '', 5]) {
      await reset(0, { yellgo: absent === undefined ? { status: true } : { status: true, apiKey: absent } });
      assert.equal(await repository.updateOwned(g().groupId, update('first-key-0123456789')), 'updated', String(absent));
      assert.equal((await integrationOf('yellgo')).apiKey, 'first-key-0123456789');
    }
    assert.equal(await repository.updateOwned(g().groupId, update('second-key-0123456789')), 'raced');
    assert.equal((await integrationOf('yellgo')).apiKey, 'first-key-0123456789');
    await groups().updateOne({ _id: g().groupId }, { $set: { 'settings.integrations.yellgo': 'junk' } });
    assert.equal(await repository.updateOwned(g().groupId, update('third-key-0123456789')), 'malformed');
    assert.equal(await repository.updateOwned(new ObjectId(), update('fourth-key-0123456789')), 'notFound');
    await assert.rejects(repository.updateOwned(g().groupId, { $set: { name: 'x' }, requireAbsent: ['apiKey'] }), /do not own|does not own/);
  });
});

describe('GET /v1/groups/{groupId}/integrations/{provider}/key', () => {
  const seedKey = async (provider: Provider, key: string | null, index = 0, status = true) => groups().updateOne({ _id: g(index).groupId }, { $set: { [`settings.integrations.${provider}`]: { status, apiKey: key } } });

  it('gives the PSA the key in clear, in the envelope, with no cache, no compression and one event that never has the key', async () => {
    await seedKey('yellgo', MANUAL);
    const mark = entries().length;
    const token = await world.as.tokenOf(psa());
    const response = await world.office.call('GET', keyPath('yellgo'), token, undefined, { 'accept-encoding': 'gzip, br' });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(text), { data: { provider: 'yellgo', apiKey: MANUAL } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('content-encoding'), null);
    const events = entries().slice(mark);
    assert.deepEqual(events.map((event) => [event.category, event.action, event.outcome, event.actor.role, event.groupId?.toHexString(), event.resource, event.metadata]), [
      ['security', 'group.integrationKeyRead', 'success', 'PSA', g().groupId.toHexString(), { type: 'group', id: g().groupId.toHexString() }, { provider: 'yellgo' }],
    ]);
    assert.ok(!JSON.stringify([events, world.office.logEvents]).includes(MANUAL));
  });

  it('is the only place the key is read: the detail, the list and the changes of the group never show it', async () => {
    await seedKey('yellgo', MANUAL);
    const everywhere = [(await call(psa(), 'GET', groupPath())).body, (await call(psa(), 'GET', '/groups')).body, (await patch({ name: 'Another' })).body];
    assert.ok(!JSON.stringify([everywhere, entries()]).includes(MANUAL));
    assert.equal(everywhere[0].data.integrations.yellgo.apiKeySet, true);
  });

  it('gives a dealer the keys of his own groups and answers 404 for the group of another dealer, without an event', async () => {
    await seedKey('qodeup', MANUAL, 0);
    await seedKey('qodeup', MANUAL, 2);
    const own = await call(dealer(), 'GET', keyPath('qodeup', 0));
    assert.deepEqual([own.status, own.body.data], [200, { provider: 'qodeup', apiKey: MANUAL }]);
    const mark = entries().length;
    assert.deepEqual(failure(await call(dealer(), 'GET', keyPath('qodeup', 2))), notFound);
    assert.deepEqual(failure(await call(world.office.cluster.dealerB, 'GET', keyPath('qodeup', 0))), notFound);
    assert.deepEqual(entries().slice(mark).filter((entry) => entry.action === 'group.integrationKeyRead'), []);
    assert.equal((await call(world.office.cluster.dealerB, 'GET', keyPath('qodeup', 2))).body.data.apiKey, MANUAL);
  });

  it('answers null when the integration has no key or a stored value that is not a valid key, and 404 for a group that is not there', async () => {
    assert.deepEqual((await call(psa(), 'GET', keyPath('yellgo'))).body.data, { provider: 'yellgo', apiKey: null });
    for (const junk of ['', 'short', 'has a space in the middle of it', 7]) {
      await groups().updateOne({ _id: g().groupId }, { $set: { 'settings.integrations.yellgo': { status: true, apiKey: junk } } });
      assert.deepEqual((await call(psa(), 'GET', keyPath('yellgo'))).body.data, { provider: 'yellgo', apiKey: null }, String(junk));
    }
    await groups().updateOne({ _id: g().groupId }, { $unset: { settings: '' } });
    assert.deepEqual((await call(psa(), 'GET', keyPath('yellgo'))).body.data, { provider: 'yellgo', apiKey: null });
    assert.deepEqual(failure(await call(psa(), 'GET', `/groups/${new ObjectId().toHexString()}/integrations/yellgo/key`)), notFound);
  });

  it('refuses SA, CA and PA with the 403 of the permission, an employee and a request without credentials, and writes no event', async () => {
    await seedKey('yellgo', MANUAL);
    const mark = entries().length;
    for (const actor of [g().sa, g().ca, g().pa]) {
      const reply = await call(actor, 'GET', keyPath('yellgo'));
      assert.deepEqual(failure(reply), denied, actor.toHexString());
      assert.ok(!JSON.stringify(reply.body).includes(MANUAL));
    }
    assert.equal((await world.office.login('user-006')).status, 401, 'an employee cannot even sign in to the backoffice');
    assert.equal((await world.office.call('GET', keyPath('yellgo'), undefined)).status, 401);
    assert.equal((await world.office.call('GET', keyPath('yellgo'), 'not-a-token')).status, 401);
    assert.equal(entries().slice(mark).filter((entry) => entry.action === 'group.integrationKeyRead').length, 0);
  });

  it('is not open to the key of a store or to a public API key', async () => {
    await seedKey('yellgo', MANUAL);
    const store = await world.activate(g().ownPlaceId);
    const reply = await world.asStore(store.key, 'GET', keyPath('yellgo'));
    assert.deepEqual([reply.status, reply.body.error.code], [403, 'FORBIDDEN']);
    assert.ok(!JSON.stringify(reply.body).includes(MANUAL));
    assert.equal((await world.office.call('GET', keyPath('yellgo'), `fc_pk_${'a'.repeat(43)}`)).status, 401);
    assert.equal((await world.office.publicCall('GET', keyPath('yellgo'), `fc_pk_${'a'.repeat(43)}`, {})).status, 404);
    assert.equal(entries().filter((entry) => entry.action === 'group.integrationKeyRead').length, 0);
  });

  it('refuses a provider that is not in the list with 422 and no event, the dropped one and every spelling of it included', async () => {
    await seedKey('yellgo', MANUAL);
    for (const provider of [INERT_INTEGRATION_KEY, INERT_INTEGRATION_VARIANT_KEY, 'nope', 'YELLGO', 'toString', '__proto__', 'yell%20go']) {
      const reply = await call(psa(), 'GET', keyPath(provider));
      assert.deepEqual(failure(reply), { status: 422, code: 'VALIDATION_ERROR', details: [{ field: 'provider', issue: 'enum' }] }, provider);
    }
    // The permission is judged first: a role that may not read the keys learns nothing about the providers.
    assert.deepEqual(failure(await call(g().sa, 'GET', keyPath('nope'))), denied);
    assert.equal(entries().filter((entry) => entry.action === 'group.integrationKeyRead').length, 0);
  });

  it('refuses a group that is suspended or in the trash to everybody but the PSA, as every group route', async () => {
    await seedKey('yellgo', MANUAL);
    await groups().updateOne({ _id: g().groupId }, { $set: { status: false } });
    assert.deepEqual(failure(await call(dealer(), 'GET', keyPath('yellgo'))), notFound);
    assert.equal((await call(psa(), 'GET', keyPath('yellgo'))).status, 200);
  });

  it('is limited per user: over the threshold it answers 429 and the key is not read', async () => {
    const other = await openTestDatabases();
    const limited = await startStoreWorld(other, { env: { RATE_LIMIT_INTEGRATION_KEY_READ_PER_USER: '2' } });
    try {
      await other.databases.common().collection('groups').updateOne({ _id: limited.group(0).groupId }, { $set: { 'settings.integrations.yellgo': { status: true, apiKey: MANUAL } } });
      const path = `/groups/${limited.group(0).groupId.toHexString()}/integrations/yellgo/key`;
      const replies = [];
      for (let index = 0; index < 3; index += 1) {
        replies.push(await limited.as.call(limited.office.cluster.psa, 'GET', path));
      }
      assert.deepEqual(replies.map((reply) => reply.status), [200, 200, 429]);
      assert.ok(!JSON.stringify(replies[2]!.body).includes(MANUAL));
      assert.ok(replies[2]!.headers.get('retry-after') !== null);
      assert.equal(limited.office.activity.entries.filter((entry) => entry.action === 'group.integrationKeyRead').length, 2);
      // The counter is the one of the user: another user is not limited, and the rest of the API is not either.
      assert.equal((await limited.as.call(limited.office.cluster.dealerA, 'GET', path)).status, 200);
      assert.equal((await limited.as.call(limited.office.cluster.psa, 'GET', `/groups/${limited.group(0).groupId.toHexString()}`)).status, 200);
    } finally {
      await limited.office.close();
      await other.cleanup();
    }
  });

  it('writes the event before it gives the key: when the log fails the key is not given', async () => {
    const real = createManagedGroupsRepository(ctx.databases);
    await seedKey('yellgo', MANUAL);
    const service = createGroupsService({
      groups: real,
      users: { findIdsOfGroup: () => Promise.resolve([]), clearLegacyTokensOfMany: () => Promise.resolve(0) },
      sessions: { revokeAllOfUsers: () => Promise.resolve(0) },
      mcpTokens: { revokeAllOfUsers: () => Promise.resolve(0) },
      stockTracking: idleStockTracking,
      activityLog: { ...memoryActivityLog(), record: () => Promise.reject(new Error('log down')) },
      logger: memoryLogger().logger,
      transaction: (work) => work(undefined as never),
      now: Date.now,
    });
    const access = { groupId: g().groupId, clusterId: 'cluster0', crossGroup: true, features: {} } as never;
    await assert.rejects(service.readIntegrationKey(principalOf('PSA'), access, 'yellgo', { requestId: 'req-12345678', ip: null, userAgent: null }), /log down/);
    const gone = { groupId: new ObjectId(), clusterId: 'cluster0', crossGroup: true, features: {} } as never;
    await assert.rejects(service.readIntegrationKey(principalOf('PSA'), gone, 'yellgo', { requestId: 'req-12345678', ip: '203.0.113.9', userAgent: null }), { code: 'NOT_FOUND' });
  });

  it('records the address of the caller when the request has one', async () => {
    await seedKey('yellgo', MANUAL);
    const log = memoryActivityLog();
    const service = createGroupsService({
      groups: createManagedGroupsRepository(ctx.databases),
      users: { findIdsOfGroup: () => Promise.resolve([]), clearLegacyTokensOfMany: () => Promise.resolve(0) },
      sessions: { revokeAllOfUsers: () => Promise.resolve(0) },
      mcpTokens: { revokeAllOfUsers: () => Promise.resolve(0) },
      stockTracking: idleStockTracking,
      activityLog: log,
      logger: memoryLogger().logger,
      transaction: (work) => work(undefined as never),
      now: Date.now,
    });
    const access = { groupId: g().groupId, clusterId: 'cluster0', crossGroup: true, features: {} } as never;
    assert.deepEqual(await service.readIntegrationKey(principalOf('PSA'), access, 'yellgo', { requestId: 'req-12345678', ip: '203.0.113.9', userAgent: null }), { provider: 'yellgo', apiKey: MANUAL });
    assert.equal(log.entries[0]!.ip, '203.0.113.9');
    assert.ok(!JSON.stringify(log.entries).includes(MANUAL));
  });
});
