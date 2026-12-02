import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { backend, errorBody, provideApiTesting, settle as tick } from '../../../testing/api';
import { CRM_GROUP, CRM_TAG, crmAutoTag, crmCatalog, crmTag, crmUrl, squash } from '../../../testing/crm';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { StatsFilters } from '../stats/stats-filters';
import { CrmBulkTags } from './crm-bulk-tags';
import { CrmDefinitions } from './crm-definitions';
import { CrmTag } from './crm-definitions.types';

const OTHER_TAG = '665f1c2e9b1d4a0012ab3510';
const IDS = ['665f1c2e9b1d4a0012ab3401', '665f1c2e9b1d4a0012ab3402'];

@Component({
  imports: [CrmBulkTags],
  providers: [StatsFilters, CrmDefinitions],
  template: `<fc-crm-bulk-tags [customerIds]="ids()" (tagged)="tagged.set(tagged() + 1)" />`,
})
class Host {
  readonly ids = signal<readonly string[]>(IDS);
  readonly tagged = signal(0);
}

async function open(tags: CrmTag[] = [crmTag(), crmTag({ id: OTHER_TAG, name: 'Collega' }), crmAutoTag()]) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      {
        provide: ReferenceStore,
        useValue: { page: async () => ({ data: [], page: { limit: 100, next: null } }) },
      },
      provideRouter([{ path: 'groups/:groupId/host', component: Host }]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', permissions: ['crm:read', 'crm:tag'] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${CRM_GROUP}/host`);
  const view = async () => {
    await tick();
    TestBed.tick();
    harness.fixture.detectChanges();
    await tick();
    TestBed.tick();
    harness.fixture.detectChanges();
  };
  await view();
  backend().match(crmUrl('rule-catalog')).forEach((r) => r.flush({ data: crmCatalog() }));
  backend().match(crmUrl('tags')).forEach((r) => r.flush({ data: tags }));
  backend().match(crmUrl('segments')).forEach((r) => r.flush({ data: [] }));
  await view();
  const host = harness.routeDebugElement!.componentInstance as Host;
  const root = harness.routeNativeElement as HTMLElement;
  const list = (legend: string) =>
    [...root.querySelectorAll('fieldset')].find((f) => squash(f.querySelector('legend')) === legend)!;
  const labels = (legend: string) =>
    [...list(legend).querySelectorAll('fc-checkbox label')].map((l) => squash(l));
  const tick$ = async (legend: string, name: string) => {
    const box = [...list(legend).querySelectorAll('fc-checkbox label')]
      .find((l) => squash(l) === name)!
      .closest('fc-checkbox')!
      .querySelector('input')!;
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
    await view();
  };
  const apply = () =>
    [...root.querySelectorAll('button')].find((b) => squash(b) === 'CRM.BULK.APPLY')!;
  return { harness, host, root, view, list, labels, tick: tick$, apply };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
});

describe('CrmBulkTags', () => {
  it('offers the manual tags only, to add and to remove, and counts the customers', async () => {
    const { labels, root } = await open();
    expect(labels('CRM.BULK.ADD')).toEqual(['Amico', 'Collega']);
    expect(labels('CRM.BULK.REMOVE')).toEqual(['Amico', 'Collega']);
    expect(root.querySelector('h3')!.textContent).toContain('CRM.BULK.TITLE {"count":2}');
  });

  it('says there is nothing to apply when the group has no manual tag', async () => {
    const { root } = await open([crmAutoTag()]);
    expect(root.querySelector('.note')!.textContent).toContain('CRM.BULK.NO_TAGS');
    expect(root.querySelector('fieldset')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
  });

  it('keeps "Applica" off until a tag is picked, and lets the user pick and unpick', async () => {
    const { apply, tick } = await open();
    expect(apply().disabled).toBe(true);
    await tick('CRM.BULK.ADD', 'Amico');
    expect(apply().disabled).toBe(false);
    await tick('CRM.BULK.ADD', 'Amico');
    expect(apply().disabled).toBe(true);
    await tick('CRM.BULK.REMOVE', 'Collega');
    expect(apply().disabled).toBe(false);
  });

  it('refuses a tag in both lists, saying why', async () => {
    const { apply, tick, root } = await open();
    await tick('CRM.BULK.ADD', 'Amico');
    await tick('CRM.BULK.REMOVE', 'Amico');
    expect(root.querySelector('[role=alert]')!.textContent).toContain('CRM.BULK.OVERLAP');
    expect(apply().disabled).toBe(true);
    await tick('CRM.BULK.REMOVE', 'Amico');
    expect(root.querySelector('[role=alert]')).toBeNull();
    expect(apply().disabled).toBe(false);
  });

  it('refuses more than 500 customers, and takes exactly 500', async () => {
    const { apply, tick, root, host, view } = await open();
    await tick('CRM.BULK.ADD', 'Amico');
    host.ids.set(Array.from({ length: 501 }, (_, i) => `c${i}`));
    await view();
    expect(root.querySelector('[role=alert]')!.textContent).toContain('CRM.BULK.TOO_MANY {"max":500}');
    expect(apply().disabled).toBe(true);
    host.ids.set(Array.from({ length: 500 }, (_, i) => `c${i}`));
    await view();
    expect(root.querySelector('[role=alert]')).toBeNull();
    expect(apply().disabled).toBe(false);
  });

  it('applies with an Idempotency-Key, shows the counts and tells the page', async () => {
    const { apply, tick, root, host, view } = await open();
    await tick('CRM.BULK.ADD', 'Amico');
    await tick('CRM.BULK.ADD', 'Collega');
    await tick('CRM.BULK.REMOVE', 'Collega'); // overlap...
    await tick('CRM.BULK.ADD', 'Collega'); // ...undone
    apply().click();
    await view();
    const sent = backend().expectOne(crmUrl('customers/tags'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.request.body).toEqual({ customerIds: IDS, add: [CRM_TAG], remove: [OTHER_TAG] });
    expect(apply().querySelector('[aria-busy]') ?? apply().getAttribute('aria-busy')).not.toBeNull();
    sent.flush({ data: { applied: 1, notFound: 1, skipped: 0 } });
    await view();
    expect(root.querySelector('[role=status]')!.textContent).toContain(
      'CRM.BULK.RESULT {"applied":1,"notFound":1,"skipped":0}',
    );
    expect(host.tagged()).toBe(1);
  });

  it('shows the failure, keeps the key for a retry and takes another when the request changes', async () => {
    const { apply, tick, root, host, view } = await open();
    await tick('CRM.BULK.ADD', 'Amico');
    apply().click();
    await view();
    const first = backend().expectOne(crmUrl('customers/tags'));
    const key = first.request.headers.get('Idempotency-Key');
    first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-form-error')!.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    expect(root.querySelector('[role=status]')).toBeNull();
    expect(host.tagged()).toBe(0);
    apply().click();
    await view();
    expect(root.querySelector('fc-form-error')).toBeNull();
    const retry = backend().expectOne(crmUrl('customers/tags'));
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    await tick('CRM.BULK.ADD', 'Collega');
    apply().click();
    await view();
    const changed = backend().expectOne(crmUrl('customers/tags'));
    expect(changed.request.headers.get('Idempotency-Key')).not.toBe(key);
    changed.flush({ data: { applied: 2, notFound: 0, skipped: 0 } });
    await view();
    expect(host.tagged()).toBe(1);
  });
});
