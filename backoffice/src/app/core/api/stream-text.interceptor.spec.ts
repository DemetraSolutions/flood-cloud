import {
  HttpClient,
  HttpContext,
  HttpEventType,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { STREAM_FETCH, STREAM_TEXT, streamTextInterceptor } from './stream-text.interceptor';

const URL = 'https://api.test/v1/stats';

/** A fake answer whose body comes in the given pieces of bytes. */
function answer(pieces: string[], init: { ok?: boolean; status?: number; text?: string } = {}) {
  const encoder = new TextEncoder();
  const queue = pieces.map((piece) => encoder.encode(piece));
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: 'OK',
    headers: new Headers({ 'Content-Disposition': 'attachment; filename="a.csv"' }),
    text: async () => init.text ?? '',
    body: {
      getReader: () => ({
        read: async () =>
          queue.length === 0
            ? { done: true, value: undefined }
            : { done: false, value: queue.shift() },
      }),
    },
  } as unknown as Response;
}

function setup(send: typeof fetch) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([streamTextInterceptor])),
      { provide: STREAM_FETCH, useValue: send },
    ],
  });
  const http = TestBed.inject(HttpClient);
  const events: any[] = [];
  const state: { error: any; completed: boolean } = { error: undefined, completed: false };
  const post = (context = new HttpContext().set(STREAM_TEXT, true), body: unknown = { a: 1 }) =>
    http
      .post(URL, body, { observe: 'events', reportProgress: true, responseType: 'text', context })
      .subscribe({
        next: (event) => events.push(event),
        error: (error: unknown) => (state.error = error),
        complete: () => (state.completed = true),
      });
  return { post, events, state };
}

const later = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('streamTextInterceptor', () => {
  it('reads the answer in pieces: the head, a download event with only the new text for each piece, and an empty final response', async () => {
    const send = vi.fn(async () => answer(['ab', 'cd\n', '']));
    const { post, events, state } = setup(send as unknown as typeof fetch);
    post();
    await later();
    expect(events.map((event) => event.type)).toEqual([
      HttpEventType.ResponseHeader,
      HttpEventType.DownloadProgress,
      HttpEventType.DownloadProgress,
      HttpEventType.Response,
    ]);
    expect(events[1].partialText).toBe('ab');
    expect(events[2].partialText).toBe('cd\n');
    expect(events[2].loaded).toBe(5);
    expect(events[0].headers.get('Content-Disposition')).toBe('attachment; filename="a.csv"');
    expect(events[3].body).toBe('');
    expect(state.completed).toBe(true);
  });

  it('sends the request the other interceptors prepared: method, headers, JSON body', async () => {
    const send = vi.fn(async () => answer([]));
    const { post } = setup(send as unknown as typeof fetch);
    post();
    await later();
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    expect(init.credentials).toBe('same-origin');
    const headers = init.headers as Headers;
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('Accept')).toContain('application/json');
  });

  it('keeps the headers the request already has, and sends no body for a request without one', async () => {
    const send = vi.fn(async () => answer([]));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([streamTextInterceptor])),
        { provide: STREAM_FETCH, useValue: send },
      ],
    });
    TestBed.inject(HttpClient)
      .post(URL, null, {
        headers: { Authorization: 'Bearer t', 'Content-Type': 'text/plain' },
        withCredentials: true,
        responseType: 'text',
        context: new HttpContext().set(STREAM_TEXT, true),
      })
      .subscribe();
    await later();
    const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Headers).get('Authorization')).toBe('Bearer t');
    expect((init.headers as Headers).get('Content-Type')).toBe('text/plain');
    expect(init.body).toBeNull();
    expect(init.credentials).toBe('include');
  });

  it('fails with an HttpErrorResponse that has the body as text when the server refuses', async () => {
    const send = vi.fn(async () => answer([], { ok: false, status: 422, text: '{"error":1}' }));
    const { post, events, state } = setup(send as unknown as typeof fetch);
    post();
    await later();
    expect(events).toEqual([]);
    expect(state.error).toMatchObject({ status: 422, error: '{"error":1}', url: URL });
  });

  it('fails with status 0 when the network fails', async () => {
    const send = vi.fn(async () => {
      throw new TypeError('network');
    });
    const { post, state } = setup(send as unknown as typeof fetch);
    post();
    await later();
    expect(state.error).toMatchObject({ status: 0 });
  });

  it('aborts the request when unsubscribed, without reporting the abort', async () => {
    let signal: AbortSignal | null | undefined;
    const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        ),
      );
    });
    const { post, state } = setup(send as unknown as typeof fetch);
    const subscription = post();
    await later();
    subscription.unsubscribe();
    await later();
    expect(signal!.aborted).toBe(true);
    expect(state.error).toBeUndefined();
  });

  it('leaves a request that is not marked to the next handler', async () => {
    const send = vi.fn();
    const { post } = setup(send as unknown as typeof fetch);
    expect(() => post(new HttpContext())).not.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('uses the fetch of the page by default', () => {
    const real = vi.fn(async () => answer([]));
    vi.stubGlobal('fetch', real);
    TestBed.inject(STREAM_FETCH)(URL, {});
    expect(real).toHaveBeenCalledWith(URL, {});
    vi.unstubAllGlobals();
  });
});
