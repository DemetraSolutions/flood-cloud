import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { backend, errorBody } from '../../../testing/api';
import {
  CRM_AUTO_TAG,
  CRM_GROUP,
  CRM_PLACE,
  CRM_TAG,
  crmAutoTag,
  crmFilter,
  crmTag,
  crmUrl,
  openCrm,
  squash,
} from '../../../testing/crm';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { CrmDefinitions } from './crm-definitions';
import { CrmTag } from './crm-definitions.types';

const URL = `/groups/${CRM_GROUP}/crm/tags`;
const OUTSIDE = '665f1c2e9b1d4a0012ab3999';
const OUTSIDE_2 = '665f1c2e9b1d4a0012ab399a';

async function open(tags: CrmTag[] = [], permissions = ['crm:read', 'crm:manage']) {
  const page = await openCrm(URL, { permissions, definitions: { tags } });
  const content = () => page.root.querySelector('section.content') as HTMLElement;
  const rows = () =>
    [...content().querySelectorAll('fc-data-table tbody tr')].map((row) =>
      [...row.children].map((cell) => squash(cell)),
    );
  const button = (text: string) =>
    [...content().querySelectorAll('button')].find((b) => squash(b) === text);
  const link = (text: string) =>
    [...content().querySelectorAll('a')].find((a) => squash(a) === text);
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => `${t.kind}: ${t.message}`);
  const definitions = () =>
    page.harness.routeDebugElement!.injector.get(CrmDefinitions);
  return { ...page, content, rows, button, link, toasts, definitions };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
});

describe('CrmTags', () => {
  it('lists the tags with their kind, mode and stores', async () => {
    const { rows, content } = await open([
      crmTag({ description: 'Gli amici' }),
      crmAutoTag(),
      crmAutoTag({
        id: '665f1c2e9b1d4a0012ab3503',
        name: 'Guadagnato',
        rule: {
          mode: 'earned',
          placeIds: [CRM_PLACE],
          filter: crmFilter({ measure: 'visits', operator: 'gte', value: 3, window: '30d' }),
        },
      }),
    ]);
    expect(
      [...content().querySelectorAll('fc-data-table thead th')].map((th) => squash(th)),
    ).toEqual([
      'CRM.TAGS.COLUMN.NAME',
      'CRM.TAGS.COLUMN.KIND',
      'CRM.TAGS.COLUMN.PLACES',
      'CRM.TAGS.COLUMN.STATE',
    ]);
    expect(rows()).toEqual([
      ['AmicoGli amici', 'CRM.TAGS.KIND.manual', '–', ''],
      ['Abituale', 'CRM.TAGS.MODE.dynamic', 'CRM.TAGS.PLACES_ALL', ''],
      ['Guadagnato', 'CRM.TAGS.MODE.earned', 'Bar Roma', ''],
    ]);
    expect(content().textContent).toContain('CRM.TAGS.DEFINITION.earned');
  });

  it('names the stores the user reads and counts the others', async () => {
    const { rows } = await open([
      crmAutoTag({
        rule: {
          mode: 'dynamic',
          placeIds: [CRM_PLACE, OUTSIDE, OUTSIDE_2],
          filter: crmFilter({ measure: 'visits', operator: 'gte', value: 3, window: '30d' }),
        },
      }),
      crmAutoTag({
        id: '665f1c2e9b1d4a0012ab3504',
        name: 'Fuori',
        rule: {
          mode: 'dynamic',
          placeIds: [OUTSIDE],
          filter: crmFilter({ measure: 'visits', operator: 'gte', value: 3, window: '30d' }),
        },
      }),
    ]);
    expect(rows().map((row) => row[2])).toEqual([
      'Bar Roma + CRM.TAGS.PLACES_OTHERS {"count":2}',
      'CRM.TAGS.PLACES_OTHERS {"count":1}',
    ]);
  });

  it('marks a tag that is unavailable and the stale ones the reads found', async () => {
    const { rows, definitions, settle } = await open([
      crmAutoTag({ unavailable: true }),
      crmTag({ id: '665f1c2e9b1d4a0012ab3505', name: 'Altro' }),
    ]);
    definitions().noteStale([
      { kind: 'tag', id: CRM_AUTO_TAG, reason: 'place' },
      { kind: 'tag', id: CRM_AUTO_TAG, reason: 'window' },
      { kind: 'segment', id: CRM_AUTO_TAG, reason: 'tag' },
      { kind: 'tag', id: CRM_TAG, reason: 'product' },
    ]);
    await settle();
    expect(rows().map((row) => row[3])).toEqual([
      'CRM.TAGS.UNAVAILABLECRM.STALE.placeCRM.STALE.window',
      '',
    ]);
  });

  it('draws a color the palette does not know as gray', async () => {
    const { content } = await open([crmTag({ color: 'magenta' })]);
    expect(content().querySelector('fc-crm-tag-chip')!.getAttribute('data-color')).toBe('gray');
  });

  it('shows the empty state', async () => {
    const { content } = await open([]);
    expect(content().textContent).toContain('CRM.TAGS.EMPTY');
    expect(content().textContent).toContain('CRM.TAGS.EMPTY_MESSAGE');
  });

  it('gives the administrator the new, edit and library actions', async () => {
    const { link, button, content } = await open([crmTag()]);
    expect(link('CRM.TAGS.NEW')!.getAttribute('href')).toBe(`${URL}/new`);
    expect(button('CRM.TAGS.LIBRARY')).toBeDefined();
    const edit = content().querySelector('fc-data-table tbody a')!;
    expect(edit.getAttribute('href')).toBe(`${URL}/${CRM_TAG}`);
  });

  it('shows the list read only to who cannot manage', async () => {
    const { link, button, content, rows } = await open([crmTag()], ['crm:read']);
    expect(link('CRM.TAGS.NEW')).toBeUndefined();
    expect(button('CRM.TAGS.LIBRARY')).toBeUndefined();
    expect(content().querySelector('fc-data-table tbody a')).toBeNull();
    expect(rows()[0][0]).toBe('Amico');
  });

  it('adds the suggested tags, says how many and reads the list again', async () => {
    const { button, toasts, settle, content } = await open([]);
    button('CRM.TAGS.LIBRARY')!.click();
    await settle();
    const sent = backend().expectOne(crmUrl('tags/library'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual({});
    sent.flush({ data: { added: [crmTag()], skipped: ['a', 'b'] } });
    await settle();
    backend().expectOne(crmUrl('tags')).flush({ data: [crmTag()] });
    await settle();
    expect(toasts()).toEqual(['success: CRM.TAGS.LIBRARY_DONE {"added":1,"skipped":2}']);
    expect(content().querySelectorAll('fc-data-table tbody tr')).toHaveLength(1);
  });

  it('says so when the library fails', async () => {
    const { button, toasts, settle } = await open([]);
    button('CRM.TAGS.LIBRARY')!.click();
    await settle();
    backend()
      .expectOne(crmUrl('tags/library'))
      .flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await settle();
    expect(toasts()).toEqual(['error: ERRORS.API.INTERNAL_ERROR']);
    expect(button('CRM.TAGS.LIBRARY')!.hasAttribute('disabled')).toBe(false);
  });

  it('shows the failure of the read with its request id, and reads again on retry', async () => {
    const { definitions, settle, content, button, flushDefinitions } = await open([]);
    definitions().reloadTags();
    await settle();
    backend()
      .expectOne(crmUrl('tags'))
      .flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-77' },
      });
    await settle();
    expect(content().querySelector('fc-error-state')!.textContent).toContain(
      'ERRORS.API.INTERNAL_ERROR',
    );
    expect(content().querySelector('.request-id')!.textContent).toContain('req-77');
    button('COMMON.RETRY')!.click();
    await settle();
    await flushDefinitions();
    expect(content().querySelector('fc-error-state')).toBeNull();
  });

  it('shows the generic message for a failure the API did not describe, with no request id', async () => {
    const { definitions, settle, content } = await open([]);
    const real = definitions() as unknown as { tagsResource: { reload(): void } };
    const old = real.tagsResource;
    old.reload();
    await settle();
    real.tagsResource = { error: signal(new Error('boom')) } as never;
    backend()
      .expectOne(crmUrl('tags'))
      .flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await settle();
    expect(content().querySelector('fc-error-state')!.textContent).toContain(
      'ERRORS.GENERIC.MESSAGE',
    );
    expect(content().querySelector('.request-id')).toBeNull();
  });
});
