import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import {
  CanMatchFn,
  provideRouter,
  Route,
  Router,
  UrlSegment,
  UrlTree,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { backend, provideApiTesting } from '../../../testing/api';
import {
  CRM_CUSTOMER,
  CRM_GROUP,
  CRM_SEGMENT,
  CRM_TAG,
  crmBirthdays,
  crmCatalog,
  crmCard,
  crmCustomers,
  crmOverview,
  crmRoute,
  crmUrl,
} from '../../../testing/crm';
import { signIn } from '../../../testing/session';
import { answerGuides, fakeChartRuntime, statsStreamText } from '../../../testing/stats';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { CrmBirthdays } from './crm-birthdays';
import { CrmCard } from './crm-card';
import { CrmCustomers } from './crm-customers';
import { CrmOverview } from './crm-overview';
import { CrmSegmentForm } from './crm-segment-form';
import { CrmSegments } from './crm-segments';
import { CrmShell } from './crm-shell';
import { CrmTagForm } from './crm-tag-form';
import { CrmTags } from './crm-tags';
import { withGroupLookups } from '../../../testing/reference';

@Component({ template: 'forbidden' })
class Forbidden {}

function configure(permissions: string[]) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      fakeChartRuntime().provider,
      {
        provide: ReferenceStore,
        useValue: { page: withGroupLookups(async () => ({ data: [], page: { limit: 100, next: null } }) )},
      },
      provideRouter(
        [crmRoute(), { path: 'forbidden', component: Forbidden }],
        withComponentInputBinding(),
      ),
    ],
  });
  signIn({ role: 'SA', permissions });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
}

const segments = (...parts: string[]) => parts.map((part) => new UrlSegment(part, {}));

async function denied(route: Route, permissions: string[]) {
  TestBed.resetTestingModule();
  configure(permissions);
  const [guard] = route.canMatch as CanMatchFn[];
  const result = await TestBed.runInInjectionContext(() =>
    guard(route, segments('groups', CRM_GROUP, 'crm'), {} as never),
  );
  return result === true ? true : TestBed.inject(Router).serializeUrl(result as UrlTree);
}

describe('CRM route', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads the shell lazily, with the overview first, then the customers, their card and the birthdays', async () => {
    const route = crmRoute();
    expect(await route.loadComponent?.()).toBe(CrmShell);
    expect(route.children).toHaveLength(10);
    const [overview, customers, card, tags, newTag, tag, segments, newSegment, segment, birthdays] =
      route.children!;
    expect([overview.path, overview.pathMatch, overview.title]).toEqual([
      '',
      'full',
      'CRM.OVERVIEW.TITLE',
    ]);
    expect(overview.canMatch).toBeUndefined();
    expect(await overview.loadComponent?.()).toBe(CrmOverview);
    expect([customers.path, customers.pathMatch, customers.title]).toEqual([
      'customers',
      'full',
      'CRM.CUSTOMERS.TITLE',
    ]);
    expect(await customers.loadComponent?.()).toBe(CrmCustomers);
    expect([card.path, card.title]).toEqual(['customers/:customerId', 'CRM.CARD.TITLE']);
    expect(card.canMatch).toBeUndefined();
    expect(await card.loadComponent?.()).toBe(CrmCard);
    expect([tags.path, tags.pathMatch, tags.title]).toEqual(['tags', 'full', 'CRM.TAGS.TITLE']);
    expect(tags.canMatch).toBeUndefined();
    expect(await tags.loadComponent?.()).toBe(CrmTags);
    expect([newTag.path, newTag.title]).toEqual(['tags/new', 'CRM.TAGS.NEW']);
    expect([tag.path, tag.title]).toEqual(['tags/:tagId', 'CRM.TAGS.EDIT']);
    expect(await newTag.loadComponent?.()).toBe(CrmTagForm);
    expect(await tag.loadComponent?.()).toBe(CrmTagForm);
    expect([segments.path, segments.pathMatch, segments.title]).toEqual([
      'segments',
      'full',
      'CRM.SEGMENTS.TITLE',
    ]);
    expect(segments.canMatch).toBeUndefined();
    expect(await segments.loadComponent?.()).toBe(CrmSegments);
    expect([newSegment.path, newSegment.title]).toEqual(['segments/new', 'CRM.SEGMENTS.NEW']);
    expect([segment.path, segment.title]).toEqual(['segments/:segmentId', 'CRM.SEGMENTS.EDIT']);
    expect(await newSegment.loadComponent?.()).toBe(CrmSegmentForm);
    expect(await segment.loadComponent?.()).toBe(CrmSegmentForm);
    expect([birthdays.path, birthdays.title]).toEqual(['birthdays', 'CRM.BIRTHDAYS.TITLE']);
    expect(birthdays.canMatch).toHaveLength(1);
    expect(await birthdays.loadComponent?.()).toBe(CrmBirthdays);
  });

  it('matches only with crm:read, sending the others to /forbidden', async () => {
    const route = crmRoute();
    expect(await denied(route, ['crm:read'])).toBe(true);
    expect(await denied(route, ['stats:read', 'contacts:read'])).toBe('/forbidden');
  });

  it('opens the birthdays only with contacts:read', async () => {
    const birthdays = crmRoute().children!.find((child) => child.path === 'birthdays')!;
    expect(await denied(birthdays, ['crm:read', 'contacts:read'])).toBe(true);
    expect(await denied(birthdays, ['crm:read'])).toBe('/forbidden');
  });

  it.each(['tags/new', 'tags/:tagId', 'segments/new', 'segments/:segmentId'])(
    'opens %s only with crm:manage, sending a user with crm:read only to /forbidden',
    async (path) => {
      const form = crmRoute().children!.find((child) => child.path === path)!;
      expect(form.canMatch).toHaveLength(1);
      expect(await denied(form, ['crm:read', 'crm:manage'])).toBe(true);
      expect(await denied(form, ['crm:read'])).toBe('/forbidden');
    },
  );

  it('does not open the form of a tag or of a segment to who holds only crm:read', async () => {
    configure(['crm:read']);
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    for (const path of ['tags/new', `tags/${CRM_TAG}`, 'segments/new', `segments/${CRM_SEGMENT}`]) {
      await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm/${path}`);
      expect(router.url).toBe('/forbidden');
      expect((harness.fixture.nativeElement as HTMLElement).querySelector('h1')).toBeNull();
    }
    backend().verify();
  });

  it.each(['tags/new', `tags/${CRM_TAG}`, 'segments/new', `segments/${CRM_SEGMENT}`])(
    'opens %s to who holds crm:manage',
    async (path) => {
      configure(['crm:read', 'crm:manage']);
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm/${path}`);
      expect(TestBed.inject(Router).url).toBe(`/groups/${CRM_GROUP}/crm/${path}`);
      expect((harness.fixture.nativeElement as HTMLElement).querySelector('h1')).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 0));
      backend()
        .match(() => true)
        .forEach((request) => {
          if (!request.cancelled) {
            request.flush(
              request.request.url.endsWith('/rule-catalog') ? { data: crmCatalog() } : { data: [] },
            );
          }
        });
    },
  );

  it.each([
    ['', 'CRM.OVERVIEW.TITLE', 'fc-crm-overview', 'overview/stream', crmOverview()],
    ['/customers', 'CRM.CUSTOMERS.TITLE', 'fc-crm-customers', 'customers/stream', crmCustomers()],
    [`/customers/${CRM_CUSTOMER}`, 'CRM.CARD.TITLE', 'fc-crm-card', 'customer/stream', crmCard()],
    ['/birthdays', 'CRM.BIRTHDAYS.TITLE', 'fc-crm-birthdays', 'birthdays/stream', crmBirthdays()],
  ])(
    'shows %s to who holds crm:read and contacts:read, with its title',
    async (path, title, tag, stream, data) => {
      configure(['crm:read', 'contacts:read']);
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm${path}`);
      harness.fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 0));
      harness.fixture.detectChanges();
      const root = harness.fixture.nativeElement as HTMLElement;
      expect(TestBed.inject(Title).getTitle()).toBe(title);
      expect(root.querySelector('h1')!.textContent).toBe('CRM.TITLE');
      expect(root.querySelector(tag)).not.toBeNull();
      backend()
        .expectOne(crmUrl(stream))
        .flush(statsStreamText(data as never));
      backend()
        .match((request) => request.url.endsWith('/lookup/currencies'))
        .forEach((request) => request.flush({ data: [{ code: 'EUR' }] }));
      backend()
        .match((request) => /\/crm\/(rule-catalog|tags|segments)$/.test(request.url))
        .forEach((request) =>
          request.flush({ data: request.request.url.endsWith('rule-catalog') ? crmCatalog() : [] }),
        );
      answerGuides();
      backend().verify();
    },
  );

  it('sends who lacks crm:read to /forbidden', async () => {
    configure(['stats:read']);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm`);
    expect(TestBed.inject(Router).url).toBe('/forbidden');
    expect((harness.fixture.nativeElement as HTMLElement).textContent).toContain('forbidden');
  });

  it('sends who lacks contacts:read away from the birthdays', async () => {
    configure(['crm:read']);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm/birthdays`);
    expect(TestBed.inject(Router).url).toBe('/forbidden');
  });
});
