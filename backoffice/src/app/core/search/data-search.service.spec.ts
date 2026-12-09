import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { GROUP_ID, searchWorld, SearchWorld } from '../../../testing/search';
import { DATA_DEBOUNCE_MS, DataSearchService } from './data-search.service';
import { DataSearchAnswer } from './data-search.types';

let world: SearchWorld;
let service: DataSearchService;
let http: HttpTestingController;

function setup(options?: Parameters<typeof searchWorld>[0]): void {
  world = searchWorld(options);
  service = TestBed.inject(DataSearchService);
  http = TestBed.inject(HttpTestingController);
}

const ANSWER: DataSearchAnswer = {
  sections: [
    {
      type: 'products',
      more: false,
      items: [
        {
          id: '665f1c2e9b1d4a0012ab34f1',
          title: 'Caffè',
          subtitle: 'CAF01',
          match: 'name',
          family: 'products',
        },
      ],
    },
  ],
  partial: [],
};

/** Types a text and lets the effects run (the pause of typing is not over yet). */
function type(text: string): void {
  service.setText(text);
  TestBed.tick();
}

function pause(): void {
  vi.advanceTimersByTime(DATA_DEBOUNCE_MS);
  TestBed.tick();
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  http.verify();
  vi.useRealTimers();
});

describe('DataSearchService', () => {
  it('is idle until there is a text to search', () => {
    setup();
    TestBed.tick();
    expect(service.view().status).toBe('idle');
    http.expectNone(() => true);
  });

  it('asks the group endpoint after the pause of typing, with the text as a parameter', () => {
    setup();
    type('  caffè ');
    expect(service.view().status).toBe('loading');
    vi.advanceTimersByTime(DATA_DEBOUNCE_MS - 1);
    http.expectNone(() => true);
    pause();
    const request = http.expectOne((r) => r.url === `/v1/groups/${GROUP_ID}/search`);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('q')).toBe('caffè');
    request.flush({ data: ANSWER });
    expect(service.view()).toEqual({
      status: 'ready',
      sections: ANSWER.sections,
      partial: false,
      failure: null,
    });
  });

  it('sends only the last text of a burst of keys', () => {
    setup();
    type('ca');
    vi.advanceTimersByTime(100);
    type('caf');
    vi.advanceTimersByTime(100);
    type('caff');
    pause();
    http.expectOne((r) => r.params.get('q') === 'caff').flush({ data: ANSWER });
  });

  it('asks nothing for a text shorter than 2 or longer than 64 characters', () => {
    setup();
    type(' c ');
    pause();
    expect(service.view().status).toBe('idle');
    type('x'.repeat(65));
    pause();
    expect(service.view().status).toBe('idle');
    http.expectNone(() => true);
    type('x'.repeat(64));
    pause();
    http.expectOne(() => true).flush({ data: ANSWER });
  });

  it('counts the text in NFC: a decomposed accent is one character', () => {
    setup();
    // 'e' + combining grave is 2 code units, 1 once composed: 1 character, too short.
    type('e\u0300');
    pause();
    http.expectNone(() => true);
    type('ce\u0300');
    pause();
    expect(http.expectOne(() => true).request.params.get('q')).toBe('c\u00e8');
  });

  it.each(['\u200Bbar', 'ba\u202Er', 'ba\u0007r', 'ba\uFEFFr'])(
    'sends no request, and shows no error, for a text with hidden characters (%j)',
    (text) => {
      setup();
      type(text);
      pause();
      http.expectNone(() => true);
      expect(service.view().status).toBe('idle');
    },
  );

  it('aborts the request in flight when the text changes and drops its answer', () => {
    setup();
    type('caffè');
    pause();
    const first = http.expectOne(() => true);
    type('caffè s');
    expect(first.cancelled).toBe(true);
    expect(service.view().status).toBe('loading');
    pause();
    http.expectOne((r) => r.params.get('q') === 'caffè s').flush({ data: ANSWER });
    expect(service.view().status).toBe('ready');
  });

  it('never shows the answer of another text', () => {
    setup();
    type('caffè');
    pause();
    const request = http.expectOne(() => true);
    // The answer arrives as the text changes: it belongs to the old text and is dropped.
    service.setText('tè');
    request.flush({ data: ANSWER });
    expect(service.view().status).toBe('loading');
  });

  it('asks the cross endpoint of a PSA or dealer without a working group', () => {
    setup({ role: 'D', groupId: null });
    type('bar');
    pause();
    http.expectOne((r) => r.url === '/v1/search').flush({ data: ANSWER });
    expect(service.view().status).toBe('ready');
  });

  it.each([
    ['a group with no read permission of a searchable type', { permissions: ['groups:read'] }],
    ['a user bound to a group with no group', { role: 'SA' as const, groupId: null }],
    [
      'a PSA with no group and only unrelated permissions',
      { groupId: null, permissions: ['products:read'] },
    ],
  ])('asks nothing for %s', (_name, options) => {
    setup(options);
    type('bar');
    pause();
    expect(service.view().status).toBe('idle');
    http.expectNone(() => true);
  });

  it('asks nothing while the session is not authenticated, and again once it is', () => {
    setup();
    world.status.set('passwordChangeRequired');
    type('bar');
    pause();
    expect(service.view().status).toBe('idle');
    http.expectNone(() => true);
    world.status.set('authenticated');
    TestBed.tick();
    pause();
    http.expectOne(() => true).flush({ data: ANSWER });
  });

  it('forgets everything when the working group changes', () => {
    setup();
    type('bar');
    pause();
    http.expectOne(() => true).flush({ data: ANSWER });
    world.groupId.set('665f1c2e9b1d4a0012ab34a9');
    TestBed.tick();
    expect(service.view().status).toBe('loading');
    pause();
    http
      .expectOne((r) => r.url === '/v1/groups/665f1c2e9b1d4a0012ab34a9/search')
      .flush({ data: ANSWER });
  });

  it('forgets everything when the permissions of the types change, not for an unrelated one', () => {
    setup();
    type('bar');
    pause();
    http.expectOne(() => true).flush({ data: ANSWER });
    world.permissions.update((all) => new Set([...all, 'unrelated:read']));
    TestBed.tick();
    expect(service.view().status).toBe('ready');
    world.permissions.update((all) => new Set([...all].filter((p) => p !== 'products:read')));
    TestBed.tick();
    expect(service.view().status).toBe('loading');
    pause();
    http.expectOne(() => true).flush({ data: ANSWER });
  });

  it('forgets everything at sign-out and when the text is cleared', () => {
    setup();
    type('bar');
    pause();
    http.expectOne(() => true).flush({ data: ANSWER });
    world.status.set('anonymous');
    TestBed.tick();
    expect(service.view().status).toBe('idle');
    world.status.set('authenticated');
    TestBed.tick();
    service.setText('');
    TestBed.tick();
    expect(service.view()).toEqual({ status: 'idle', sections: [], partial: false, failure: null });
  });

  it('distinguishes too many searches (429) from any other failure', () => {
    setup();
    type('bar');
    pause();
    http.expectOne(() => true).flush({}, { status: 429, statusText: 'Too Many Requests' });
    expect(service.view()).toMatchObject({ status: 'error', failure: 'rateLimited', sections: [] });
    type('bars');
    pause();
    http.expectOne(() => true).flush({}, { status: 500, statusText: 'Server Error' });
    expect(service.view()).toMatchObject({ status: 'error', failure: 'failed' });
    type('barss');
    pause();
    http.expectOne(() => true).error(new ProgressEvent('error'));
    expect(service.view()).toMatchObject({ status: 'error', failure: 'failed' });
  });

  it('reports a partial answer and ignores types it does not know', () => {
    setup();
    type('bar');
    pause();
    http
      .expectOne(() => true)
      .flush({
        data: {
          sections: [...ANSWER.sections, { type: 'sales', more: false, items: [] }],
          partial: ['contacts'],
        },
      });
    const view = service.view();
    expect(view.partial).toBe(true);
    expect(view.sections.map((s) => s.type)).toEqual(['products']);
  });

  it('describes the links of the moment: group, role, features and permissions', () => {
    setup({ role: 'PSA', features: ['services'] });
    const context = service.linkContext();
    expect(context.groupId).toBe(GROUP_ID);
    expect(context.access).toMatchObject({ role: 'PSA', hasGroup: true, managesPermissions: true });
    expect(context.access.hasFeature('services')).toBe(true);
    expect(context.access.hasFeature('warehouse')).toBe(false);
    expect(context.access.can('products:read')).toBe(true);
    world.role.set(null);
    expect(service.linkContext().access.managesPermissions).toBe(false);
  });

  describe('with the name of a tab in the text', () => {
    it('asks for the record text only, in one request', () => {
      setup();
      type('Bar Centrale depositi');
      expect(service.tabSplit()).toEqual({
        remainder: 'Bar Centrale',
        tabs: { places: 'storages' },
      });
      expect(service.requestText()).toBe('Bar Centrale');
      pause();
      http.expectOne((r) => r.params.get('q') === 'Bar Centrale').flush({ data: ANSWER });
      http.expectNone(() => true);
      expect(service.view().status).toBe('ready');
    });

    it('asks for the text as typed when there is no split', () => {
      setup();
      type('  depositi ');
      expect(service.tabSplit()).toBeNull();
      expect(service.requestText()).toBe('depositi');
      pause();
      http.expectOne((r) => r.params.get('q') === 'depositi').flush({ data: ANSWER });
    });

    it('keeps the answer while only the tab changes, and asks again when the record text does', () => {
      setup();
      type('bar centrale depositi');
      pause();
      http.expectOne(() => true).flush({ data: ANSWER });
      type('bar centrale orari');
      expect(service.view().status).toBe('ready');
      expect(service.tabSplit()!.tabs).toEqual({ places: 'openingHours' });
      type('bar centrale');
      expect(service.view().status).toBe('ready');
      expect(service.tabSplit()).toBeNull();
      type('bar nord orari');
      expect(service.view().status).toBe('loading');
      pause();
      http.expectOne((r) => r.params.get('q') === 'bar nord').flush({ data: ANSWER });
    });

    it('drops the answer of the text before the phrase was typed', () => {
      setup();
      type('bar centrale dep');
      pause();
      const request = http.expectOne((r) => r.params.get('q') === 'bar centrale dep');
      type('bar centrale depositi');
      expect(request.cancelled).toBe(true);
      expect(service.view().status).toBe('loading');
      pause();
      http.expectOne((r) => r.params.get('q') === 'bar centrale').flush({ data: ANSWER });
    });

    it('asks nothing when the record text is too short, and for a text that is too long', () => {
      setup();
      type('b depositi');
      pause();
      http.expectOne((r) => r.params.get('q') === 'b depositi').flush({ data: ANSWER });
      type(`${'x'.repeat(65)} depositi`);
      pause();
      expect(service.view().status).toBe('idle');
      http.expectNone(() => true);
    });
  });
});
