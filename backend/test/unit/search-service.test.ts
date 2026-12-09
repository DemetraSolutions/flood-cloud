import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import type { SearchRead } from '../../src/shared/http/search-rank.ts';
import type { Permission } from '../../src/shared/security/rbac/permissions.ts';
import { frozenSet } from '../../src/shared/security/frozen.ts';
import { FEATURES } from '../../src/modules/groups/features.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../src/shared/security/scope/principal.ts';
import { createSearchService } from '../../src/modules/search/search.service.ts';
import type { SearchServiceDeps } from '../../src/modules/search/search.service.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const document = (fields: Document = {}): Document => ({ _id: new ObjectId(), ...fields });
const none: SearchRead = { exact: [], named: [] };

/** The fakes of the reads of every type, which count their calls and answer what the test sets. */
function fakes(answers: Partial<Record<'products' | 'contacts' | 'cards' | 'companies' | 'companiesAll' | 'places' | 'placesAll' | 'users' | 'groups' | 'dealers', SearchRead | Error>> = {}) {
  const calls: string[] = [];
  const arguments_: Record<string, unknown[]> = {};
  const answer = (name: keyof typeof answers, args: unknown[]): Promise<SearchRead> => {
    calls.push(name);
    arguments_[name] = args;
    const given = answers[name] ?? none;
    return given instanceof Error ? Promise.reject(given) : Promise.resolve(given);
  };
  const holders = new Map<string, { items: Document[]; count: number }>();
  const deps: SearchServiceDeps = {
    products: { search: (...args) => answer('products', args) },
    contacts: { search: (...args) => answer('contacts', args) },
    cards: { search: (...args) => answer('cards', args) },
    holders: {
      cardCodesOfContactsNamed: async (...args) => (calls.push('cardCodes'), (arguments_['cardCodes'] = args), ['HOLDER1']),
      cardHolders: async (...args) => (calls.push('cardHolders'), (arguments_['cardHolders'] = args), holders),
    },
    companies: { search: (...args) => answer('companies', args), searchAll: (...args) => answer('companiesAll', args) },
    places: { search: (...args) => answer('places', args), searchAll: (...args) => answer('placesAll', args) },
    users: { search: (...args) => answer('users', args) },
    userReader: { findById: async () => ({ user: { language: 'en' } }) as never },
    groups: { search: (...args) => answer('groups', args) },
    dealers: { search: (...args) => answer('dealers', args) },
  };
  return { deps, calls, arguments_, holders };
}

const off = Object.fromEntries(FEATURES.map((feature) => [feature, false])) as GroupAccess['features'];
const accessOf = (features: Partial<GroupAccess['features']> = {}): GroupAccess => ({ groupId: fixtureId('group', 1), clusterId: 'cluster0' as never, crossGroup: false, features: { ...off, ...features } });
const only = (role: 'SA' | 'PSA' | 'D', ...permissions: Permission[]): AuthPrincipal => principalOf(role, { permissions: frozenSet(permissions) });
const types = (result: { sections: ReadonlyArray<{ type: string }> }): string[] => result.sections.map((section) => section.type);

describe('the service of the global search of one group', () => {
  it('queries a type only when the caller may read it, and leaves the other ones out of the answer', async () => {
    const found = fakes({ products: { exact: [], named: [document({ __title: 'Espresso', code: 'E1' })] }, companies: { exact: [], named: [document({ name: 'Bar' })] } });
    const service = createSearchService(found.deps);
    const result = await service.searchGroup(only('SA', 'products:read', 'companies:read'), accessOf(), 'es');
    assert.deepEqual(found.calls.sort(), ['companies', 'products']);
    assert.deepEqual(types(result), ['products', 'companies']);
    assert.deepEqual(result.partial, []);

    const nothing = fakes();
    const empty = await createSearchService(nothing.deps).searchGroup(only('SA', 'users:read'), accessOf(), 'es');
    assert.deepEqual(nothing.calls, ['users']);
    assert.deepEqual(empty, { sections: [], partial: [] });

    const nobody = fakes();
    assert.deepEqual(await createSearchService(nobody.deps).searchGroup(only('SA', 'groups:read'), accessOf(), 'es'), { sections: [], partial: [] });
    assert.deepEqual(nobody.calls, []);
  });

  it('answers the types in the fixed order, whatever the one they finish in, and only the ones that found something', async () => {
    const one = { exact: [], named: [document({ name: 'x' })] };
    const found = fakes({ products: one, contacts: one, cards: { exact: [document({ code: 'C1' })], named: [] }, companies: one, places: one, users: one });
    const result = await createSearchService(found.deps).searchGroup(principalOf('SA'), accessOf(), 'x');
    assert.deepEqual(types(result), ['products', 'contacts', 'fidelityCards', 'companies', 'places', 'users']);
    assert.deepEqual(found.arguments_['users']?.[1], 'x');
    const some = fakes({ places: one });
    assert.deepEqual(types(await createSearchService(some.deps).searchGroup(principalOf('SA'), accessOf(), 'x')), ['places']);
  });

  it('puts the records found by a code first, leaves out the ones found twice, shows five and tells when there are more', async () => {
    const docs = Array.from({ length: 7 }, (_, index) => document({ name: `N${String(index)}` }));
    const found = fakes({ companies: { exact: [docs[0]!, docs[1]!], named: [docs[1]!, docs[2]!, docs[3]!, docs[4]!, docs[5]!, docs[6]!] } });
    const [section] = (await createSearchService(found.deps).searchGroup(only('SA', 'companies:read'), accessOf(), 'n')).sections;
    assert.deepEqual(section!.items.map((item) => [item.title, item.match]), [['N0', 'code'], ['N1', 'code'], ['N2', 'name'], ['N3', 'name'], ['N4', 'name']]);
    assert.equal(section!.more, true);
    const exactly = fakes({ companies: { exact: [], named: docs.slice(0, 5) } });
    assert.equal((await createSearchService(exactly.deps).searchGroup(only('SA', 'companies:read'), accessOf(), 'n')).sections[0]!.more, false);
    // Six names that are all the codes found: the same six records, so there is one more than the ones shown.
    const same = fakes({ companies: { exact: docs.slice(0, 6), named: docs.slice(0, 6) } });
    assert.equal((await createSearchService(same.deps).searchGroup(only('SA', 'companies:read'), accessOf(), 'n')).sections[0]!.items.length, 5);
  });

  it('reports the type that went over the time limit as partial, in the order of the types, and still answers the others', async () => {
    const limit = new MongoServerError({ message: 'operation exceeded time limit', code: 50 });
    const found = fakes({ products: limit, contacts: { exact: [], named: [document({ name: 'Mario' })] }, companies: new AppError('SERVICE_UNAVAILABLE'), places: limit });
    const result = await createSearchService(found.deps).searchGroup(only('SA', 'products:read', 'contacts:read', 'companies:read', 'places:read'), accessOf(), 'ma');
    assert.deepEqual(result.partial, ['products', 'companies', 'places']);
    assert.deepEqual(types(result), ['contacts']);
  });

  it('does not swallow any other failure', async () => {
    for (const failure of [new Error('database down'), new AppError('FORBIDDEN'), new MongoServerError({ message: 'other', code: 13 })]) {
      const found = fakes({ places: failure, companies: { exact: [], named: [document({ name: 'x' })] } });
      await assert.rejects(createSearchService(found.deps).searchGroup(only('SA', 'places:read', 'companies:read'), accessOf(), 'x'), failure);
    }
  });

  it('searches the products of the families whose feature is on, in the language of the user, and refuses a user that vanished', async () => {
    const families = async (features: Partial<GroupAccess['features']>): Promise<unknown> => {
      const found = fakes();
      await createSearchService(found.deps).searchGroup(only('SA', 'products:read'), accessOf(features), 'es');
      assert.deepEqual(found.arguments_['products']?.slice(3, 4), ['en']);
      return found.arguments_['products']?.[4];
    };
    assert.deepEqual(await families({}), ['products']);
    assert.deepEqual(await families({ services: true }), ['products', 'services']);
    assert.deepEqual(await families({ productsVariants: true, tobaccosGamesMonopoly: true }), ['products', 'tgm', 'modifiers'].sort((a, b) => ['products', 'services', 'modifiers', 'tgm'].indexOf(a) - ['products', 'services', 'modifiers', 'tgm'].indexOf(b)));
    const lost = fakes();
    lost.deps.userReader.findById = async () => null;
    await assert.rejects(createSearchService(lost.deps).searchGroup(only('SA', 'products:read'), accessOf(), 'es'), (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND');
  });

  it('shows the cards with the name of their holders, and asks nothing about holders when there is no card', async () => {
    const found = fakes({ cards: { exact: [document({ code: 'HOLDER1' }), document({ code: 'NOHOLDER' }), document({ code: 5 }), document({ code: 'HIDDEN' })], named: [] } });
    found.holders.set('HOLDER1', { items: [{ name: 'Mario', surname: 'Rossi' }], count: 1 });
    found.holders.set('HIDDEN', { items: [{ name: 'x'.repeat(0) }], count: 1 });
    const [section] = (await createSearchService(found.deps).searchGroup(only('SA', 'fidelity:read'), accessOf(), 'holder')).sections;
    assert.deepEqual(section!.items.map((item) => item.subtitle), ['Mario Rossi', null, null, null]);
    assert.deepEqual(found.arguments_['cardHolders']?.slice(2), [['HOLDER1', 'NOHOLDER', 'HIDDEN'], false, 1500]);
    assert.deepEqual(found.arguments_['cardCodes']?.slice(2), ['holder', 1500]);
    assert.deepEqual(found.arguments_['cards']?.slice(2), ['holder', ['HOLDER1']]);
    const empty = fakes();
    await createSearchService(empty.deps).searchGroup(only('SA', 'fidelity:read'), accessOf(), 'zz');
    assert.deepEqual(empty.calls, ['cardCodes', 'cards']);
  });
});

describe('the service of the global search across groups', () => {
  it('answers the platform with every type it may read and with the group of what it found', async () => {
    const found = fakes({
      groups: { exact: [], named: [document({ name: 'Gruppo' })] },
      dealers: { exact: [document({ businessName: 'Dealer', vatNumber: 'IT1' })], named: [] },
      companiesAll: { exact: [], named: [document({ name: 'Bar', groupId: new ObjectId() })] },
      placesAll: { exact: [], named: [document({ name: 'Sede', groupId: new ObjectId() })] },
      users: { exact: [], named: [document({ userName: 'anna', groupId: null })] },
    });
    const result = await createSearchService(found.deps).searchAll(principalOf('PSA'), 'a');
    assert.deepEqual(types(result), ['groups', 'dealers', 'companies', 'places', 'users']);
    assert.deepEqual(found.calls.sort(), ['companiesAll', 'dealers', 'groups', 'placesAll', 'users']);
    assert.ok(result.sections.slice(2).every((section) => section.items.every((item) => 'groupId' in item)));
    assert.ok(!('groupId' in result.sections[0]!.items[0]!));
  });

  it('never queries what the caller may not read (a dealer cannot read the dealers) and refuses every other role', async () => {
    const found = fakes();
    await createSearchService(found.deps).searchAll(principalOf('D', { dealerGroupIds: [fixtureId('group', 1)] }), 'a');
    assert.deepEqual(found.calls.sort(), ['companiesAll', 'groups', 'placesAll', 'users']);
    for (const role of ['SA', 'CA', 'PA', 'E'] as const) {
      const refused = fakes();
      await assert.rejects(createSearchService(refused.deps).searchAll(principalOf(role), 'a'), (error: unknown) => error instanceof AppError && error.code === 'FORBIDDEN');
      assert.deepEqual(refused.calls, []);
    }
    const limited = fakes();
    assert.deepEqual(await createSearchService(limited.deps).searchAll(only('PSA', 'dealers:read'), 'a'), { sections: [], partial: [] });
    assert.deepEqual(limited.calls, ['dealers']);
  });
});
