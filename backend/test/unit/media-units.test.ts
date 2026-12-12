import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Double, ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { StorageError } from '../../src/infrastructure/gcs/index.ts';
import type { MediaStorage } from '../../src/infrastructure/gcs/index.ts';
import { IMAGE_SIZE_NAMES } from '../../src/modules/media/image.types.ts';
import { filesHostOf, imageUrls, newFileDocument, toImage, toLogoSource } from '../../src/modules/media/media.mapper.ts';
import type { MediaRepository } from '../../src/modules/media/media.repository.ts';
import { createMediaService, imageVersion } from '../../src/modules/media/media.service.ts';
import type { MediaService } from '../../src/modules/media/media.service.ts';
import type { AuthPrincipal } from '../../src/shared/security/scope/principal.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { memoryLogger } from '../helpers/app.ts';
import { image } from '../helpers/images.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';
import type { ActivityLog } from '../../src/shared/activity-log/activity-log.ts';

const VERSION_KEY = Buffer.alloc(32, 7);

const GROUP = fixtureId('group', 1);
const HEX = GROUP.toHexString();
const access = { groupId: GROUP, clusterId: 'cluster0', crossGroup: false, features: {} } as unknown as GroupAccess;

describe('files host', () => {
  it('accepts an https URL without credentials, query or fragment, without the trailing slash', () => {
    assert.equal(filesHostOf('https://files.example.test'), 'https://files.example.test');
    assert.equal(filesHostOf('https://files.example.test/'), 'https://files.example.test');
    assert.equal(filesHostOf('https://files.example.test/cdn//'), 'https://files.example.test/cdn');
    assert.equal(filesHostOf('https://files.example.test:8443/a/b'), 'https://files.example.test:8443/a/b');
  });

  it('gives null for anything else: not text, not a URL, not https, credentials, query, fragment', () => {
    for (const value of [undefined, null, 5, {}, '', 'files.example.test', 'http://files.example.test', 'ftp://x.test', 'https://user:pw@files.example.test', 'https://:pw@files.example.test', 'https://files.example.test/?a=1', 'https://files.example.test/#x', 'javascript:alert(1)']) {
      assert.equal(filesHostOf(value), null, String(value));
    }
  });
});

describe('image URLs and representation', () => {
  it('builds the five URLs with the basename encoded, or none without a host or a name', () => {
    const urls = imageUrls('https://cdn.test', HEX, 'a b#c.png')!;
    assert.deepEqual(Object.keys(urls), [...IMAGE_SIZE_NAMES]);
    assert.equal(urls.xl, `https://cdn.test/${HEX}/media/image/xl/a%20b%23c.png`);
    assert.equal(imageUrls(null, HEX, 'a.png'), null);
    assert.equal(imageUrls('https://cdn.test', HEX, ''), null);
    assert.equal(imageUrls('https://cdn.test', HEX, 5), null);
  });

  it('reads a complete document and a poor one without failing', () => {
    const id = new ObjectId();
    const full: Document = { _id: id, basename: 'a.png', name: 'N', title: 'T', alt: 'A', companyId: new ObjectId('0123456789abcdef01234567'), extension: 'png', mimetype: 'image/png', insertDate: new Date('2024-01-02T03:04:05.000Z') };
    assert.deepEqual(toImage(full, 'https://cdn.test', HEX, true), { id: id.toHexString(), name: 'N', title: 'T', alt: 'A', companyId: '0123456789abcdef01234567', extension: 'png', mimetype: 'image/png', createdAt: '2024-01-02T03:04:05.000Z', trashed: false, trashedAt: null, editable: true, urls: imageUrls('https://cdn.test', HEX, 'a.png') });
    assert.deepEqual(toImage({ _id: id, name: 'Only name', insertDate: new Date(Number.NaN) }, null, HEX, false), { id: id.toHexString(), name: 'Only name', title: 'Only name', alt: '', companyId: null, extension: '', mimetype: null, createdAt: null, trashed: false, trashedAt: null, editable: false, urls: null });
    // A document the legacy trashed has no date: it is trashed all the same.
    assert.deepEqual(toImage({ _id: id, trash: true }, null, HEX, false).trashedAt, null);
    assert.equal(toImage({ _id: id, trash: true }, null, HEX, false).trashed, true);
    assert.equal(toImage({ _id: id, trash: true, trashDate: new Date('2026-12-01T10:00:00.000Z') }, null, HEX, false).trashedAt, '2026-12-01T10:00:00.000Z');
    assert.equal(toImage({ _id: id, trash: false, trashDate: new Date('2026-12-01T10:00:00.000Z') }, null, HEX, false).trashedAt, null, 'a date left on a document that is not trashed is never shown');
    assert.deepEqual(toImage({ name: 5, title: 5, insertDate: 'x' }, null, HEX, false), { id: '', name: '', title: '', alt: '', companyId: null, extension: '', mimetype: null, createdAt: null, trashed: false, trashedAt: null, editable: false, urls: null });
  });

  it('builds the descriptor of a logo from a stored image, with the defaults of the legacy for what it lacks, and refuses a document that cannot be a logo', () => {
    const id = new ObjectId();
    const stored: Document = { _id: id, basename: 'a.png', extension: 'png', mimetype: 'image/png', filectime: new Double(1_700_000_000_000), name: 'N', title: 'T', alt: 'A', dirname: '/media/image' };
    const expected = { _id: id.toHexString(), basename: 'a.png', extension: 'png', filename: 'N', mimetype: 'image/png', title: 'T', alt: 'A', dirname: '/media/image', type: 'image', filectime: 1_700_000_000_000 };
    assert.deepEqual(toLogoSource(stored), expected);
    assert.deepEqual(toLogoSource({ _id: id, basename: 'a.png', extension: 'png', mimetype: 'image/png', filectime: 1_700_000_000_000 }), { ...expected, filename: 'a.png', title: 'a.png', alt: '' });
    assert.deepEqual(toLogoSource({ ...stored, dirname: 5, name: 5, title: 5, alt: 5 }), { ...expected, filename: 'a.png', title: 'a.png', alt: '' });
    assert.equal(toLogoSource({ ...stored, dirname: '/../0200000000000000000000ff/media/image' })?.dirname, '/media/image', 'the directory is never read from the document');
    assert.deepEqual(toLogoSource({ ...stored, filectime: 1_700_000_000_000 }), expected);
    const unsafe = ['../x.png', 'a/b.png', 'a\\b.png', 'a?b.png', 'a#b.png', 'a%2fb.png', '.hidden.png', 'a\nb.png', 'a\u0000b.png', 'x'.repeat(256), 'a..b.png'];
    for (const basename of unsafe) {
      assert.equal(toLogoSource({ ...stored, basename }), null, JSON.stringify(basename));
    }
    for (const mimetype of ['text/html', 'image/', 'image/svg xml', 'application/octet-stream', 'IMAGE', 'image/' + 'x'.repeat(70)]) {
      assert.equal(toLogoSource({ ...stored, mimetype }), null, mimetype);
    }
    for (const extension of ['p/ng', 'png.exe', '', 'x'.repeat(11)]) {
      assert.equal(toLogoSource({ ...stored, extension }), null, extension);
    }
    assert.ok(toLogoSource({ ...stored, mimetype: 'image/svg+xml' }) !== null, 'any image type of the legacy is accepted');
    for (const broken of [{ ...stored, _id: 'x' }, { ...stored, basename: undefined }, { ...stored, basename: '' }, { ...stored, extension: 5 }, { ...stored, mimetype: undefined }, { ...stored, filectime: 'x' }, { ...stored, filectime: undefined }]) {
      assert.equal(toLogoSource(broken), null);
    }
  });

  it('builds the document of a new image with the keys, the order and the types of the legacy', () => {
    const now = new Date('2024-11-13T10:00:00.123Z');
    const id = new ObjectId();
    const owner = new ObjectId();
    const company = new ObjectId();
    const document = newFileDocument({ id, groupId: GROUP, basename: 'a-1a2b3c4d.jpg', title: 'Caffè', extension: 'jpg', mimetype: 'image/jpeg', now, createdBy: owner, companyId: company });
    assert.deepEqual(Object.keys(document), ['_id', 'groupId', 'basename', 'name', 'extension', 'dirname', 'type', 'mimetype', 'filectime', 'alt', 'title', 'trash', 'insertDate', 'updateDate', 'createdBy', 'companyId']);
    assert.deepEqual([document['createdBy'], document['companyId']], [owner, company]);
    assert.equal(newFileDocument({ id, groupId: GROUP, basename: 'a.jpg', title: 'x', extension: 'jpg', mimetype: 'image/jpeg', now, createdBy: owner, companyId: null })['companyId'], null);
    assert.ok(document['filectime'] instanceof Double);
    assert.equal((document['filectime'] as Double).value, now.getTime());
    assert.deepEqual([document['name'], document['alt'], document['title'], document['dirname'], document['type'], document['trash'], document['insertDate'], document['updateDate']], ['Caffè', 'Caffè', 'Caffè', '/media/image', 'image', false, now, now]);
  });
});

describe('media service', () => {
  const COMPANY = new ObjectId('0123456789abcdef01234567');
  const OTHER = new ObjectId('0123456789abcdef01234568');
  const stored: Document = { _id: new ObjectId(), basename: 'a.png', name: 'N', extension: 'png', mimetype: 'image/png', filectime: 1_700_000_000_000 };
  const sa = (): AuthPrincipal => principalOf('SA', { groupId: GROUP });
  const ca = (): AuthPrincipal => principalOf('CA', { groupId: GROUP, companyIds: [COMPANY] });

  interface Setup {
    storage?: Partial<MediaStorage> | null;
    repository?: Partial<MediaRepository>;
    usable?: boolean;
    suffixes?: string[];
  }

  function setup(overrides: Setup = {}) {
    const calls: string[] = [];
    const inserted: Document[] = [];
    const filters: Array<Filter<Document>> = [];
    let generation = 0;
    const repository: MediaRepository = {
      insert: async (_p, _a, document) => void inserted.push(document),
      list: async (_p, _a, _params, visible, _trashed) => (filters.push(visible), { items: [stored], page: { limit: 50, next: null } }),
      findImage: async (_p, _a, _id, visible) => (filters.push(visible), stored),
      hasFile: async () => false,
      filesHost: async () => 'https://cdn.test',
      findAny: async (_p, _a, _id, visible) => (filters.push(visible), stored),
      update: async () => true,
      setTrash: async () => true,
      markDeleting: async () => true,
      removeTrashed: async () => true,
      trashedIds: async () => [],
      countTrashed: async () => 0,
      companiesOfPlaces: async () => [],
      usages: async () => [],
      sharesFile: async () => false,
      ...overrides.repository,
    };
    const storage: MediaStorage | null =
      overrides.storage === null
        ? null
        : {
            upload: async (name) => (calls.push(`upload ${name}`), { generation: String(++generation) }),
            remove: async (name, gen) => void calls.push(`remove ${name} ${gen}`),
            removeIfSame: async (name) => void calls.push(`removeIfSame ${name}`),
            removeByName: async (name) => void calls.push(`removeByName ${name}`),
            ...overrides.storage,
          };
    const { logger, events } = memoryLogger();
    const logged: Array<Record<string, unknown>> = [];
    const suffixes = [...(overrides.suffixes ?? [])];
    const service = createMediaService({
      repository,
      storage,
      logger,
      activityLog: { record: async (event: Record<string, unknown>) => void logged.push(event) } as unknown as ActivityLog,
      versionKey: VERSION_KEY,
      now: () => 1_731_490_000_000,
      randomSuffix: () => suffixes.shift() ?? 'deadbeef',
      companyUsable: async () => overrides.usable ?? true,
    });
    return { service, calls, inserted, events, filters, logged, repository };
  }

  const upload = async (service: MediaService, principal = sa(), companyId: ObjectId | null = null, name = 'a.png') => service.upload(principal, access, { buffer: await image('png', 400, 200), originalName: name }, companyId);
  const refusal = (code: string, details?: unknown) => (error: unknown) => error instanceof AppError && error.code === code && (details === undefined || JSON.stringify(error.details) === JSON.stringify(details));

  it('says whether the storage exists, and refuses to upload without it', async () => {
    assert.equal(setup().service.available, true);
    const off = setup({ storage: null });
    assert.equal(off.service.available, false);
    await assert.rejects(() => off.service.upload(sa(), access, { buffer: Buffer.alloc(1), originalName: 'a.png' }, null), refusal('SERVICE_UNAVAILABLE'));
  });

  it('refuses a file that is not an image by its bytes before touching the storage', async () => {
    const { service, calls } = setup();
    await assert.rejects(() => service.upload(sa(), access, { buffer: Buffer.from('<svg></svg>'), originalName: 'a.png' }, null), refusal('UNSUPPORTED_MEDIA_TYPE'));
    assert.deepEqual(calls, []);
  });

  it('uploads the five objects, then inserts the document with its owner, with the name built from the injected suffix', async () => {
    const { service, calls, inserted } = setup();
    const result = await upload(service, sa(), COMPANY, 'Logo Café.PNG');
    assert.equal(calls.length, 5);
    assert.deepEqual(calls.map((call) => call.replace(`upload ${HEX}/media/image/`, '')).sort(), IMAGE_SIZE_NAMES.map((size) => `${size}/logo-cafe-deadbeef.png`).sort());
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0]!['basename'], 'logo-cafe-deadbeef.png');
    assert.deepEqual([inserted[0]!['createdBy'], inserted[0]!['companyId']], [principalOf('SA').userId, COMPANY]);
    assert.deepEqual([result.entity.name, result.entity.title, result.entity.extension, result.entity.companyId, result.entity.urls?.s], ['Logo Café', 'Logo Café', 'png', COMPANY.toHexString(), `https://cdn.test/${HEX}/media/image/s/logo-cafe-deadbeef.png`]);
    assert.equal((await upload(service)).entity.companyId, null, 'an image of the whole group');
  });

  it('asks a company administrator for his company, and checks the company for everybody', async () => {
    const { service, calls } = setup();
    await assert.rejects(() => upload(service, ca(), null), refusal('VALIDATION_ERROR', [{ field: 'companyId', issue: 'required' }]));
    await assert.rejects(() => upload(service, ca(), OTHER), refusal('NOT_FOUND'));
    assert.equal((await upload(service, ca(), COMPANY)).entity.companyId, COMPANY.toHexString());
    const unusable = setup({ usable: false });
    await assert.rejects(() => upload(unusable.service, sa(), COMPANY), refusal('VALIDATION_ERROR', [{ field: 'companyId', issue: 'incorrect' }]));
    await assert.rejects(() => upload(unusable.service, ca(), COMPANY), refusal('VALIDATION_ERROR', [{ field: 'companyId', issue: 'incorrect' }]));
    assert.deepEqual(unusable.calls, [], 'nothing is decoded or stored for a company that cannot be used');
    assert.equal(calls.length, 5);
  });

  it('rolls back only what it stored, by generation, when an upload fails, and logs by operation, reason and status only', async () => {
    const failing = setup({
      storage: {
        upload: async (name) => {
          if (name.includes('/m/')) {
            throw new StorageError('upload', 'status', 503);
          }
          return { generation: name.includes('/xs/') ? '11' : '12' };
        },
        remove: async (name, gen) => {
          if (name.includes('/xs/')) {
            throw new Error('plain failure with https://secret.example/token');
          }
          void gen;
        },
      },
    });
    await assert.rejects(() => upload(failing.service), refusal('SERVICE_UNAVAILABLE'));
    assert.equal(failing.inserted.length, 0);
    assert.deepEqual(
      failing.events.map((event) => [event['msg'], event['operation'], event['reason'], event['status']]),
      [
        ['an uploaded object could not be removed after a failed upload', 'unknown', 'unknown', null],
        ['image upload to the storage failed', 'upload', 'status', 503],
      ],
    );
    assert.equal(JSON.stringify(failing.events).includes('secret.example'), false);
  });

  it('removes with the generation the objects it stored, and checks the bytes of the ones whose outcome is unknown', async () => {
    const calls: string[] = [];
    const { service } = setup({
      storage: {
        upload: async (name) => {
          if (name.includes('/s/')) {
            throw new StorageError('upload', 'timeout');
          }
          if (name.includes('/l/')) {
            throw new StorageError('upload', 'exists', 412);
          }
          return { generation: `g-${name.split('/')[3]!}` };
        },
        remove: async (name, gen) => void calls.push(`remove ${name.split('/')[3]!} ${gen}`),
        removeIfSame: async (name) => void calls.push(`removeIfSame ${name.split('/')[3]!}`),
      },
      suffixes: ['aaaaaaaa', 'bbbbbbbb'],
    });
    await assert.rejects(() => upload(service), refusal('SERVICE_UNAVAILABLE'));
    // First try: three stored (removed by generation), one unknown (checked by its bytes), one taken (left alone) -> another name; the second try fails the same way.
    assert.equal(calls.filter((call) => call.startsWith('remove ')).length, 6);
    assert.equal(calls.filter((call) => call.startsWith('removeIfSame')).length, 2);
    assert.ok(calls.includes('remove xs g-xs') && calls.includes('remove xl g-xl'));
    assert.equal(calls.some((call) => call.endsWith(' l') || call.includes('remove l ')), false, 'the object that was taken is never removed');
  });

  it('tries another name once when the name is taken, and succeeds', async () => {
    let taken = true;
    const { service, inserted, calls } = setup({
      storage: {
        upload: async (name) => {
          if (taken && name.includes('/xl/')) {
            taken = false;
            throw new StorageError('upload', 'exists', 412);
          }
          return { generation: '1' };
        },
      },
      suffixes: ['11111111', '22222222'],
    });
    await upload(service);
    assert.equal(inserted[0]!['basename'], 'a-22222222.png');
    assert.ok(calls.some((call) => call.startsWith('remove ') && call.includes('a-11111111')), 'the four objects stored under the first name are removed');
  });

  it('removes the objects and rethrows when the insert fails and the document is not there', async () => {
    const failure = new Error('insert failed');
    const { service, calls } = setup({ repository: { insert: async () => Promise.reject(failure) } });
    await assert.rejects(() => upload(service), (error: unknown) => error === failure);
    assert.equal(calls.filter((call) => call.startsWith('remove ')).length, 5);
  });

  it('keeps everything when the insert failed but the document is there (the answer was lost), and when that cannot be checked', async () => {
    const failure = new Error('lost answer');
    const present = setup({ repository: { insert: async () => Promise.reject(failure), hasFile: async () => true } });
    const result = await upload(present.service);
    assert.equal(result.entity.name, 'a');
    assert.equal(present.calls.filter((call) => !call.startsWith('upload')).length, 0);
    const unknown = setup({ repository: { insert: async () => Promise.reject(failure), hasFile: async () => Promise.reject(new Error('down')) } });
    await assert.rejects(() => upload(unknown.service), (error: unknown) => error === failure);
    assert.equal(unknown.calls.filter((call) => !call.startsWith('upload')).length, 0, 'objects of a document that may exist are kept');
    assert.equal(unknown.events.at(-1)?.['msg'], 'the result of a failed image insert could not be checked, the uploaded objects are kept');
  });

  it('shows a company administrator the images of the whole group and of his companies, and gives the logo source with the owner rule', async () => {
    const { service, filters } = setup();
    await service.list(ca(), access, {} as never);
    await service.list(sa(), access, { companyId: COMPANY } as never);
    await service.list(sa(), access, { trashed: true } as never);
    await service.list(ca(), access, { trashed: true } as never);
    await service.get(ca(), access, new ObjectId());
    await service.get(sa(), access, new ObjectId());
    const shared = { $or: [{ companyId: null }, { companyId: { $in: [COMPANY] } }] };
    assert.deepEqual(filters[0], { $and: [shared] });
    assert.deepEqual(filters[1], { $and: [{}, { companyId: COMPANY }] });
    assert.deepEqual(filters[2], { $and: [{}] });
    assert.deepEqual(filters[3], { $and: [{ companyId: { $in: [COMPANY] } }] }, 'the trash is the one of what he manages');
    assert.deepEqual(filters[4], shared);
    assert.deepEqual(filters[5], {});
    assert.equal((await service.logoSource(ca(), access, new ObjectId(), COMPANY))?.basename, 'a.png');
    assert.deepEqual(filters[6], { $or: [{ companyId: COMPANY }, { companyId: null }] });
    assert.equal((await service.logoSource(ca(), access, new ObjectId(), null))?.basename, 'a.png');
    assert.deepEqual(filters[7], { companyId: null }, 'on a creation only the images of the whole group');
    assert.equal((await service.logoSource(sa(), access, new ObjectId(), null))?.basename, 'a.png');
    assert.deepEqual(filters[8], {});
  });

  it('lists, reads one and gives the logo source', async () => {
    const { service } = setup();
    const listing = await service.list(sa(), access, {} as never);
    assert.equal(listing.items[0]?.name, 'N');
    assert.equal(listing.items[0]?.editable, true);
    assert.deepEqual(listing.page, { limit: 50, next: null });
    assert.equal((await service.get(sa(), access, new ObjectId())).entity.name, 'N');
    const missing = setup({ repository: { findImage: async () => null, findAny: async () => null } }).service;
    await assert.rejects(() => missing.get(sa(), access, new ObjectId()), refusal('NOT_FOUND'));
    assert.equal(await missing.logoSource(sa(), access, new ObjectId(), COMPANY), null);
  });

  describe('the paths that the routes cannot reach, and the races', () => {
    const CLIENT = { requestId: 'req-1', ip: null } as never;
    const own: Document = { _id: new ObjectId(), basename: 'own.png', name: 'Own', extension: 'png', mimetype: 'image/png', filectime: 1_700_000_000_000, companyId: COMPANY, updateDate: new Date(1000), trash: false };
    const trashedOwn: Document = { ...own, trash: true, trashDate: new Date(900) };
    const tagOf = (document: Document): string => imageVersion(document, VERSION_KEY);
    const storeFor = (): AuthPrincipal => ({ ...sa(), scope: { kind: 'store', groupId: GROUP, companyId: COMPANY, placeId: new ObjectId() } }) as unknown as AuthPrincipal;
    const noneFor = (): AuthPrincipal => principalOf('E', { groupId: GROUP });

    it('gives nothing to a scope without a perimeter (a store, an employee) and chooses no image for a store', async () => {
      for (const [principal, source] of [[storeFor(), null], [noneFor(), toLogoSource(stored)]] as const) {
        const { service, filters } = setup();
        await service.list(principal, access, {} as never);
        await service.trashedIds(principal, access, 10, null);
        await service.countTrashed(principal, access);
        assert.ok(filters.length >= 1);
        assert.deepEqual(await service.imageSource(principal, access, new ObjectId()), source);
      }
      const seen: Array<Filter<Document>> = [];
      const { service } = setup({ repository: { list: async (_p, _a, _params, visible) => (seen.push(visible), { items: [], page: { limit: 50, next: null } }), trashedIds: async (_p, _a, _l, _after, manageable) => (seen.push(manageable), []), countTrashed: async (_p, _a, manageable) => (seen.push(manageable), 0) } });
      await service.list(noneFor(), access, {} as never);
      await service.trashedIds(noneFor(), access, 10, null);
      await service.countTrashed(noneFor(), access);
      assert.deepEqual(seen, [{ $and: [{ _id: { $in: [] } }] }, { _id: { $in: [] } }, { _id: { $in: [] } }], 'the filter matches nothing');
    });

    it('reports a write that lost a race as a 409, and tells it from the wrong state in the bulk trash', async () => {
      const racing = (overrides: Partial<MediaRepository>) => setup({ repository: { findAny: async () => own, ...overrides } }).service;
      await assert.rejects(() => racing({ setTrash: async () => false }).trash(sa(), access, own['_id'] as ObjectId, tagOf(own), CLIENT), refusal('CONFLICT'));
      await assert.rejects(() => racing({ update: async () => false }).update(sa(), access, own['_id'] as ObjectId, tagOf(own), { name: 'Other' }, CLIENT), refusal('CONFLICT'));
      const bulk = await racing({ setTrash: async () => false }).trashMany(sa(), access, [own['_id'] as ObjectId], CLIENT);
      assert.deepEqual(bulk.results, [{ id: (own['_id'] as ObjectId).toHexString(), outcome: 'skipped', issue: 'conflict' }]);
      const gone = setup({ repository: { findAny: async () => trashedOwn, removeTrashed: async () => false } }).service;
      await assert.rejects(() => gone.remove(sa(), access, own['_id'] as ObjectId, tagOf(trashedOwn), CLIENT), refusal('CONFLICT'));
    });

    it('leaves the deletion for good to who sees every image, even when the permission was given to someone else', async () => {
      const { service, calls } = setup({ repository: { findAny: async () => trashedOwn } });
      await assert.rejects(() => service.remove(ca(), access, own['_id'] as ObjectId, tagOf(trashedOwn), CLIENT), refusal('FORBIDDEN'));
      const bulk = await service.deleteFromTrash(ca(), access, own['_id'] as ObjectId, CLIENT);
      assert.deepEqual(bulk, { done: false, issue: 'forbidden' });
      assert.deepEqual(calls, []);
    });

    it('marks the image as being deleted before it touches the storage, deletes it by the new version, and refuses when a restore came first', async () => {
      const marks: unknown[] = [];
      const deletes: unknown[] = [];
      const { service, calls } = setup({ repository: { findAny: async () => trashedOwn, markDeleting: async (_p, _a, _id, now, read) => (marks.push([now, read]), true), removeTrashed: async (_p, _a, _id, read) => (deletes.push(read), true) } });
      await service.remove(sa(), access, own['_id'] as ObjectId, tagOf(trashedOwn), CLIENT);
      assert.deepEqual(marks, [[new Date(1_731_490_000_000), { updateDate: new Date(1000) }]]);
      assert.deepEqual(deletes, [{ updateDate: new Date(1_731_490_000_000) }]);
      assert.equal(calls.length, 5);
      const lost = setup({ repository: { findAny: async () => trashedOwn, markDeleting: async () => false } });
      await assert.rejects(() => lost.service.remove(sa(), access, own['_id'] as ObjectId, tagOf(trashedOwn), CLIENT), refusal('CONFLICT'));
      assert.deepEqual(lost.calls, [], 'no object is removed');
    });

    it('refuses to restore or change an image whose deletion has started, tells the trash page it is not restorable, and trashes again without the mark', async () => {
      const deleting: Document = { ...trashedOwn, deletingAt: new Date(1500), updateDate: new Date(1500) };
      const { service, calls } = setup({ repository: { findAny: async () => deleting } });
      const details = [{ field: 'trash', issue: 'deleting' }];
      await assert.rejects(() => service.restore(sa(), access, own['_id'] as ObjectId, tagOf(deleting), CLIENT), refusal('CONFLICT', details));
      await assert.rejects(() => service.update(sa(), access, own['_id'] as ObjectId, tagOf(deleting), { name: 'X' }, CLIENT), refusal('CONFLICT', details));
      assert.deepEqual(await service.restoreFromTrash(sa(), access, own['_id'] as ObjectId, CLIENT), { done: false, issue: 'notTrashed' });
      assert.deepEqual(calls, []);
      const live = setup({ repository: { findAny: async () => ({ ...own, deletingAt: new Date(500) }) } });
      const result = await live.service.trash(sa(), access, own['_id'] as ObjectId, tagOf({ ...own, deletingAt: new Date(500) }), CLIENT);
      assert.equal(result.entity.trashed, true);
    });

    it('shows an image as editable only to who manages it and also holds a permission that changes images', async () => {
      const permissions = (...held: string[]) => new Set(held) as never;
      const readOnly = principalOf('SA', { groupId: GROUP, permissions: permissions('products:read', 'companies:read') });
      const byProducts = principalOf('SA', { groupId: GROUP, permissions: permissions('products:read', 'products:update') });
      const byCompanies = principalOf('SA', { groupId: GROUP, permissions: permissions('companies:read', 'companies:update') });
      const { service } = setup({ repository: { findAny: async () => own } });
      const flags = async (principal: AuthPrincipal) => [(await service.list(principal, access, {} as never)).items[0]!.editable, (await service.get(principal, access, new ObjectId())).entity.editable];
      assert.deepEqual(await flags(readOnly), [false, false]);
      assert.deepEqual(await flags(byProducts), [true, true]);
      assert.deepEqual(await flags(byCompanies), [true, true]);
      const caWrites = principalOf('CA', { groupId: GROUP, companyIds: [COMPANY], permissions: permissions('companies:update') });
      assert.equal((await service.get(caWrites, access, new ObjectId())).entity.editable, true);
      assert.equal((await setup({ repository: { findAny: async () => ({ ...own, companyId: null }) } }).service.get(caWrites, access, new ObjectId())).entity.editable, false, 'the whole group is not his to manage');
    });

    it('records the address of the client in the activity log only when there is one', async () => {
      const { service, logged } = setup({ repository: { findAny: async () => own } });
      await service.trash(sa(), access, own['_id'] as ObjectId, tagOf(own), { requestId: 'req-2', ip: '203.0.113.7' } as never);
      assert.equal(logged[0]!['ip'], '203.0.113.7');
      const quiet = setup({ repository: { findAny: async () => own } });
      await quiet.service.trash(sa(), access, own['_id'] as ObjectId, tagOf(own), CLIENT);
      assert.equal('ip' in quiet.logged[0]!, false, 'no address, no key');
    });

    it('refuses to delete for good without the storage, after the checks', async () => {
      const { service } = setup({ storage: null, repository: { findAny: async () => trashedOwn } });
      await assert.rejects(() => service.remove(sa(), access, own['_id'] as ObjectId, tagOf(trashedOwn), CLIENT), refusal('SERVICE_UNAVAILABLE'));
    });
  });

  it('stops an upload at its deadline and builds the random suffix from the system by default', async () => {
    const calls: string[] = [];
    const { logger } = memoryLogger();
    const service = createMediaService({
      repository: setup().repository,
      storage: { upload: async (name, _b, _t, options) => (calls.push(name), options?.signal?.aborted === false ? { generation: '1' } : { generation: '0' }), remove: async () => {}, removeIfSame: async () => {}, removeByName: async () => {} },
      logger,
      activityLog: { record: async () => {} } as unknown as ActivityLog,
      versionKey: VERSION_KEY,
      now: Date.now,
      companyUsable: async () => true,
      uploadDeadlineMs: 5000,
      rollbackDeadlineMs: 5000,
    });
    await service.upload(sa(), access, { buffer: await image('png'), originalName: 'x.png' }, null);
    assert.match(calls[0]!, /\/media\/image\/(?:xs|s|m|l|xl)\/x-[0-9a-f]{8}\.png$/);
  });
});
