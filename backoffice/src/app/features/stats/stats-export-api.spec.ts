import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { HttpEventType } from '@angular/common/http';
import { ApiError } from '../../core/api/api-error';
import { UmMode } from '../../core/um/um-mode';
import {
  ExportRoute,
  exportFileName,
  PRINT_PAGE,
  REVOKE_DELAY_MS,
  StatsExportApi,
} from './stats-export-api';
import { StatsExportRequest } from './stats.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/stats/export/stream`;

const REQUEST: StatsExportRequest = {
  format: 'csv',
  query: {
    from: '2026-11-01',
    to: '2026-11-30',
    queries: [{ id: 'byDay', measures: ['revenue'] }],
  },
  report: {
    title: 'Vendite per giorno',
    sections: [
      { query: 'byDay', title: 'Venduto', columns: [{ key: 'revenue', label: 'Venduto' }] },
    ],
  },
};

describe('exportFileName', () => {
  it('takes the safe name of the header, quoted or not', () => {
    expect(exportFileName('attachment; filename="stats-2026-11.csv"', 'csv')).toBe(
      'stats-2026-11.csv',
    );
    expect(exportFileName('attachment; filename=report_1.pdf; size=2', 'pdf')).toBe('report_1.pdf');
  });

  it.each([
    null,
    'attachment',
    'attachment; filename=""',
    'attachment; filename="../etc/passwd"',
    'attachment; filename="a b.csv"',
    'attachment; filename=".hidden"',
    'attachment; filename="reportà.csv"',
  ])('falls back to stats.<ext> for %s', (header) => {
    expect(exportFileName(header, 'xlsx')).toBe('stats.xlsx');
  });
});

const progressLine = (done: number, total: number) =>
  `${JSON.stringify({ type: 'progress', done, total })}\n`;
/** The lines of a whole file "a;b\n" as the chunked stream of an export of the given content type. */
const fileLines = (contentType = 'text/csv') =>
  [
    JSON.stringify({ type: 'fileStart', contentType }),
    JSON.stringify({ type: 'fileChunk', base64: 'YTtiCg==' }),
    JSON.stringify({ type: 'fileEnd', bytes: 4 }),
  ].join('\n');
const fileLine = fileLines();
const errorLine = (code: string) =>
  `${JSON.stringify({ type: 'error', error: { code, message: 'x' } })}\n`;

describe('StatsExportApi', () => {
  let created: Blob[];
  let revoked: string[];
  let anchor: { href: string; download: string; connected: boolean } | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    created = [];
    revoked = [];
    anchor = undefined;
    vi.spyOn(URL_API, 'createObjectURL').mockImplementation((blob) => {
      created.push(blob as Blob);
      return 'blob:fake-1';
    });
    vi.spyOn(URL_API, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(url);
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      anchor = { href: this.href, download: this.download, connected: this.isConnected };
    });
  });

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
  });

  /** Subscribes to an export; the request is sent at once. */
  async function start(request: StatsExportRequest = REQUEST, route?: ExportRoute, name?: string) {
    TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
    const progress: unknown[] = [];
    const state: { error: unknown; completed: boolean } = { error: undefined, completed: false };
    const subscription = TestBed.inject(StatsExportApi)
      .download(GROUP, request, route, name)
      .subscribe({
        next: (step) => progress.push(step),
        error: (error: unknown) => (state.error = error),
        complete: () => (state.completed = true),
      });
    await vi.advanceTimersByTimeAsync(0);
    const url = `${API}/v1/groups/${GROUP}/${(route ?? 'export').startsWith('crm/') ? '' : 'stats/'}${route ?? 'export'}/stream`;
    return { call: backend().expectOne(url), progress, state, subscription };
  }

  it('posts the request as it is, reports the progress and saves the file under the name of the server', async () => {
    const { call, progress, state } = await start();
    expect(call.request.method).toBe('POST');
    expect(call.request.responseType).toBe('text');
    expect(call.request.body).toEqual(REQUEST);
    const first = progressLine(0, 2);
    call.event({ type: HttpEventType.DownloadProgress, loaded: first.length, partialText: first });
    expect(progress).toEqual([{ done: 0, total: 2 }]);
    expect(created).toEqual([]);
    call.flush(`${progressLine(2, 2)}${fileLine}\n`, {
      headers: { 'Content-Disposition': 'attachment; filename="stats-1.csv"' },
    });
    expect(progress).toEqual([
      { done: 0, total: 2 },
      { done: 2, total: 2 },
    ]);
    expect(state.completed).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]!.type).toBe('text/csv');
    expect(await created[0]!.text()).toBe('a;b\n');
    expect(anchor).toEqual({ href: 'blob:fake-1', download: 'stats-1.csv', connected: true });
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(REVOKE_DELAY_MS - 1);
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(revoked).toEqual(['blob:fake-1']);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('saves the file under the name it is given rather than the one of the server', async () => {
    const { call, state } = await start(REQUEST, undefined, 'venduto-2026-11-01_2026-11-30.csv');
    call.flush(fileLine, {
      headers: { 'Content-Disposition': 'attachment; filename="stats-1.csv"' },
    });
    expect(state.completed).toBe(true);
    expect(anchor?.download).toBe('venduto-2026-11-01_2026-11-30.csv');
  });

  it('saves a text made on the page under its name and type', async () => {
    TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
    TestBed.inject(StatsExportApi).saveText('a;b\r\n', 'text/csv;charset=utf-8', 'abc.csv');
    expect(created).toHaveLength(1);
    expect(created[0]!.type).toBe('text/csv;charset=utf-8');
    expect(await created[0]!.text()).toBe('a;b\r\n');
    expect(anchor).toEqual({ href: 'blob:fake-1', download: 'abc.csv', connected: true });
    vi.advanceTimersByTime(REVOKE_DELAY_MS);
    expect(revoked).toEqual(['blob:fake-1']);
  });

  it.each([
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['pdf', 'application/pdf'],
  ] as const)('accepts the content type of %s', async (format, type) => {
    const { call, state } = await start({ ...REQUEST, format });
    call.flush(fileLines(type));
    expect(state.completed).toBe(true);
  });

  it.each(['advanced-report/export', 'compare/export'] as const)(
    'posts to the stream of the %s route',
    async (route) => {
      const { call, state } = await start(REQUEST, route);
      call.flush(fileLine);
      expect(state.completed).toBe(true);
    },
  );

  it.each(['crm/customers/export', 'crm/overview/export', 'crm/birthdays/export'] as const)(
    'posts the %s route to the CRM of the group, with no stats prefix, and saves the file',
    async (route) => {
      const { call, state } = await start(REQUEST, route);
      expect(call.request.url).toBe(`${API}/v1/groups/${GROUP}/${route}/stream`);
      expect(call.request.url).not.toContain('/stats/');
      expect(call.request.body).toEqual(REQUEST);
      call.flush(fileLine);
      expect(state.completed).toBe(true);
      expect(created).toHaveLength(1);
    },
  );

  it('encodes the group in the URL of a CRM export too', async () => {
    TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
    const subscription = TestBed.inject(StatsExportApi)
      .download('a/b', REQUEST, 'crm/overview/export')
      .subscribe();
    await vi.advanceTimersByTimeAsync(0);
    backend().expectOne(`${API}/v1/groups/a%2Fb/crm/overview/export/stream`);
    subscription.unsubscribe();
  });

  it('refuses the content type of another format', async () => {
    const { call, state } = await start({ ...REQUEST, format: 'pdf' });
    call.flush(fileLine);
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(created).toEqual([]);
  });

  it('names the file stats.<ext> when the header is missing', async () => {
    const { call } = await start({ ...REQUEST, format: 'pdf' });
    call.flush(fileLines('application/pdf'));
    expect(anchor?.download).toBe('stats.pdf');
  });

  it('releases the URL even when the browser fails to start the download', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { call, state } = await start();
    call.flush(fileLine);
    expect(state.error).toEqual(new Error('blocked'));
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(REVOKE_DELAY_MS);
    expect(revoked).toEqual(['blob:fake-1']);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('fails on a file that is not base64, without saving anything', async () => {
    const { call, state } = await start();
    call.flush(
      `${JSON.stringify({ type: 'fileStart', contentType: 'text/csv' })}\n${JSON.stringify({ type: 'fileChunk', base64: '***' })}`,
    );
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(created).toEqual([]);
  });

  it('fails with the code of an error line', async () => {
    const { call, state, progress } = await start();
    call.flush(`${progressLine(1, 4)}${errorLine('STATS_TOO_HEAVY')}`);
    expect(progress).toHaveLength(1);
    expect(state.error).toBeInstanceOf(ApiError);
    expect(state.error).toMatchObject({ code: 'STATS_TOO_HEAVY' });
    expect(created).toEqual([]);
  });

  it('reads the error envelope of a refusal before the stream', async () => {
    const { call, state } = await start();
    call.flush(JSON.stringify({ error: { code: 'STATS_TOO_HEAVY', message: 'x' } }), {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'X-Request-Id': 'req-9' },
    });
    expect(state.error).toMatchObject({ code: 'STATS_TOO_HEAVY', status: 503, requestId: 'req-9' });
    expect(created).toEqual([]);
  });

  it('turns an error that is not JSON into a generic failure', async () => {
    const { call, state } = await start();
    call.flush('<html>bad gateway</html>', { status: 502, statusText: 'Bad Gateway' });
    expect(state.error).toMatchObject({ code: 'UNKNOWN_ERROR', status: 502 });
  });

  it('turns the UM mode off on UM_REQUIRED, like any other request', async () => {
    const expire = vi.fn();
    TestBed.configureTestingModule({
      providers: [...provideApiTesting(), { provide: UmMode, useValue: { expire } }],
    });
    let caught: unknown;
    TestBed.inject(StatsExportApi)
      .download(GROUP, REQUEST)
      .subscribe({ error: (error: unknown) => (caught = error) });
    await vi.advanceTimersByTimeAsync(0);
    backend()
      .expectOne(URL)
      .flush(JSON.stringify({ error: { code: 'UM_REQUIRED', message: 'x' } }), {
        status: 403,
        statusText: 'Forbidden',
      });
    expect(caught).toMatchObject({ code: 'UM_REQUIRED' });
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it('passes a network failure on as a failure', async () => {
    const { call, state } = await start();
    call.error(new ProgressEvent('error'));
    expect(state.error).toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('cancels the request when unsubscribed', async () => {
    const { call, subscription } = await start();
    subscription.unsubscribe();
    expect(call.cancelled).toBe(true);
  });
});

describe('PRINT_PAGE', () => {
  it('prints the window by default', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    TestBed.inject(PRINT_PAGE)();
    expect(print).toHaveBeenCalledTimes(1);
  });
});

const URL_API = globalThis.URL;
