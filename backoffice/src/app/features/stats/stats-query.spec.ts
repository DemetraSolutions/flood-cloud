import { Component, computed, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { HttpEventType } from '@angular/common/http';
import { TestRequest } from '@angular/common/http/testing';
import { API, backend, failStream, provideApiTesting, settle as tick } from '../../../testing/api';
import { ApiErrorCode } from '../../core/api/api.types';
import { ApiError } from '../../core/api/api-error';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { activateUm, deactivateUm } from '../../../testing/um';
import { signIn } from '../../../testing/session';
import { StatsFilters } from './stats-filters';
import { ServerViewSpec } from './stats-spec';
import { injectStatsQuery, injectStatsRequest, statsErrorKey } from './stats-query';
import { StatsFilterBody, StatsQuery, StatsResponse } from './stats.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PLACE = '665f1c2e9b1d4a0012ab3421';
const URL = `/v1/groups/${GROUP}/stats/query/stream`;
const FULL_URL = `${API}${URL}`;
const REVENUE: StatsQuery = { id: 'main', measures: ['revenue'] };

const RESPONSE: StatsResponse = {
  meta: {
    source: 'raw',
    timezone: 'Europe/Rome',
    um: false,
    places: [],
    range: null,
    period: { from: '2026-11-18', to: '2026-11-18' },
  },
  results: { main: { rows: [], totals: { revenue: 12 }, truncated: false } },
};

@Component({ template: '' })
class Leaf {}

/** The filters a page gives to `injectStatsQuery` instead of the section's (set by a test before the page is created). */
let ownBody: StatsFilterBody | undefined;
/** The view of the server a page asks for instead of its questions (set by a test before the page is created). */
let ownServer: ServerViewSpec | null = null;

@Component({ imports: [RouterOutlet], providers: [StatsFilters], template: '<router-outlet />' })
class Host {
  readonly filters = inject(StatsFilters);
  readonly queries = signal<readonly StatsQuery[] | null>([REVENUE]);
  readonly stats =
    ownServer === null
      ? injectStatsQuery(
          computed(() => this.queries()),
          ownBody === undefined ? undefined : () => ownBody!,
        )
      : injectStatsQuery(
          computed(() => this.queries()),
          ownBody === undefined ? undefined : () => ownBody!,
          () => null,
          () => ownServer,
        );
}

async function open(
  url = `/groups/${GROUP}/stats`,
  options: { noApi?: boolean; body?: StatsFilterBody } = {},
) {
  ownBody = options.body;
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(options.noApi ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter([
        {
          path: 'groups/:groupId/stats',
          component: Host,
          children: [{ path: '', component: Leaf }],
        },
      ]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(url, Host);
  // `whenStable` would wait for the request itself, so let the effects and the microtasks run instead.
  const settle = async () => {
    TestBed.tick();
    await tick();
    TestBed.tick();
  };
  await settle();
  return { host, harness, settle };
}

/** The text of a stream that ends with this answer. */
const streamOf = (data: StatsResponse) =>
  `${JSON.stringify({ type: 'progress', done: 0, total: 1 })}\n${JSON.stringify({ type: 'result', data })}\n`;

const bodyOf = (request: TestRequest) => request.request.body as Record<string, unknown>;

describe('statsErrorKey', () => {
  const key = (code: ApiErrorCode) =>
    statsErrorKey(new ApiError({ status: 500, code, message: code }));

  it('maps each code of the section to its message', () => {
    expect(key('VALIDATION_ERROR')).toBe('STATS.ERROR.VALIDATION');
    expect(key('STATS_TOO_HEAVY')).toBe('STATS.ERROR.TOO_HEAVY');
    expect(key('BUSY')).toBe('STATS.ERROR.BUSY');
    expect(key('RATE_LIMITED')).toBe('STATS.ERROR.BUSY');
    expect(key('STATS_TIMEOUT')).toBe('STATS.ERROR.TIMEOUT');
    expect(key('STATS_UNAVAILABLE')).toBe('STATS.ERROR.UNAVAILABLE');
    expect(key('PROVIDER_ERROR')).toBe('STATS.ERROR.BAD_ANSWER');
  });

  it('leaves the other codes to the central mapping', () => {
    expect(key('NOT_FOUND')).toBe('ERRORS.API.NOT_FOUND');
  });
});

describe('injectStatsQuery', () => {
  afterEach(() => {
    ownServer = null;
    backend().verify();
  });

  it('asks a view of the server by day when the page gives no granularity', async () => {
    ownServer = { view: 'shareSeries', params: { mix: 'payments' }, grain: true };
    await open(`/groups/${GROUP}/stats?period=today`);
    const request = backend().expectOne((one) => one.url.endsWith('/stats/views/stream'));
    expect(bodyOf(request)).toEqual({
      view: 'shareSeries',
      params: { mix: 'payments', grain: 'day' },
      period: 'today',
    });
  });

  it('posts the filters and the queries and exposes the answer', async () => {
    const { host, settle } = await open(
      `/groups/${GROUP}/stats?period=today&places=${PLACE}&fromTime=08:00`,
    );
    expect(host.stats.loading()).toBe(true);
    expect(host.stats.response()).toBeNull();
    const request = backend().expectOne(FULL_URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Authorization')).toBe(null);
    expect(bodyOf(request)).toEqual({
      period: 'today',
      fromTime: '08:00',
      places: [PLACE],
      queries: [REVENUE],
    });
    request.flush(streamOf(RESPONSE));
    await settle();
    expect(host.stats.loading()).toBe(false);
    expect(host.stats.response()).toEqual(RESPONSE);
    expect(host.stats.failure()).toBeNull();
    expect(host.stats.errorMessage()).toBeNull();
    expect(host.stats.requestId()).toBeNull();
  });

  it('sends the days of a custom period as they are', async () => {
    await open(`/groups/${GROUP}/stats?from=2026-10-01&to=2026-10-15`);
    const request = backend().expectOne(FULL_URL);
    expect(bodyOf(request)).toEqual({ from: '2026-10-01', to: '2026-10-15', queries: [REVENUE] });
    request.flush(streamOf(RESPONSE));
  });

  it('sends the filters a page gives instead of the ones of the section', async () => {
    const { host, settle } = await open(`/groups/${GROUP}/stats?period=today`, {
      body: { period: 'lastWeek' },
    });
    const request = backend().expectOne(FULL_URL);
    expect(bodyOf(request)).toEqual({ period: 'lastWeek', queries: [REVENUE] });
    request.flush(streamOf(RESPONSE));
    await settle();
    expect(host.stats.response()).toEqual(RESPONSE);
  });

  it('publishes the days the server resolved, and clears them while it reads again', async () => {
    const { host, settle } = await open();
    expect(host.filters.resolved()).toBeNull();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    expect(host.filters.resolved()).toEqual({ from: '2026-11-18', to: '2026-11-18' });
    host.stats.reload();
    await settle();
    expect(host.filters.resolved()).toBeNull();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    expect(host.filters.resolved()).toEqual({ from: '2026-11-18', to: '2026-11-18' });
  });

  it('reads again when the elevated mode is turned on or off', async () => {
    const { host, settle } = await open();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    signIn();
    activateUm();
    await settle();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    deactivateUm();
    await settle();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    expect(host.stats.response()).toEqual(RESPONSE);
  });

  it('never shows the answer of a group once the group in the URL is another', async () => {
    const { host, harness, settle } = await open();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    expect(host.stats.response()).toEqual(RESPONSE);
    const other = '665f1c2e9b1d4a0012ab34a2';
    await harness.navigateByUrl(`/groups/${other}/stats`);
    await settle();
    // The answer of the first group is still held by the resource, but not given to the page.
    expect(host.stats.response()).toBeNull();
    expect(host.filters.resolved()).toBeNull();
    const request = backend().expectOne(`${API}/v1/groups/${other}/stats/query/stream`);
    const next: StatsResponse = { ...RESPONSE, meta: { ...RESPONSE.meta, um: true } };
    request.flush(streamOf(next));
    await settle();
    expect(host.stats.response()).toEqual(next);
  });

  it('sends nothing while the filters are not valid', async () => {
    const { host } = await open(`/groups/${GROUP}/stats?from=2026-10-10&to=2026-10-01`);
    backend().expectNone(FULL_URL);
    expect(host.stats.loading()).toBe(false);
    expect(host.stats.response()).toBeNull();
  });

  it('sends nothing while the page has no queries, or an empty list', async () => {
    const { host, settle } = await open();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    host.queries.set(null);
    await settle();
    backend().expectNone(FULL_URL);
    host.queries.set([]);
    await settle();
    backend().expectNone(FULL_URL);
  });

  it('cancels the running request when the filters change', async () => {
    const { host, settle } = await open();
    host.filters.setPlaces([PLACE]);
    await settle();
    const [first, second] = backend().match(FULL_URL);
    expect(first.cancelled).toBe(true);
    expect(second.cancelled).toBe(false);
    expect(bodyOf(second)['places']).toEqual([PLACE]);
    second.flush(streamOf(RESPONSE));
    await settle();
    expect(host.stats.response()).toEqual(RESPONSE);
  });

  it('cancels the running request when the queries change', async () => {
    const { host, settle } = await open();
    host.queries.set([{ id: 'other', measures: ['salesCount'], dimensions: ['day'] }]);
    await settle();
    const [first, second] = backend().match(FULL_URL);
    expect(first.cancelled).toBe(true);
    expect(bodyOf(second)['queries']).toEqual([
      { id: 'other', measures: ['salesCount'], dimensions: ['day'] },
    ]);
    second.flush(streamOf(RESPONSE));
  });

  it('keeps the previous answer while a new one is read, and reload reads again', async () => {
    const { host, settle } = await open();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    host.stats.reload();
    await settle();
    expect(host.stats.loading()).toBe(true);
    expect(host.stats.response()).toEqual(RESPONSE);
    const request = backend().expectOne(FULL_URL);
    const next: StatsResponse = { ...RESPONSE, meta: { ...RESPONSE.meta, um: true } };
    request.flush(streamOf(next));
    await settle();
    expect(host.stats.response()).toEqual(next);
  });

  it('explains a 422 and gives the request id', async () => {
    const { host, settle } = await open();
    failStream(backend(), URL, 'VALIDATION_ERROR', {
      details: [{ field: 'from', issue: 'required' }],
      headers: { 'X-Request-Id': 'req-422' },
    });
    await settle();
    expect(host.stats.failure()?.status).toBe(422);
    expect(host.stats.errorMessage()).toBe('STATS.ERROR.VALIDATION');
    expect(host.stats.requestId()).toBe('req-422');
    expect(host.stats.loading()).toBe(false);
  });

  it.each([
    ['STATS_TOO_HEAVY', 503, 'STATS.ERROR.TOO_HEAVY'],
    ['BUSY', 503, 'STATS.ERROR.BUSY'],
    ['RATE_LIMITED', 429, 'STATS.ERROR.BUSY'],
    ['STATS_UNAVAILABLE', 503, 'STATS.ERROR.UNAVAILABLE'],
    ['STATS_TIMEOUT', 504, 'STATS.ERROR.TIMEOUT'],
    ['PROVIDER_ERROR', 502, 'STATS.ERROR.BAD_ANSWER'],
    ['NOT_FOUND', 404, 'ERRORS.API.NOT_FOUND'],
  ])('turns %s into a message to act on', async (code, status, message) => {
    const { host, settle } = await open();
    failStream(backend(), URL, code);
    await settle();
    expect(host.stats.failure()?.status).toBe(status);
    expect(host.stats.errorMessage()).toBe(message);
  });

  it('follows the progress of the server while the answer is computed', async () => {
    const { host, settle } = await open();
    const request = backend().expectOne(FULL_URL);
    expect(host.stats.progress()).toBeNull();
    const line = `${JSON.stringify({ type: 'progress', done: 2, total: 12 })}\n`;
    request.event({ type: HttpEventType.DownloadProgress, loaded: line.length, partialText: line });
    await settle();
    expect(host.stats.progress()).toEqual({ done: 2, total: 12 });
    expect(host.stats.loading()).toBe(true);
    request.flush(`${line}${JSON.stringify({ type: 'result', data: RESPONSE })}`);
    await settle();
    expect(host.stats.response()).toEqual(RESPONSE);
    expect(host.stats.progress()).toBeNull();
  });

  it('shows the failure of an error line like the one of a refused request', async () => {
    const { host, settle } = await open();
    const line = JSON.stringify({
      type: 'error',
      error: { code: 'STATS_TOO_HEAVY', message: 'troppe righe' },
    });
    backend()
      .expectOne(FULL_URL)
      .flush(`${JSON.stringify({ type: 'progress', done: 0, total: 1 })}\n${line}\n`);
    await settle();
    expect(host.stats.failure()?.code).toBe('STATS_TOO_HEAVY');
    expect(host.stats.errorMessage()).toBe('STATS.ERROR.TOO_HEAVY');
    expect(host.stats.loading()).toBe(false);
  });

  it('cancels the request on demand, and asks again on reload', async () => {
    const { host, settle } = await open();
    const first = backend().expectOne(FULL_URL);
    expect(host.stats.cancelled()).toBe(false);
    host.stats.cancel();
    await settle();
    expect(first.cancelled).toBe(true);
    expect(host.stats.cancelled()).toBe(true);
    expect(host.stats.loading()).toBe(false);
    expect(host.stats.errorMessage()).toBe('STATS.PROGRESS.CANCELLED');
    backend().expectNone(FULL_URL);
    host.stats.reload();
    await settle();
    expect(host.stats.cancelled()).toBe(false);
    expect(host.stats.errorMessage()).toBeNull();
    backend().expectOne(FULL_URL).flush(streamOf(RESPONSE));
    await settle();
    expect(host.stats.response()).toEqual(RESPONSE);
  });

  it('asks again when the filters change after a cancel', async () => {
    const { host, settle } = await open();
    backend().expectOne(FULL_URL);
    host.stats.cancel();
    await settle();
    host.filters.setPlaces([PLACE]);
    await settle();
    expect(host.stats.cancelled()).toBe(false);
    const request = backend().expectOne(FULL_URL);
    expect(bodyOf(request)['places']).toEqual([PLACE]);
    request.flush(streamOf(RESPONSE));
  });

  it('answers with the generic message when the failure is not an API error', async () => {
    const { host, settle } = await open(undefined, { noApi: true });
    await settle();
    expect(host.stats.failure()).toBeNull();
    expect(host.stats.errorMessage()).toBe('ERRORS.GENERIC.MESSAGE');
    expect(host.stats.requestId()).toBeNull();
  });
});

describe('injectStatsRequest', () => {
  afterEach(() => {
    backend().verify();
  });

  it('reads the route it is given and, without a period, publishes no days to the filter bar', async () => {
    @Component({ providers: [StatsFilters], template: '' })
    class OwnHost {
      readonly filters = inject(StatsFilters);
      readonly stats = injectStatsRequest<StatsResponse>('crm/birthdays/stream', () => ({
        days: 7,
      }));
    }
    TestBed.configureTestingModule({
      providers: [
        ...provideApiTesting(),
        provideRouter([{ path: 'groups/:groupId/crm', component: OwnHost }]),
      ],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    const harness = await RouterTestingHarness.create();
    const host = await harness.navigateByUrl(`/groups/${GROUP}/crm`, OwnHost);
    TestBed.tick();
    await tick();
    const request = backend().expectOne(`${API}/v1/groups/${GROUP}/crm/birthdays/stream`);
    expect(bodyOf(request)).toEqual({ days: 7 });
    request.flush(streamOf(RESPONSE));
    await tick();
    TestBed.tick();
    expect(host.stats.response()).toEqual(RESPONSE);
    expect(host.filters.resolved()).toBeNull();
  });

  it('reads two answers at a time: the third request of a page waits for a free turn', async () => {
    @Component({ providers: [StatsFilters], template: '' })
    class CardsHost {
      readonly first = injectStatsRequest<StatsResponse>('stats/a/stream', () => ({}));
      readonly second = injectStatsRequest<StatsResponse>('stats/b/stream', () => ({}));
      readonly third = injectStatsRequest<StatsResponse>('stats/c/stream', () => ({}));
    }
    TestBed.configureTestingModule({
      providers: [
        ...provideApiTesting(),
        provideRouter([{ path: 'groups/:groupId/stats', component: CardsHost }]),
      ],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    const harness = await RouterTestingHarness.create();
    const host = await harness.navigateByUrl(`/groups/${GROUP}/stats`, CardsHost);
    TestBed.tick();
    await tick();
    const first = backend().expectOne(`${API}/v1/groups/${GROUP}/stats/a/stream`);
    const second = backend().expectOne(`${API}/v1/groups/${GROUP}/stats/b/stream`);
    backend().expectNone(`${API}/v1/groups/${GROUP}/stats/c/stream`);
    // The card that waits shows the extraction as running, not a failure.
    expect(host.third.loading()).toBe(true);
    expect(host.third.errorMessage()).toBeNull();

    first.flush(streamOf(RESPONSE));
    await tick();
    TestBed.tick();
    const third = backend().expectOne(`${API}/v1/groups/${GROUP}/stats/c/stream`);
    second.flush(streamOf(RESPONSE));
    third.flush(streamOf(RESPONSE));
    await tick();
    TestBed.tick();
    expect(host.third.response()).toEqual(RESPONSE);
  });
});
