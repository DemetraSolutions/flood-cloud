import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { MAX_REPORTED_USAGES } from '../../src/modules/media/image.types.ts';
import { createImageUsages, nameOf } from '../../src/modules/media/media.usages.ts';
import { findMirrorCardsUsingImage } from '../../src/shared/security/scope/group-mirror.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';

const GROUP = new ObjectId('0123456789abcdef01234500');
const IMAGE = new ObjectId('0123456789abcdef01234599');

/** Databases whose collections answer with the documents given by name (the group database and the common one alike). */
function fakeDatabases(cards: Record<string, Document[]>, group: Document | null): { databases: Databases; reads: string[] } {
  const reads: string[] = [];
  const collection = (name: string) => ({
    find: () => ({ toArray: async () => (reads.push(name), cards[name] ?? []) }),
    findOne: async () => (reads.push(name), group),
  });
  const database = { collection };
  return { databases: { common: () => database, group: () => database } as unknown as Databases, reads };
}

describe('nameOf', () => {
  it('reads a text, or the first non-empty text of an object of languages, cut to a length', () => {
    assert.equal(nameOf('  Caffè  '), 'Caffè');
    assert.equal(nameOf({ it: ' ', en: 'Coffee' }), 'Coffee');
    assert.equal(nameOf({ it: '', en: 5 }), null);
    assert.equal(nameOf(['x']), null);
    assert.equal(nameOf(null), null);
    assert.equal(nameOf(7), null);
    assert.equal(nameOf('x'.repeat(300))!.length, 100);
  });
});

describe('createImageUsages', () => {
  it('names the cards of every kind, the ids of whatever type, and the catalogues with a prize that uses the image', async () => {
    const sa = principalOf('SA', { groupId: GROUP });
    const access = (await accessFor(sa, GROUP))!;
    const { databases } = fakeDatabases(
      {
        products: [{ _id: new ObjectId('0123456789abcdef01234501'), name: { it: 'Caffè' }, code: 'C-1' }],
        products_categories: [{ _id: 'text-id', name: 'Bevande' }],
        products_brands: [{ _id: 12, name: 'Marca' }],
        products_departments: [{ _id: { odd: true }, name: null }],
        companies: [{ _id: new ObjectId('0123456789abcdef01234502'), name: 'Azienda' }],
        places: [{ _id: new ObjectId('0123456789abcdef01234503'), name: 'Bar' }],
      },
      {
        fidelity: {
          prizeCatalogues: [
            'junk',
            null,
            { id: 'a', name: 'No prizes' },
            { id: 'b', name: 'Other', prizes: [null, { medias: null }, { medias: { images: { main: { _id: 'else' } } } }] },
            { id: 'c', name: 'By hex', prizes: [{ medias: { images: { main: { _id: IMAGE.toHexString() } } } }] },
            { _id: new ObjectId('0123456789abcdef01234504'), prizes: [{ medias: { images: { main: { _id: IMAGE } } } }] },
            { prizes: [{ medias: { images: { main: { _id: IMAGE } } } }] },
          ],
        },
      },
    );
    const found = await createImageUsages(databases)(sa, access, IMAGE);
    assert.deepEqual(found, [
      { kind: 'products', id: '0123456789abcdef01234501', name: 'Caffè', code: 'C-1' },
      { kind: 'categories', id: 'text-id', name: 'Bevande', code: null },
      { kind: 'brands', id: '12', name: 'Marca', code: null },
      { kind: 'departments', id: '', name: null, code: null },
      { kind: 'companies', id: '0123456789abcdef01234502', name: 'Azienda', code: null },
      { kind: 'places', id: '0123456789abcdef01234503', name: 'Bar', code: null },
      { kind: 'prizeCatalogues', id: 'c', name: 'By hex', code: null },
      { kind: 'prizeCatalogues', id: '0123456789abcdef01234504', name: null, code: null },
      { kind: 'prizeCatalogues', id: '', name: null, code: null },
    ]);
  });

  it('knows no catalogue when the group has none, and stops reading once it has enough uses', async () => {
    const sa = principalOf('SA', { groupId: GROUP });
    const access = (await accessFor(sa, GROUP))!;
    for (const group of [null, {}, { fidelity: { prizeCatalogues: 'x' } }]) {
      assert.deepEqual(await createImageUsages(fakeDatabases({}, group).databases)(sa, access, IMAGE), []);
    }
    const many = Array.from({ length: MAX_REPORTED_USAGES }, (_, index) => ({ _id: `p${String(index)}`, name: 'P' }));
    const { databases, reads } = fakeDatabases({ products: many }, null);
    assert.equal((await createImageUsages(databases)(sa, access, IMAGE)).length, MAX_REPORTED_USAGES);
    assert.deepEqual(reads, ['products'], 'nothing else is read');
  });
});

describe('findMirrorCardsUsingImage', () => {
  it('refuses a path that is not the one of a descriptor, a missing image and a limit that is not positive, before any read', async () => {
    const sa = principalOf('SA', { groupId: GROUP });
    const access = (await accessFor(sa, GROUP))!;
    const databases = { common: () => assert.fail('no read') } as unknown as Databases;
    const good = ['medias.images.logoKiosk._id'];
    await assert.rejects(findMirrorCardsUsingImage(sa, access, databases, 'places', ['name'], [IMAGE], 5), /needs the paths/);
    await assert.rejects(findMirrorCardsUsingImage(sa, access, databases, 'places', ['medias.images.$x._id'], [IMAGE], 5), /needs the paths/);
    await assert.rejects(findMirrorCardsUsingImage(sa, access, databases, 'places', [], [IMAGE], 5), /needs the paths/);
    await assert.rejects(findMirrorCardsUsingImage(sa, access, databases, 'places', good, [], 5), /needs the paths/);
    await assert.rejects(findMirrorCardsUsingImage(sa, access, databases, 'places', good, [IMAGE], 0), /positive limit/);
    await assert.rejects(findMirrorCardsUsingImage(sa, access, databases, 'companies', good, [IMAGE], 1.5), /positive limit/);
  });
});
