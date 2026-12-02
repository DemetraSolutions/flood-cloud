import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { backend, errorBody } from '../../../testing/api';
import {
  CRM_GROUP,
  CRM_SEGMENT,
  crmSegment,
  crmUrl,
  openCrm,
  squash,
} from '../../../testing/crm';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { CrmDefinitions } from './crm-definitions';
import { CrmSegmentDefinition } from './crm-definitions.types';

const URL = `/groups/${CRM_GROUP}/crm/segments`;

async function open(
  segments: CrmSegmentDefinition[] = [],
  permissions = ['crm:read', 'crm:manage'],
) {
  const page = await openCrm(URL, { permissions, definitions: { segments } });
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
  const definitions = () => page.harness.routeDebugElement!.injector.get(CrmDefinitions);
  return { ...page, content, rows, button, link, toasts, definitions };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
});

describe('CrmSegments', () => {
  it('lists the segments with their description and the link that opens the customers', async () => {
    const { rows, content, link } = await open([
      crmSegment(),
      crmSegment({ id: '665f1c2e9b1d4a0012ab3602', name: 'Senza nota', description: null }),
    ]);
    expect(
      [...content().querySelectorAll('fc-data-table thead th')].map((th) => squash(th)),
    ).toEqual(['CRM.SEGMENTS.COLUMN.NAME', 'CRM.SEGMENTS.COLUMN.DESCRIPTION', 'CRM.SEGMENTS.COLUMN.STATE']);
    expect(rows()).toEqual([
      ['Campioni', 'I clienti migliori', 'CRM.SEGMENTS.OPEN'],
      ['Senza nota', '–', 'CRM.SEGMENTS.OPEN'],
    ]);
    const href = link('CRM.SEGMENTS.OPEN')!.getAttribute('href')!;
    expect(href.startsWith(`/groups/${CRM_GROUP}/crm/customers`)).toBe(true);
    expect(href).toContain(`segmentId=${CRM_SEGMENT}`);
  });

  it('marks an unavailable segment without the link, and the stale ones the reads found', async () => {
    const { rows, definitions, settle } = await open([
      crmSegment({ unavailable: true }),
      crmSegment({ id: '665f1c2e9b1d4a0012ab3602', name: 'Altro' }),
    ]);
    definitions().noteStale([
      { kind: 'segment', id: CRM_SEGMENT, reason: 'tag' },
      { kind: 'tag', id: CRM_SEGMENT, reason: 'place' },
    ]);
    await settle();
    expect(rows().map((row) => row[2])).toEqual([
      'CRM.SEGMENTS.UNAVAILABLECRM.STALE.tag',
      'CRM.SEGMENTS.OPEN',
    ]);
  });

  it('shows the empty state', async () => {
    const { content } = await open([]);
    expect(content().textContent).toContain('CRM.SEGMENTS.EMPTY');
    expect(content().textContent).toContain('CRM.SEGMENTS.EMPTY_MESSAGE');
  });

  it('gives the administrator the new, edit and library actions', async () => {
    const { link, button, content } = await open([crmSegment()]);
    expect(link('CRM.SEGMENTS.NEW')!.getAttribute('href')).toBe(`${URL}/new`);
    expect(button('CRM.SEGMENTS.LIBRARY')).toBeDefined();
    expect(content().querySelector('fc-data-table tbody a')!.getAttribute('href')).toBe(
      `${URL}/${CRM_SEGMENT}`,
    );
  });

  it('shows the list read only to who cannot manage', async () => {
    const { link, button, rows } = await open([crmSegment()], ['crm:read']);
    expect(link('CRM.SEGMENTS.NEW')).toBeUndefined();
    expect(button('CRM.SEGMENTS.LIBRARY')).toBeUndefined();
    expect(link('Campioni')).toBeUndefined();
    expect(rows()[0][0]).toBe('Campioni');
  });

  it('adds the suggested segments, says how many and reads the list again', async () => {
    const { button, toasts, settle, content } = await open([]);
    button('CRM.SEGMENTS.LIBRARY')!.click();
    await settle();
    const sent = backend().expectOne(crmUrl('segments/library'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual({});
    sent.flush({ data: { added: [crmSegment()], skipped: ['a'] } });
    await settle();
    backend().expectOne(crmUrl('segments')).flush({ data: [crmSegment()] });
    await settle();
    expect(toasts()).toEqual(['success: CRM.SEGMENTS.LIBRARY_DONE {"added":1,"skipped":1}']);
    expect(content().querySelectorAll('fc-data-table tbody tr')).toHaveLength(1);
  });

  it('says so when the library fails', async () => {
    const { button, toasts, settle } = await open([]);
    button('CRM.SEGMENTS.LIBRARY')!.click();
    await settle();
    backend()
      .expectOne(crmUrl('segments/library'))
      .flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await settle();
    expect(toasts()).toEqual(['error: ERRORS.API.INTERNAL_ERROR']);
  });

  it('shows the failure of the read with its request id, and reads again on retry', async () => {
    const { definitions, settle, content, button, flushDefinitions } = await open([]);
    definitions().reloadSegments();
    await settle();
    backend()
      .expectOne(crmUrl('segments'))
      .flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-78' },
      });
    await settle();
    expect(content().querySelector('fc-error-state')!.textContent).toContain(
      'ERRORS.API.INTERNAL_ERROR',
    );
    expect(content().querySelector('.request-id')!.textContent).toContain('req-78');
    button('COMMON.RETRY')!.click();
    await settle();
    await flushDefinitions();
    expect(content().querySelector('fc-error-state')).toBeNull();
  });

  it('shows the generic message for a failure the API did not describe, with no request id', async () => {
    const { definitions, settle, content } = await open([]);
    const real = definitions() as unknown as {
      tagsResource: { reload(): void };
    };
    real.tagsResource.reload();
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
