import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { GROUPS_OWNED_CATALOGS, GROUPS_OWNED_FIELDS } from '../../src/db/collections.ts';
import { FEATURES, FEATURE_CATALOG, FEATURE_PROJECTION, featuresOf, isFeature } from '../../src/modules/groups/features.ts';
import { changesOf, forbiddenFields, providersNeedingKey, withGeneratedKeys, withoutKeys } from '../../src/modules/groups/group-changes.ts';
import { API_KEY_PATTERN, API_KEY_SET_PROJECTION, GROUP_PROJECTION, changeSnapshot, fromLegacy, readIntegrationKey, toLegacyUpdate, toResponse } from '../../src/modules/groups/group.mapper.ts';
import { PROVIDERS } from '../../src/modules/groups/group.types.ts';
import type { GroupChanges, LegacyGroupDocument } from '../../src/modules/groups/group.types.ts';
import { integrationKeyParams, patchGroupBody } from '../../src/modules/groups/groups.schemas.ts';
import { generateIntegrationKey } from '../../src/modules/groups/groups.service.ts';
import { isLanguageCode } from '../../src/modules/groups/languages.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { requireFeature } from '../../src/shared/security/scope/require-feature.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { fixtureId, legacyGroup } from '../helpers/legacy-fixtures.ts';
import { INERT_INTEGRATION_KEY, INERT_INTEGRATION_VARIANT_KEY } from '../../src/shared/legacy-write/inert-integration.ts';

const NOW = new Date('2026-11-06T10:00:00.000Z');
const read = (overrides = {}) => fromLegacy(legacyGroup(1, overrides) as LegacyGroupDocument);
const kinds = (overrides = {}) => read(overrides).anomalies.map((a) => `${a.kind}:${a.field}`);

describe('feature catalog', () => {
  it('describes every feature, projects them and reads only exact true flags', () => {
    assert.equal(FEATURES.length, 15);
    for (const feature of FEATURES) {
      assert.ok(FEATURE_CATALOG[feature].length > 10);
      assert.equal(FEATURE_PROJECTION[`settings.${feature}`], 1);
      assert.equal(isFeature(feature), true);
    }
    assert.equal(isFeature('nope'), false);
    assert.equal(isFeature(5), false);
    assert.equal(featuresOf({ cash: true, rooms: 'true', ordering: 1, warehouse: false }).cash, true);
    assert.deepEqual(Object.values(featuresOf({ rooms: 'true', ordering: 1 })).filter(Boolean), []);
    for (const settings of [undefined, null, 'x', [], 7]) {
      assert.deepEqual(Object.values(featuresOf(settings)).filter(Boolean), []);
    }
  });

  it('accepts only ISO 639-1 codes in lower case', () => {
    assert.deepEqual(['it', 'en', 'zu'].map(isLanguageCode), [true, true, true]);
    assert.deepEqual(['IT', 'xx', 'ita', '', 5].map(isLanguageCode), [false, false, false, false, false]);
  });
});

describe('reading a legacy group', () => {
  it('maps a complete document and never exposes what is legacy only', () => {
    const { group, anomalies } = read({
      dealerId: fixtureId('user', 1),
      demo: true,
      dataCluster: 'cluster1',
      settings: {
        languages: 'it;EN; it;',
        cash: true,
        email: true,
        stats: { openingTime: '06:30', compressProductsCategories: true, timeSlots: [{ start: 0, end: 5 }, { start: 22, end: 23 }], crmProfilingMonths: 24 },
        integrations: { yellgo: { status: true, apiKey: 'secret-key' }, qodeup: { status: false }, mystery: { status: true, apiKey: 'other' } },
      },
    });
    assert.deepEqual(anomalies, []);
    assert.equal(group.id, fixtureId('group', 1).toHexString());
    assert.deepEqual([group.name, group.description, group.dealerId, group.status, group.trashed, group.demo, group.dataCluster], ['group-001', 'Fixture group 001', fixtureId('user', 1).toHexString(), 'active', false, true, 'cluster1']);
    assert.deepEqual(group.languages, ['it', 'en']);
    assert.deepEqual(group.statsSettings, { openingTime: '06:30', compressProductsCategories: true, timeSlots: [{ from: '00:00', to: '06:00' }, { from: '22:00', to: '24:00' }], crmProfilingMonths: 24 });
    assert.equal(toResponse(group, false).statsSettings.crmProfilingMonths, 24);
    assert.equal(group.features.cash && group.features.email && !group.features.rooms, true);
    assert.deepEqual([group.integrations.yellgo, group.integrations.qodeup], [{ enabled: true, apiKeySet: false }, { enabled: false, apiKeySet: false }]);
    assert.deepEqual(group.createdAt, new Date('2024-01-15T10:00:00.000Z'));
    for (const includeCluster of [true, false]) {
      const text = JSON.stringify(toResponse(group, includeCluster));
      for (const secret of ['plain-key', 'secret-key', 'other', 'mystery', 'databaseHost', 'filesHost', '"apiKey"', 'basic', 'smtp', 'fixture-secret']) {
        assert.ok(!text.includes(secret), secret);
      }
      assert.equal(text.includes('cluster1'), includeCluster);
    }
    assert.equal(toResponse(group, true).createdAt, '2024-01-15T10:00:00.000Z');
  });

  it('reads an irregular document with its sound fields and reports each problem', () => {
    const { group, anomalies } = fromLegacy({
      _id: fixtureId('group', 7),
      name: 5,
      description: 3,
      dealerId: 'not-an-id',
      status: 'yes',
      trash: 'no',
      demo: 1,
      dataCluster: 4,
      insertDate: 'yesterday',
      settings: {
        languages: true,
        cash: 'yes',
        email: { host: 'h', password: 'p' },
        stats: { openingTime: '25:00', compressProductsCategories: 'x', timeSlots: [{ start: 1, end: 2 }, { start: 'a', end: 1 }, { start: 24, end: 1 }, { start: 1, end: 1.5 }, 7, null], crmProfilingMonths: 'x' },
        integrations: { yellgo: 'on', cooperto: { status: 'on' } },
      },
    } as LegacyGroupDocument);
    assert.deepEqual([group.name, group.description, group.dealerId, group.status, group.trashed, group.demo, group.dataCluster, group.createdAt, group.updatedAt], ['', null, null, 'suspended', false, false, null, null, null]);
    assert.deepEqual([group.features.cash, group.features.email, group.languages], [false, false, []]);
    assert.deepEqual(group.statsSettings, { openingTime: null, compressProductsCategories: false, timeSlots: [{ from: '01:00', to: '03:00' }], crmProfilingMonths: 12 });
    assert.deepEqual([group.integrations.yellgo.enabled, group.integrations.cooperto.enabled], [false, false]);
    assert.deepEqual(
      anomalies.map((a) => `${a.kind}:${a.field}`).sort(),
      [
        'invalidReference:dealerId',
        'invalidTimeSlot:settings.stats.timeSlots',
        'invalidTimeSlot:settings.stats.timeSlots',
        'invalidTimeSlot:settings.stats.timeSlots',
        'invalidTimeSlot:settings.stats.timeSlots',
        'invalidTimeSlot:settings.stats.timeSlots',
        'invalidTime:settings.stats.openingTime',
        'invalidType:dataCluster',
        'invalidType:demo',
        'invalidType:description',
        'invalidType:name',
        'invalidType:settings.cash',
        'invalidType:settings.email',
        'invalidType:settings.integrations.cooperto.status',
        'invalidType:settings.integrations.yellgo',
        'invalidType:settings.languages',
        'invalidType:settings.stats.compressProductsCategories',
        'invalidValue:settings.stats.crmProfilingMonths',
        'invalidType:status',
        'invalidType:trash',
      ].sort(),
    );
  });

  it('reads the profiling window of the CRM: a whole number from 1 to 36, 12 when it is not set, and 12 with a report for anything else', () => {
    const monthsOf = (crmProfilingMonths: unknown) => read({ settings: { stats: { crmProfilingMonths } } });
    for (const months of [1, 12, 36]) {
      assert.equal(monthsOf(months).group.statsSettings.crmProfilingMonths, months);
      assert.deepEqual(monthsOf(months).anomalies, []);
    }
    for (const unset of [undefined, null]) {
      assert.equal(monthsOf(unset).group.statsSettings.crmProfilingMonths, 12);
      assert.deepEqual(monthsOf(unset).anomalies, []);
    }
    assert.equal(read({}).group.statsSettings.crmProfilingMonths, 12);
    for (const bad of [0, 37, -1, 1.5, '12', true, {}, [], Number.NaN]) {
      assert.equal(monthsOf(bad).group.statsSettings.crmProfilingMonths, 12, String(bad));
      assert.deepEqual(monthsOf(bad).anomalies.map((a) => `${a.kind}:${a.field}`), ['invalidValue:settings.stats.crmProfilingMonths'], String(bad));
    }
  });

  it('tolerates containers that are not objects, bad languages and a stats value of the wrong type', () => {
    assert.deepEqual(kinds({ settings: 'none' }), ['invalidType:settings']);
    assert.deepEqual(kinds({ settings: { stats: 'x', integrations: [] } }), ['invalidType:settings.stats', 'invalidType:settings.integrations']);
    assert.deepEqual(read({ settings: { languages: 'it;xx;;fr' } }).group.languages, ['it', 'fr']);
    assert.deepEqual(kinds({ settings: { languages: 'it;xx' } }), ['invalidLanguage:settings.languages']);
    assert.deepEqual(kinds({ settings: { stats: { timeSlots: 'all', openingTime: 630 } } }), ['invalidType:settings.stats.timeSlots', 'invalidTime:settings.stats.openingTime']);
    assert.deepEqual(read({ settings: { languages: '' } }).group.languages, []);
    assert.deepEqual(kinds({ description: null, settings: { languages: null, stats: null, integrations: null, cash: null } }), []);
    assert.deepEqual(fromLegacy({ _id: fixtureId('group', 8), status: true } as LegacyGroupDocument).anomalies, []);
  });

  it('projects only mapped fields: no API key, host, type, plan, places or integration key', () => {
    const keys = Object.keys(GROUP_PROJECTION);
    for (const forbidden of ['apiKey', 'databaseHost', 'filesHost', 'type', 'plan', 'places', 'expirationDate', 'settings.integrations']) {
      assert.ok(!keys.includes(forbidden), forbidden);
    }
    assert.ok(keys.includes('settings.integrations.yellgo.status') && !keys.some((k) => k.endsWith('apiKey')));
  });
});

describe('writing a group', () => {
  it('stays inside the owned fields for every change', () => {
    const everything: GroupChanges = {
      name: 'N',
      description: null,
      demo: true,
      status: 'suspended',
      trashed: true,
      features: Object.fromEntries(FEATURES.map((f) => [f, true])),
      integrations: Object.fromEntries(PROVIDERS.map((p) => [p, { enabled: true, apiKey: 'k'.repeat(16) }])),
      languages: ['it', 'en'],
      statsSettings: { openingTime: '06:00', compressProductsCategories: true, timeSlots: [{ from: '00:00', to: '24:00' }], crmProfilingMonths: 18 },
      publicApi: { enabled: true, defaultRateLimitPerMinute: 120, defaultDailyQuota: 5000, groupRateLimitPerMinute: 600, groupDailyQuota: 50000 },
    };
    const { $set } = toLegacyUpdate(everything, NOW);
    for (const field of Object.keys($set)) {
      assert.ok(GROUPS_OWNED_FIELDS.includes(field), field);
    }
    // Everything but the catalogs, which have their own writes (and their paths are not in $set).
    assert.equal(Object.keys($set).length, GROUPS_OWNED_FIELDS.length - GROUPS_OWNED_CATALOGS.length);
    assert.equal(Object.keys($set).some((field) => GROUPS_OWNED_CATALOGS.some((root) => field === root || field.startsWith(`${root}.`))), false);
    assert.equal($set['settings.integrations.yellgo.apiKey'], 'k'.repeat(16));
    assert.equal($set['settings.stats.crmProfilingMonths'], 18);
    assert.deepEqual([$set['settings.languages'], $set['settings.stats.timeSlots'], $set['status'], $set['trash'], $set['updateDate']], ['it;en', [{ start: 0, end: 23 }], false, true, NOW]);
    for (const field of ['apiKey', 'databaseHost', 'filesHost', 'type', 'plan', 'expirationDate', 'places']) {
      assert.ok(!GROUPS_OWNED_FIELDS.includes(field));
      assert.ok(!(field in $set));
    }
    assert.deepEqual(toLegacyUpdate({ status: 'active', languages: [] }, NOW).$set, { status: true, 'settings.languages': null, updateDate: NOW });
    assert.deepEqual(toLegacyUpdate({}, NOW).$set, { updateDate: NOW });
  });

  it('writes the key of an integration, or null to remove it, and refuses a key that is not printable', () => {
    assert.deepEqual(toLegacyUpdate({ integrations: { yellgo: { apiKey: 'k'.repeat(16) }, qodeup: { apiKey: null, enabled: false } } }, NOW).$set, {
      'settings.integrations.yellgo.apiKey': 'k'.repeat(16),
      'settings.integrations.qodeup.apiKey': null,
      'settings.integrations.qodeup.status': false,
      updateDate: NOW,
    });
    for (const key of ['short', 'has space in it, long enough', 'x'.repeat(257)]) {
      assert.throws(() => toLegacyUpdate({ integrations: { yellgo: { apiKey: key } } }, NOW), /printable ASCII/);
    }
  });

  it('writes the profiling window of the CRM as a whole number of months from 1 to 36 and refuses anything else', () => {
    assert.deepEqual(toLegacyUpdate({ statsSettings: { crmProfilingMonths: 1 } }, NOW).$set, { 'settings.stats.crmProfilingMonths': 1, updateDate: NOW });
    assert.deepEqual(toLegacyUpdate({ statsSettings: { crmProfilingMonths: 36 } }, NOW).$set, { 'settings.stats.crmProfilingMonths': 36, updateDate: NOW });
    for (const months of [0, 37, 1.5, Number.NaN]) {
      assert.throws(() => toLegacyUpdate({ statsSettings: { crmProfilingMonths: months } }, NOW), /profiling window/);
    }
  });

  it('refuses what the callers should have validated', () => {
    assert.throws(() => toLegacyUpdate({ features: { nope: true } as never }, NOW), /feature/);
    assert.throws(() => toLegacyUpdate({ integrations: { nope: { enabled: true } } as never }, NOW), /integration/);
    assert.throws(() => toLegacyUpdate({ languages: ['xx'] }, NOW), /ISO 639-1/);
    for (const slot of [{ from: '00:30', to: '02:00' }, { from: '24:00', to: '24:00' }, { from: '00:00', to: '00:00' }]) {
      assert.throws(() => toLegacyUpdate({ statsSettings: { timeSlots: [slot] } }, NOW), /whole hours/);
    }
  });

  it('builds the response and the log snapshot from the group alone', () => {
    const { group } = read({ settings: { cash: true, integrations: { yellgo: { status: true, apiKey: 'k' } } } });
    assert.equal('dataCluster' in toResponse(group, false), false);
    assert.equal(toResponse({ ...group, createdAt: null, updatedAt: null }, true).updatedAt, null);
    const snapshot = changeSnapshot(group);
    assert.equal(JSON.stringify(snapshot).includes('apiKey'), false);
    assert.deepEqual((snapshot['enabledIntegrations'] as Record<string, boolean>)['yellgo'], true);
  });
});

describe('the modification body', () => {
  const body = (value: unknown) => validate(patchGroupBody, value, '(body)');
  const problems = (value: unknown): string[] => {
    try {
      body(value);
    } catch (error) {
      return (error as AppError).details!.map((d) => `${d.field}:${d.issue}`);
    }
    return [];
  };

  it('accepts every field and checks languages, times and slots', () => {
    const full = {
      name: 'Acme',
      description: null,
      languages: ['it', 'en'],
      statsSettings: { openingTime: '06:00', compressProductsCategories: false, timeSlots: [{ from: '00:00', to: '24:00' }], crmProfilingMonths: 24 },
      features: { cash: true },
      integrations: { yellgo: { enabled: true } },
      demo: false,
    };
    assert.deepEqual(body(full), full);
    assert.deepEqual(problems({ languages: ['it', 'it'] }), ['languages.1:incorrect']);
    assert.deepEqual(problems({ languages: ['IT'] }), ['languages.0:enum']);
    assert.deepEqual(problems({ languages: Array.from({ length: 11 }, () => 'it') }), ['languages:tooMany']);
    assert.deepEqual(problems({ statsSettings: { openingTime: '24:00' } }), ['statsSettings.openingTime:pattern']);
    for (const months of [0, 37, -3]) {
      assert.deepEqual(problems({ statsSettings: { crmProfilingMonths: months } }), months > 0 ? ['statsSettings.crmProfilingMonths:maximum'] : ['statsSettings.crmProfilingMonths:minimum'], String(months));
    }
    assert.deepEqual(problems({ statsSettings: { crmProfilingMonths: 1.5 } }), ['statsSettings.crmProfilingMonths:type']);
    assert.deepEqual(problems({ statsSettings: { crmProfilingMonths: '12' } }), ['statsSettings.crmProfilingMonths:type']);
    assert.deepEqual(problems({ statsSettings: { crmProfilingMonths: 1 } }), []);
    assert.deepEqual(problems({ statsSettings: { crmProfilingMonths: 36 } }), []);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [{ from: '00:30', to: '25:00' }] } }), ['statsSettings.timeSlots.0.from:pattern', 'statsSettings.timeSlots.0.to:pattern']);
    assert.deepEqual(problems({ statsSettings: { timeSlots: Array.from({ length: 49 }, () => ({ from: '00:00', to: '01:00' })) } }), ['statsSettings.timeSlots:tooMany']);
    const slot = (from: string, to: string) => ({ from, to });
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('00:00', '12:00'), slot('12:00', '24:00')] } }), []);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('22:00', '06:00'), slot('06:00', '22:00')] } }), []);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('06:00', '06:00')] } }), []);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [] } }), []);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('00:00', '13:00'), slot('12:00', '24:00')] } }), ['statsSettings.timeSlots.1:overlap']);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('22:00', '02:00'), slot('00:00', '24:00')] } }), ['statsSettings.timeSlots.1:overlap']);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('06:00', '12:00'), slot('18:00', '24:00')] } }), ['statsSettings.timeSlots:gap']);
    assert.deepEqual(problems({ statsSettings: { timeSlots: [slot('00:00', '23:00')] } }), ['statsSettings.timeSlots:gap']);
    assert.deepEqual(problems({ features: { teleport: true } }), ['features.teleport:unknown']);
    assert.deepEqual(problems({ features: { cash: 'yes' } }), ['features.cash:type']);
    assert.deepEqual(problems({ integrations: { yellgo: { enabled: true, apiKey: 'k' } } }), ['integrations.yellgo.apiKey:minLength']);
    assert.deepEqual(problems({ integrations: { yellgo: { apiKey: 'has a space inside it' } } }), ['integrations.yellgo.apiKey:pattern']);
    assert.deepEqual(problems({ integrations: { yellgo: { apiKey: 'k'.repeat(257) } } }), ['integrations.yellgo.apiKey:maxLength']);
    assert.deepEqual(problems({ integrations: { yellgo: { apiKey: 'k'.repeat(16) }, qodeup: { apiKey: null } } }), []);
    assert.deepEqual(problems({ status: false, trash: true }), ['status:unknown', 'trash:unknown']);
    assert.deepEqual(problems({ name: '' }), ['name:minLength']);
    assert.deepEqual(problems({ description: '' }), ['description:minLength']);
  });
});

describe('integrations in the reading and in the changes', () => {
  it('never reads the inert placeholder of the legacy POS, in any spelling, and reads the keys set from what the database computed', () => {
    const states = (integrations: unknown, apiKeySet?: unknown) => read({ settings: { integrations }, apiKeySet }).group.integrations;
    for (const name of [INERT_INTEGRATION_KEY, INERT_INTEGRATION_VARIANT_KEY]) {
      const shown = states({ [name]: { status: true, apiKey: 'k'.repeat(20) } }, { [name]: true });
      assert.deepEqual(Object.keys(shown).sort(), [...PROVIDERS].sort());
      assert.deepEqual(shown.yellgo, { enabled: false, apiKeySet: false });
      assert.deepEqual(Object.keys(toResponse(read({ settings: { integrations: { [name]: { status: true } } } }).group, false).integrations).sort(), [...PROVIDERS].sort());
    }
    assert.deepEqual([...PROVIDERS], ['yellgo', 'leggimenu', 'plateform', 'cooperto', 'qodeup', 'statmanager']);
    const keys = states({ yellgo: { status: true } }, { yellgo: true, qodeup: 'yes', cooperto: false });
    assert.deepEqual([keys.yellgo.apiKeySet, keys.qodeup.apiKeySet, keys.cooperto.apiKeySet], [true, false, false]);
    assert.deepEqual(states({}, 'nope').yellgo.apiKeySet, false);
  });

  it('computes in the database whether each key is set, and never projects a key', () => {
    assert.deepEqual(Object.keys(API_KEY_SET_PROJECTION).sort(), PROVIDERS.map((provider) => `apiKeySet.${provider}`).sort());
    assert.ok(!Object.keys(GROUP_PROJECTION).some((key) => key.endsWith('apiKey')));
    assert.ok(!Object.keys(GROUP_PROJECTION).some((key) => key.toLowerCase().includes(INERT_INTEGRATION_KEY)));
    assert.ok(API_KEY_PATTERN.test('x'.repeat(16)) && !API_KEY_PATTERN.test('x y'.repeat(8)));
  });

  it('counts a key as a change when it is new, or removed while there was one', () => {
    const without = read({ settings: {} }).group;
    const withKey = read({ settings: {}, apiKeySet: { yellgo: true } }).group;
    const body = (apiKey: string | null | undefined, enabled?: boolean) => validate(patchGroupBody, { integrations: { yellgo: { ...(apiKey === undefined ? {} : { apiKey }), ...(enabled === undefined ? {} : { enabled }) } } }, '(body)');
    const key = 'k'.repeat(16);
    assert.deepEqual(changesOf(without, body(key)), { integrations: { yellgo: { apiKey: key } } });
    assert.deepEqual(changesOf(withKey, body(key)), { integrations: { yellgo: { apiKey: key } } });
    assert.deepEqual(changesOf(without, body(null)), {});
    assert.deepEqual(changesOf(withKey, body(null)), { integrations: { yellgo: { apiKey: null } } });
    assert.deepEqual(changesOf(without, body(null, true)), { integrations: { yellgo: { enabled: true } } });
    assert.deepEqual(changesOf(without, body(key, true)), { integrations: { yellgo: { enabled: true, apiKey: key } } });
    assert.deepEqual(changesOf(without, body(undefined)), {});
    assert.deepEqual(changesOf(without, body(undefined, false)), {});
    assert.deepEqual(changeSnapshot(withKey)['integrationKeysConfigured'], Object.fromEntries(PROVIDERS.map((provider) => [provider, provider === 'yellgo'])));
  });
});

describe('the keys of the integrations the server generates', () => {
  const body = (integrations: unknown) => validate(patchGroupBody, { integrations }, '(body)');
  const states = (integrations: Record<string, unknown>, keys: Record<string, boolean> = {}) => read({ settings: { integrations }, apiKeySet: keys }).group;
  const sequence = () => {
    let next = 0;
    return () => `generated-key-${String(next++).padStart(4, '0')}`;
  };

  it('needs a key where the integration is on after the change and has none, and only for the providers the request names', () => {
    const group = states({ yellgo: { status: true }, leggimenu: { status: true }, cooperto: { status: false }, qodeup: { status: true } }, { qodeup: true });
    const needing = (integrations: unknown) => providersNeedingKey(group, body(integrations));
    assert.deepEqual(needing({ yellgo: {} }), ['yellgo'], 'on, no key, named');
    assert.deepEqual(needing({ yellgo: { enabled: true } }), ['yellgo']);
    assert.deepEqual(needing({ cooperto: { enabled: true } }), ['cooperto'], 'turned on');
    assert.deepEqual(needing({ cooperto: {} }), [], 'off and stays off');
    assert.deepEqual(needing({ cooperto: { enabled: false } }), []);
    assert.deepEqual(needing({ yellgo: { enabled: false } }), [], 'turned off');
    assert.deepEqual(needing({ qodeup: {} }), [], 'a key that is stored is never regenerated on its own');
    assert.deepEqual(needing({ qodeup: { enabled: true } }), []);
    assert.deepEqual(needing({ qodeup: { apiKey: null } }), ['qodeup'], 'removing the key of an integration that stays on asks for a new one');
    assert.deepEqual(needing({ qodeup: { enabled: true, apiKey: null } }), ['qodeup']);
    assert.deepEqual(needing({ qodeup: { enabled: false, apiKey: null } }), [], 'removing the key of an integration turned off is a removal');
    assert.deepEqual(needing({ cooperto: { enabled: true, apiKey: null } }), ['cooperto']);
    assert.deepEqual(needing({ yellgo: { apiKey: 'k'.repeat(16) } }), [], 'a key set by hand stays');
    assert.deepEqual(needing({ cooperto: { enabled: true, apiKey: 'k'.repeat(16) } }), []);
    assert.deepEqual(needing({ leggimenu: {}, yellgo: {}, qodeup: {} }), ['yellgo', 'leggimenu'], 'in the order of the list of providers');
    assert.deepEqual(providersNeedingKey(group, validate(patchGroupBody, { name: 'N' }, '(body)')), [], 'a request with no integration');
  });

  it('puts a generated key in the body in place of whatever the request had for those providers, and leaves the others alone', () => {
    const request = body({ yellgo: { enabled: true, apiKey: null }, leggimenu: { enabled: true }, cooperto: { apiKey: 'k'.repeat(16) } });
    const next = sequence();
    const generated = withGeneratedKeys(request, ['yellgo', 'leggimenu'], next);
    assert.deepEqual(generated.integrations, { yellgo: { enabled: true, apiKey: 'generated-key-0000' }, leggimenu: { enabled: true, apiKey: 'generated-key-0001' }, cooperto: { apiKey: 'k'.repeat(16) } });
    assert.deepEqual(request.integrations?.yellgo, { enabled: true, apiKey: null }, 'the request is not changed');
    assert.equal(withGeneratedKeys(request, [], next), request);
    assert.deepEqual(withGeneratedKeys(validate(patchGroupBody, { name: 'N' }, '(body)'), ['yellgo'], next).integrations, {});
  });

  it('takes the key out of the body for the providers that lost the race, and nothing else', () => {
    const request = body({ yellgo: { enabled: true, apiKey: null }, cooperto: { apiKey: 'k'.repeat(16) } });
    assert.deepEqual(withoutKeys(request, ['yellgo']).integrations, { yellgo: { enabled: true }, cooperto: { apiKey: 'k'.repeat(16) } });
    assert.equal(withoutKeys(request, []), request);
  });

  it('writes a generated key only if the stored one is still absent, and refuses to guard what the change does not carry', () => {
    const key = 'g'.repeat(43);
    const now = new Date(1);
    assert.deepEqual(toLegacyUpdate({ integrations: { yellgo: { apiKey: key } } }, now, ['yellgo']), { $set: { 'settings.integrations.yellgo.apiKey': key, updateDate: now }, requireAbsent: ['settings.integrations.yellgo.apiKey'] });
    assert.deepEqual(toLegacyUpdate({ integrations: { yellgo: { apiKey: key } } }, now), { $set: { 'settings.integrations.yellgo.apiKey': key, updateDate: now } });
    // Switched on with no key in the change: the stored key must still be there. Key removed with no change of status: the integration must still be off.
    assert.deepEqual(toLegacyUpdate({ integrations: { yellgo: { enabled: true } } }, now), { $set: { 'settings.integrations.yellgo.status': true, updateDate: now }, requirePresent: ['settings.integrations.yellgo.apiKey'] });
    assert.deepEqual(toLegacyUpdate({ integrations: { yellgo: { apiKey: null } } }, now), { $set: { 'settings.integrations.yellgo.apiKey': null, updateDate: now }, requireOff: ['settings.integrations.yellgo.status'] });
    assert.equal(toLegacyUpdate({ integrations: { yellgo: { enabled: false, apiKey: null } } }, now).requireOff, undefined);
    assert.equal(toLegacyUpdate({ integrations: { yellgo: { enabled: true, apiKey: key } } }, now).requirePresent, undefined);
    assert.throws(() => toLegacyUpdate({ integrations: { yellgo: { enabled: true } } }, now, ['yellgo']), /carries no key/);
    assert.throws(() => toLegacyUpdate({ integrations: { yellgo: { apiKey: null } } }, now, ['yellgo']), /carries no key/);
    assert.throws(() => toLegacyUpdate({}, now, ['yellgo']), /carries no key/);
    assert.deepEqual(toLegacyUpdate({ trashed: false }, now).$unset, { trashDate: '' });
  });

  it('generates 256 random bits as 43 URL-safe characters that satisfy the pattern of the keys, never twice the same', () => {
    const keys = new Set(Array.from({ length: 50 }, generateIntegrationKey));
    assert.equal(keys.size, 50);
    for (const key of keys) {
      assert.match(key, /^[A-Za-z0-9_-]{43}$/);
      assert.ok(API_KEY_PATTERN.test(key));
    }
  });

  it('reads a key only from the projected path, and only if it is a valid key', () => {
    const valid = 'v'.repeat(20);
    const document = (integrations: unknown) => ({ settings: { integrations } });
    assert.equal(readIntegrationKey(document({ yellgo: { apiKey: valid } }), 'yellgo'), valid);
    assert.equal(readIntegrationKey(document({ yellgo: { apiKey: valid } }), 'qodeup'), null);
    for (const junk of ['', 'short', 'has a space in the middle', 5, null, ['x'], { a: 1 }, undefined]) {
      assert.equal(readIntegrationKey(document({ yellgo: { apiKey: junk } }), 'yellgo'), null, String(junk));
    }
    for (const container of [undefined, null, 'x', [], { yellgo: null }, { yellgo: 'x' }]) {
      assert.equal(readIntegrationKey(document(container), 'yellgo'), null);
    }
    for (const settings of [undefined, null, 'x', []]) {
      assert.equal(readIntegrationKey({ settings }, 'yellgo'), null);
    }
    assert.equal(readIntegrationKey({}, 'yellgo'), null);
  });

  it('accepts as the provider of the read only one of the list, anything else is a validation error', () => {
    for (const provider of PROVIDERS) {
      assert.deepEqual(validate(integrationKeyParams, { groupId: 'x', provider }, 'params').provider, provider);
    }
    for (const provider of [INERT_INTEGRATION_KEY, INERT_INTEGRATION_VARIANT_KEY, 'nope', '', 'YELLGO', 'yellgo ', 5, null, undefined, ['yellgo'], { a: 1 }, '__proto__', 'constructor']) {
      assert.throws(() => validate(integrationKeyParams, { groupId: 'x', provider }, 'params'), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
    }
  });
});

describe('what a request changes and who may send it', () => {
  const { group } = read({ settings: { cash: true, languages: 'it;en', stats: { openingTime: '06:00', timeSlots: [{ start: 0, end: 23 }] }, integrations: { yellgo: { status: true } } } });
  const patch = (value: unknown) => validate(patchGroupBody, value, '(body)');

  it('reports only real differences', () => {
    assert.deepEqual(
      changesOf(group, patch({ name: 'group-001', description: 'Fixture group 001', languages: ['it', 'en'], statsSettings: { openingTime: '06:00', compressProductsCategories: false, timeSlots: [{ from: '00:00', to: '24:00' }] }, features: { cash: true, rooms: false }, integrations: { yellgo: { enabled: true } }, demo: false })),
      {},
    );
    assert.deepEqual(
      changesOf(group, patch({ name: 'New', description: null, languages: ['en'], statsSettings: { openingTime: null, compressProductsCategories: true, timeSlots: [] }, features: { cash: false, rooms: true }, integrations: { yellgo: { enabled: false }, qodeup: { enabled: true } }, demo: true })),
      {
        name: 'New',
        description: null,
        languages: ['en'],
        statsSettings: { openingTime: null, compressProductsCategories: true, timeSlots: [] },
        features: { cash: false, rooms: true },
        integrations: { yellgo: { enabled: false }, qodeup: { enabled: true } },
        demo: true,
      },
    );
  });

  it('reports the profiling window of the CRM only when it changes', () => {
    assert.deepEqual(changesOf(group, patch({ statsSettings: { crmProfilingMonths: 12 } })), {});
    assert.deepEqual(changesOf(group, patch({ statsSettings: { crmProfilingMonths: 6 } })), { statsSettings: { crmProfilingMonths: 6 } });
  });

  it('allows each role its fields (D-13) and nothing to a role that is not listed', () => {
    const all = patch({ name: 'N', description: null, languages: [], statsSettings: {}, features: {}, integrations: {}, demo: true });
    assert.deepEqual(forbiddenFields('PSA', all), []);
    assert.deepEqual(forbiddenFields('D', all), ['demo']);
    assert.deepEqual(forbiddenFields('SA', all), ['features', 'integrations', 'demo']);
    assert.deepEqual(forbiddenFields('CA', patch({ name: 'N' })), ['name']);
    assert.deepEqual(forbiddenFields('SA', patch({ name: 'N' })), []);
  });
});

describe('requireFeature', () => {
  const run = (features: Record<string, boolean>) => {
    let continued = false;
    const res = { locals: { groupAccess: { features } } } as unknown as Response;
    try {
      requireFeature('cash')({} as Request, res, () => void (continued = true));
    } catch (error) {
      return (error as AppError).code;
    }
    return continued ? 'next' : 'stopped';
  };

  it('lets the request through only when the feature is on', () => {
    assert.equal(run({ cash: true }), 'next');
    assert.equal(run({ cash: false }), 'FEATURE_DISABLED');
    assert.equal(run({}), 'FEATURE_DISABLED');
    assert.equal(new AppError('FEATURE_DISABLED').status, 403);
  });
});

