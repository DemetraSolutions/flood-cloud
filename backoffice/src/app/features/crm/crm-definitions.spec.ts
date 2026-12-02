import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import {
  CRM_AUTO_TAG,
  CRM_TAG,
  crmAutoTag,
  crmCatalog,
  crmFilter,
  crmSegment,
  crmTag,
} from '../../../testing/crm';
import { signIn } from '../../../testing/session';
import { STATS_GROUP } from '../../../testing/stats';
import { ReferenceStore } from '../../core/reference/reference-store';
import { StatsFilters } from '../stats/stats-filters';
import { CrmDefinitions } from './crm-definitions';

const GROUP = STATS_GROUP;
const OTHER = '665f1c2e9b1d4a0012ab34b2';
const PLACE_A = '665f1c2e9b1d4a0012ab3421';
const PLACE_B = '665f1c2e9b1d4a0012ab3422';
const ITEM = '665f1c2e9b1d4a0012ab3777';

const base = (group = GROUP) => `${API}/v1/groups/${group}/crm`;

@Component({ providers: [StatsFilters, CrmDefinitions], template: '' })
class Host {
  readonly defs = inject(CrmDefinitions);
}

async function settle(): Promise<void> {
  TestBed.tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  TestBed.tick();
}

async function open(options: { permissions?: string[]; url?: string; answer?: boolean } = {}) {
  const page = vi.fn(async (_group: string) => ({
    data: [
      { id: PLACE_A, name: 'Bar Roma' },
      { id: PLACE_B, name: 'Bar Milano' },
    ],
    page: { limit: 100, next: null },
  }));
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      { provide: ReferenceStore, useValue: { page } },
      provideRouter([
        { path: 'groups/:groupId/crm', component: Host },
        { path: 'nogroup', component: Host },
      ]),
    ],
  });
  signIn({ role: 'SA', permissions: options.permissions ?? [] });
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(options.url ?? `/groups/${GROUP}/crm`, Host);
  await settle();
  const defs = host.defs;
  const answer = async (
    group = GROUP,
    data: { catalog?: unknown; tags?: unknown; segments?: unknown } = {},
  ) => {
    backend()
      .expectOne(`${base(group)}/rule-catalog`)
      .flush({ data: data.catalog ?? crmCatalog() });
    backend()
      .expectOne(`${base(group)}/tags`)
      .flush({ data: data.tags ?? [] });
    backend()
      .expectOne(`${base(group)}/segments`)
      .flush({ data: data.segments ?? [] });
    await settle();
  };
  if (options.answer !== false && options.url === undefined) {
    await answer();
  }
  return { defs, harness, answer, page };
}

/** Lets the pending HTTP call of a write be issued, answers it and returns its promise result. */
async function respond<T>(
  call: Promise<T>,
  url: string,
  method: string,
  data: unknown,
  options: { status?: number; headers?: Record<string, string> } = {},
) {
  await settle();
  const request = backend().expectOne(url);
  expect(request.request.method).toBe(method);
  request.flush(data === undefined ? null : { data }, {
    status: options.status ?? 200,
    statusText: 'OK',
    headers: options.headers,
  });
  await settle();
  return { request: request.request, result: await call };
}

afterEach(() => backend().verify());

describe('CrmDefinitions reads', () => {
  it('reads the catalog, the tags and the segments of the group of the URL', async () => {
    const { defs, answer } = await open({ answer: false });
    expect(defs.catalog()).toBeNull();
    expect(defs.tags()).toEqual([]);
    expect(defs.segments()).toEqual([]);
    expect(defs.loading()).toBe(true);
    const manual = crmTag();
    const automatic = crmAutoTag();
    await answer(GROUP, {
      tags: [manual, automatic],
      segments: [crmSegment()],
    });
    expect(defs.loading()).toBe(false);
    expect(defs.error()).toBeNull();
    expect(defs.catalog()?.profilingMonths).toBe(12);
    expect(defs.tags()).toEqual([manual, automatic]);
    expect(defs.segments()).toEqual([crmSegment()]);
    expect(defs.manualTags()).toEqual([manual]);
    expect(defs.tagsById().get(CRM_AUTO_TAG)).toEqual(automatic);
    expect(defs.tagsById().get('nope')).toBeUndefined();
  });

  it('reads the stores the user may read', async () => {
    const { defs, page } = await open();
    expect(page).toHaveBeenCalledWith(GROUP, 'places', { limit: 100, cursor: null });
    expect(defs.places().map((place) => place.name)).toEqual(['Bar Roma', 'Bar Milano']);
  });

  it('reads nothing while there is no group in the URL', async () => {
    const { defs, page } = await open({ url: '/nogroup' });
    expect(defs.catalog()).toBeNull();
    expect(defs.places()).toEqual([]);
    expect(page).not.toHaveBeenCalled();
    expect(defs.stale()).toEqual([]);
  });

  it('reads again, for the new group, when the group changes', async () => {
    const { defs, harness, answer } = await open();
    await harness.navigateByUrl(`/groups/${OTHER}/crm`);
    await settle();
    await answer(OTHER, { tags: [crmTag({ name: 'Altro' })] });
    expect(defs.tags().map((tag) => tag.name)).toEqual(['Altro']);
  });

  it.each([
    ['tags', 'tags'],
    ['segments', 'segments'],
    ['catalog', 'rule-catalog'],
  ])('reports the failure of the read of the %s', async (_name, path) => {
    const { defs } = await open({ answer: false });
    for (const one of ['rule-catalog', 'tags', 'segments']) {
      const request = backend().expectOne(`${base()}/${one}`);
      if (one === path) {
        request.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      } else {
        request.flush({ data: one === 'rule-catalog' ? crmCatalog() : [] });
      }
    }
    await settle();
    expect(defs.error()).not.toBeNull();
  });

  it('reads again what is asked for', async () => {
    const { defs } = await open();
    defs.reloadTags();
    await settle();
    backend().expectOne(`${base()}/tags`).flush({ data: [crmTag()] });
    await settle();
    expect(defs.tags()).toHaveLength(1);

    defs.reloadSegments();
    await settle();
    backend().expectOne(`${base()}/segments`).flush({ data: [crmSegment()] });
    await settle();
    expect(defs.segments()).toHaveLength(1);

    defs.reload();
    await settle();
    backend().expectOne(`${base()}/tags`).flush({ data: [] });
    backend().expectOne(`${base()}/segments`).flush({ data: [] });
    backend().expectOne(`${base()}/rule-catalog`).flush({ data: crmCatalog() });
    await settle();
    expect(defs.tags()).toEqual([]);
  });
});

describe('CrmDefinitions permissions', () => {
  it('follows the permissions of the user', async () => {
    const full = await open({ permissions: ['crm:manage', 'crm:tag'] });
    expect(full.defs.canManage()).toBe(true);
    expect(full.defs.canTag()).toBe(true);
  });

  it('is read only without them', async () => {
    const { defs } = await open();
    expect(defs.canManage()).toBe(false);
    expect(defs.canTag()).toBe(false);
  });
});

describe('CrmDefinitions places and stale', () => {
  it('names the stores the user may read and counts the others', async () => {
    const { defs } = await open();
    expect(defs.placesOf([PLACE_B, 'hidden-1', 'hidden-2'])).toEqual({
      names: ['Bar Milano'],
      others: 2,
    });
    expect(defs.placesOf([])).toEqual({ names: [], others: 0 });
  });

  it('keeps what the last read found stale, replaced by the next one', async () => {
    const { defs } = await open();
    const stale = [{ kind: 'tag', id: CRM_TAG, reason: 'gone' }] as never;
    expect(defs.stale()).toEqual([]);
    defs.noteStale(stale);
    expect(defs.stale()).toEqual(stale);
    defs.noteStale(undefined);
    expect(defs.stale()).toEqual([]);
  });

  it('remembers the stale ones per group', async () => {
    const { defs, harness, answer } = await open();
    const stale = [{ kind: 'tag', id: CRM_TAG, reason: 'gone' }] as never;
    defs.noteStale(stale);
    await harness.navigateByUrl(`/groups/${OTHER}/crm`);
    await settle();
    await answer(OTHER);
    expect(defs.stale()).toEqual([]);
    defs.noteStale(stale);
    expect(defs.stale()).toEqual(stale);
  });
});

describe('CrmDefinitions writes', () => {
  it('reads a tag and a segment with their version', async () => {
    const { defs } = await open();
    const tag = await respond(
      defs.readTag(ITEM),
      `${base()}/tags/${ITEM}`,
      'GET',
      crmTag(),
      { headers: { ETag: '"1"' } },
    );
    expect(tag.result).toEqual({ item: crmTag(), etag: '"1"' });
    const segment = await respond(defs.readSegment(ITEM), `${base()}/segments/${ITEM}`, 'GET', crmSegment());
    expect(segment.result).toEqual({ item: crmSegment(), etag: null });
  });

  it('encodes the id in the URL', async () => {
    const { defs } = await open();
    const { request } = await respond(defs.readTag('a/b'), `${base()}/tags/a%2Fb`, 'GET', crmTag());
    expect(request.url).toBe(`${base()}/tags/a%2Fb`);
  });

  it('creates a tag and a segment with the idempotency key', async () => {
    const { defs } = await open();
    const tag = await respond(
      defs.createTag({ name: 'Amico' }, 'key-1'),
      `${base()}/tags`,
      'POST',
      crmTag(),
      { status: 201, headers: { ETag: '"1"' } },
    );
    expect(tag.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(tag.request.body).toEqual({ name: 'Amico' });
    expect(tag.result).toEqual({ item: crmTag(), etag: '"1"' });
    const segment = await respond(
      defs.createSegment({ name: 'S' }, 'key-2'),
      `${base()}/segments`,
      'POST',
      crmSegment(),
      { status: 201 },
    );
    expect(segment.request.headers.get('Idempotency-Key')).toBe('key-2');
    expect(segment.result.etag).toBeNull();
  });

  it('changes a tag and a segment with the version read in If-Match', async () => {
    const { defs } = await open();
    const tag = await respond(
      defs.updateTag(ITEM, { name: 'Nuovo' }, '"1"'),
      `${base()}/tags/${ITEM}`,
      'PATCH',
      crmTag({ name: 'Nuovo' }),
      { headers: { ETag: '"2"' } },
    );
    expect(tag.request.headers.get('If-Match')).toBe('"1"');
    expect(tag.request.body).toEqual({ name: 'Nuovo' });
    expect(tag.result.etag).toBe('"2"');
    const segment = await respond(
      defs.updateSegment(ITEM, { name: 'S' }, '"3"'),
      `${base()}/segments/${ITEM}`,
      'PATCH',
      crmSegment(),
    );
    expect(segment.request.headers.get('If-Match')).toBe('"3"');
  });

  it('changes without If-Match when there is no version', async () => {
    const { defs } = await open();
    const tag = await respond(defs.updateTag(ITEM, {}, null), `${base()}/tags/${ITEM}`, 'PATCH', crmTag());
    expect(tag.request.headers.has('If-Match')).toBe(false);
  });

  it('deletes with the version, or without it', async () => {
    const { defs } = await open();
    const tag = await respond(defs.deleteTag(ITEM, '"1"'), `${base()}/tags/${ITEM}`, 'DELETE', undefined, {
      status: 204,
    });
    expect(tag.request.headers.get('If-Match')).toBe('"1"');
    const segment = await respond(
      defs.deleteSegment(ITEM, null),
      `${base()}/segments/${ITEM}`,
      'DELETE',
      undefined,
      { status: 204 },
    );
    expect(segment.request.headers.has('If-Match')).toBe(false);
    const versioned = await respond(
      defs.deleteSegment(ITEM, '"9"'),
      `${base()}/segments/${ITEM}`,
      'DELETE',
      undefined,
      { status: 204 },
    );
    expect(versioned.request.headers.get('If-Match')).toBe('"9"');
  });

  it('adds the library of tags and reads the tags again', async () => {
    const { defs } = await open();
    const added = { added: [crmTag()], skipped: ['vip'] };
    const { request, result } = await respond(defs.addTagLibrary(), `${base()}/tags/library`, 'POST', added);
    expect(request.body).toEqual({});
    expect(request.headers.has('Idempotency-Key')).toBe(false);
    expect(result).toEqual(added);
    backend().expectOne(`${base()}/tags`).flush({ data: [crmTag()] });
    await settle();
    expect(defs.tags()).toHaveLength(1);
  });

  it('adds the library of segments and reads the segments again', async () => {
    const { defs } = await open();
    const added = { added: [crmSegment()], skipped: [] };
    const { result } = await respond(defs.addSegmentLibrary(), `${base()}/segments/library`, 'POST', added);
    expect(result).toEqual(added);
    backend().expectOne(`${base()}/segments`).flush({ data: [crmSegment()] });
    await settle();
    expect(defs.segments()).toHaveLength(1);
  });

  it('previews a rule and a filter', async () => {
    const { defs } = await open();
    const filter = crmFilter({ measure: 'visits', operator: 'gte', value: 3, window: 'window' });
    const rule = { mode: 'dynamic' as const, placeIds: [], filter };
    const preview = { count: 4, sample: [{ id: 'c1', name: 'Mario' }] };
    const tag = await respond(defs.previewTag(rule), `${base()}/tags/preview`, 'POST', preview);
    expect(tag.request.body).toEqual({ rule });
    expect(tag.result).toEqual(preview);
    const segment = await respond(defs.previewSegment(filter), `${base()}/segments/preview`, 'POST', preview);
    expect(segment.request.body).toEqual({ filter });
  });

  it('tags one customer and many customers', async () => {
    const { defs } = await open();
    const one = await respond(
      defs.tagCustomer('c1', [CRM_TAG], ['t2']),
      `${base()}/customer/tags`,
      'POST',
      { customerId: 'c1', tags: [CRM_TAG] },
    );
    expect(one.request.body).toEqual({ customerId: 'c1', add: [CRM_TAG], remove: ['t2'] });
    expect(one.request.headers.has('Idempotency-Key')).toBe(false);
    const many = await respond(
      defs.tagCustomers(['c1', 'c2'], [CRM_TAG], [], 'key-9'),
      `${base()}/customers/tags`,
      'POST',
      { applied: 1, notFound: 1, skipped: 0 },
    );
    expect(many.request.body).toEqual({ customerIds: ['c1', 'c2'], add: [CRM_TAG], remove: [] });
    expect(many.request.headers.get('Idempotency-Key')).toBe('key-9');
    expect(many.result).toEqual({ applied: 1, notFound: 1, skipped: 0 });
  });
});
