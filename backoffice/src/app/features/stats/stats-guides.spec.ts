import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { GroupContext } from '../../core/groups/group-context';
import { I18nService } from '../../core/i18n/i18n.service';
import { SessionService } from '../../core/session/session.service';
import { Guide, StatsGuides } from './stats-guides';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const OTHER = '665f1c2e9b1d4a0012ab34a2';
const url = (group: string) => `/v1/groups/${group}/stats/guides`;

const SALES: Guide = { id: 'dashboard.sales', title: 'Venduto', text: 'Testo', related: ['gloss'] };

function setup(groupId: string | null = GROUP) {
  const group = signal<string | null>(groupId);
  const status = signal('authenticated');
  const language = signal<string | null>('it');
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: GroupContext, useValue: { groupId: group } },
      { provide: SessionService, useValue: { status } },
      { provide: I18nService, useValue: { language } },
    ],
  });
  const guides = TestBed.inject(StatsGuides);
  const http = TestBed.inject(HttpTestingController);
  const injector = TestBed.inject(Injector);
  /** Runs `load` the way a guide button does (in a reactive context), then settles effects. */
  const load = () => {
    runInInjectionContext(injector, () => guides.load());
    TestBed.tick();
  };
  return { group, status, language, guides, http, load };
}

const OK = { data: { lang: 'it', guides: [SALES] } };

describe('StatsGuides', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('has no guide while they load, then finds each one by its id', () => {
    const { guides, http, load } = setup();
    load();
    expect(guides.guide(SALES.id)).toBeUndefined();

    http.expectOne(url(GROUP)).flush(OK);

    expect(guides.guide(SALES.id)).toEqual(SALES);
    expect(guides.guide('missing')).toBeUndefined();
  });

  it('reads them once, whoever asks, also across a group change', () => {
    const { guides, http, load, group } = setup();
    load();
    load();
    http.expectOne(url(GROUP)).flush(OK);

    load();
    group.set(OTHER);
    load();
    http.expectNone(() => true);
    expect(guides.guide(SALES.id)).toEqual(SALES);
  });

  it('keeps an empty set as read, without asking again', () => {
    const { http, load } = setup();
    load();
    http.expectOne(url(GROUP)).flush({ data: { lang: 'it', guides: [] } });
    load();
    http.expectNone(() => true);
  });

  it('asks nothing without a group, and reads when the group is known', () => {
    const { guides, http, load, group } = setup(null);
    load();
    expect(guides.guide(SALES.id)).toBeUndefined();
    http.expectNone(() => true);

    group.set(OTHER);
    load();
    http.expectOne(url(OTHER)).flush(OK);
    expect(guides.guide(SALES.id)).toEqual(SALES);
  });

  it('does not remember a failure: a later load retries', () => {
    const { guides, http, load } = setup();
    load();
    http
      .expectOne(url(GROUP))
      .flush({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500, statusText: 'E' });
    expect(guides.guide(SALES.id)).toBeUndefined();

    load();
    http.expectOne(url(GROUP)).flush(OK);
    expect(guides.guide(SALES.id)).toEqual(SALES);
  });

  it('does not ask again a group that refused them, until another group or a reset', () => {
    const { guides, http, load, group, language } = setup();
    const refuse = () =>
      http
        .expectOne(url(GROUP))
        .flush({ error: { code: 'FORBIDDEN', message: 'x' } }, { status: 403, statusText: 'F' });
    load();
    refuse();
    load();
    http.expectNone(url(GROUP));
    expect(guides.guide(SALES.id)).toBeUndefined();

    group.set(OTHER);
    load();
    http.expectOne(url(OTHER)).flush(OK);
    expect(guides.guide(SALES.id)).toEqual(SALES);

    group.set(GROUP);
    language.set('en');
    TestBed.tick();
    load();
    refuse();
    language.set('it');
    TestBed.tick();
    load();
    http.expectOne(url(GROUP)).flush(OK);
    expect(guides.guide(SALES.id)).toEqual(SALES);
  });

  it('drops them on sign-out and reads them again for the next session', () => {
    const { guides, http, load, status } = setup();
    load();
    http.expectOne(url(GROUP)).flush(OK);

    status.set('anonymous');
    TestBed.tick();
    expect(guides.guide(SALES.id)).toBeUndefined();

    status.set('authenticated');
    load();
    http.expectOne(url(GROUP)).flush(OK);
    expect(guides.guide(SALES.id)).toEqual(SALES);
  });

  it('drops them when the language changes and reads them again', () => {
    const { guides, http, load, language } = setup();
    load();
    http.expectOne(url(GROUP)).flush(OK);

    language.set('en');
    TestBed.tick();
    expect(guides.guide(SALES.id)).toBeUndefined();

    load();
    http
      .expectOne(url(GROUP))
      .flush({ data: { lang: 'en', guides: [{ ...SALES, title: 'Sold' }] } });
    expect(guides.guide(SALES.id)?.title).toBe('Sold');
  });

  it('has nothing to drop when the session ends or the language changes before any read', () => {
    const { guides, status, language } = setup();
    TestBed.tick();
    status.set('anonymous');
    language.set('en');
    TestBed.tick();
    expect(guides.guide(SALES.id)).toBeUndefined();
  });

  it('ignores an answer, or a failure, that arrives after a reset', () => {
    const { guides, http, load, language } = setup();
    load();
    const stale = http.expectOne(url(GROUP));
    language.set('en');
    TestBed.tick();
    load();
    const fresh = http.expectOne(url(GROUP));

    stale.flush(OK);
    expect(guides.guide(SALES.id)).toBeUndefined();

    language.set('it');
    TestBed.tick();
    fresh.flush({ error: { code: 'X', message: 'x' } }, { status: 500, statusText: 'E' });
    load();
    http.expectOne(url(GROUP)).flush(OK);
    expect(guides.guide(SALES.id)).toEqual(SALES);
  });
});
