import { HttpClient, HttpEventType, HttpHeaders, HttpHeaderResponse } from '@angular/common/http';
import { TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { STREAM_TEXT } from '../../core/api/stream-text.interceptor';
import { decodeBase64, statsStream } from './stats-stream';

const PATH = '/v1/groups/g1/stats/query/stream';
const URL = `${API}${PATH}`;
const BODY = { queries: [] };

const progress = (done: number, total: number) => JSON.stringify({ type: 'progress', done, total });
const result = (data: unknown = { meta: {}, results: {} }) =>
  JSON.stringify({ type: 'result', data });
const fileStart = JSON.stringify({ type: 'fileStart', contentType: 'text/csv' });
const fileChunk = (base64: string) => JSON.stringify({ type: 'fileChunk', base64 });
const fileEnd = (bytes: number) => JSON.stringify({ type: 'fileEnd', bytes });
/** "a;b\n" as a whole export stream. */
const file = [fileStart, fileChunk('YTti'), fileChunk('Cg=='), fileEnd(4)].join('\n');

function run(expect: 'result' | 'file' = 'result') {
  TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
  const events: unknown[] = [];
  const state: { error: unknown; completed: boolean } = { error: undefined, completed: false };
  const subscription = statsStream(TestBed.inject(HttpClient), PATH, BODY, expect as 'file', [
    'text/csv',
  ]).subscribe({
    next: (event) => events.push(event),
    error: (error: unknown) => (state.error = error),
    complete: () => (state.completed = true),
  });
  const call = backend().expectOne(URL);
  return { call, events, state, subscription };
}

/** A piece of the body: only the text that arrived since the previous one (the streaming interceptor reports it so). */
const chunk = (call: TestRequest, partialText: string | undefined) =>
  call.event({
    type: HttpEventType.DownloadProgress,
    loaded: partialText?.length ?? 0,
    partialText,
  });

describe('statsStream', () => {
  afterEach(() => {
    backend().verify();
  });

  it('posts the body asking for the progress of a text answer', () => {
    const { call } = run();
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual(BODY);
    expect(call.request.responseType).toBe('text');
    expect(call.request.reportProgress).toBe(true);
    call.flush('');
  });

  it('posts a request the streaming interceptor answers', () => {
    const { call } = run();
    expect(call.request.context.get(STREAM_TEXT)).toBe(true);
    call.flush('');
  });

  it('emits every line once, as soon as it is complete, and ends with the result', () => {
    const { call, events, state } = run();
    call.event({ type: HttpEventType.Sent });
    chunk(call, progress(0, 3).slice(0, 10));
    expect(events).toEqual([]);
    chunk(call, `${progress(0, 3).slice(10)}\n${progress(1, 3).slice(0, 5)}`);
    expect(events).toEqual([{ type: 'progress', done: 0, total: 3 }]);
    chunk(call, `${progress(1, 3).slice(5)}\n\n`);
    chunk(call, undefined);
    expect(events).toHaveLength(2);
    expect(state.completed).toBe(false);
    call.flush(result());
    expect(events).toEqual([
      { type: 'progress', done: 0, total: 3 },
      { type: 'progress', done: 1, total: 3 },
      { type: 'result', data: { meta: {}, results: {} } },
    ]);
    expect(state.completed).toBe(true);
    expect(state.error).toBeUndefined();
  });

  it('reads a stream that arrives in many small pieces, and ignores what follows its final line', () => {
    const { call, events, state } = run();
    const text = `${progress(3, 3)}\n${result()}\n${progress(9, 9)}\n`;
    for (const piece of text.match(/.{1,7}/gs)!) {
      chunk(call, piece);
    }
    expect(events).toEqual([
      { type: 'progress', done: 3, total: 3 },
      { type: 'result', data: { meta: {}, results: {} } },
    ]);
    call.flush('');
    expect(state.completed).toBe(true);
  });

  it('reads the last line of the final response when it has no newline', () => {
    const { call, events } = run();
    chunk(call, `${progress(1, 2)}\n`);
    call.flush(result());
    expect(events).toHaveLength(2);
  });

  describe('the export file', () => {
    it('is built from its chunks at the end, with the name of the header of the response head', async () => {
      const { call, events, state } = run('file');
      call.event(
        new HttpHeaderResponse({
          status: 200,
          headers: new HttpHeaders({ 'Content-Disposition': 'attachment; filename="s.csv"' }),
        }),
      );
      chunk(call, `${fileStart}\n${progress(0, 1)}\n${fileChunk('YTti')}\n`);
      expect(events).toHaveLength(1);
      chunk(call, `${fileChunk('Cg==')}\n${fileEnd(4)}\n`);
      expect(events).toHaveLength(2);
      const step = events[1] as {
        type: string;
        blob: Blob;
        contentType: string;
        disposition: string;
      };
      expect(step).toMatchObject({
        type: 'file',
        contentType: 'text/csv',
        disposition: 'attachment; filename="s.csv"',
      });
      expect(await step.blob.text()).toBe('a;b\n');
      expect(step.blob.type).toBe('text/csv');
      call.flush('');
      expect(state.completed).toBe(true);
    });

    it('takes the disposition from the final response when the head did not carry it', () => {
      const { call, events } = run('file');
      call.flush(file, { headers: { 'Content-Disposition': 'attachment; filename="late.csv"' } });
      expect(events).toEqual([
        expect.objectContaining({ disposition: 'attachment; filename="late.csv"' }),
      ]);
    });

    it('has no disposition when the server sends none', () => {
      const { call, events } = run('file');
      call.flush(file);
      expect(events).toEqual([expect.objectContaining({ disposition: null })]);
    });

    it('accepts the allowed content type whatever its case and parameters', () => {
      const { call, events } = run('file');
      call.flush(
        [
          JSON.stringify({ type: 'fileStart', contentType: 'TEXT/CSV; charset=utf-8' }),
          fileEnd(0),
        ].join('\n'),
      );
      expect(events).toHaveLength(1);
    });

    it.each([
      [
        'a content type that is not allowed',
        JSON.stringify({ type: 'fileStart', contentType: 'text/html' }),
      ],
      ['a second start', `${fileStart}\n${fileStart}`],
      ['a chunk before the start', fileChunk('YQ==')],
      ['an end before the start', fileEnd(0)],
      ['a start without its content type', JSON.stringify({ type: 'fileStart' })],
      ['a chunk without data', `${fileStart}\n${JSON.stringify({ type: 'fileChunk' })}`],
      ['a chunk that is not base64', `${fileStart}\n${fileChunk('***')}`],
      ['a byte count that does not match', `${fileStart}\n${fileChunk('YQ==')}\n${fileEnd(2)}`],
      [
        'a byte count that is not a number',
        `${fileStart}\n${JSON.stringify({ type: 'fileEnd', bytes: '0' })}`,
      ],
      [
        'the old single file line',
        JSON.stringify({ type: 'file', contentType: 'text/csv', base64: 'YQ==' }),
      ],
    ])('fails with a bad answer on %s, and gives no file', (_name, text) => {
      const { call, events, state } = run('file');
      call.flush(`${text}\n`);
      expect(events).toEqual([]);
      expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
    });

    it('discards what it received when an error line comes instead of the end', () => {
      const { call, events, state } = run('file');
      chunk(call, `${fileStart}\n${fileChunk('YQ==')}\n`);
      chunk(
        call,
        `${JSON.stringify({ type: 'error', error: { code: 'STATS_TIMEOUT', message: 'x' } })}\n`,
      );
      expect(events).toEqual([]);
      expect(state.error).toMatchObject({ code: 'STATS_TIMEOUT' });
    });

    it('does not keep the text it has read: a file of many chunks is only its decoded parts', async () => {
      const { call, events } = run('file');
      const chunks = 50;
      chunk(call, `${fileStart}\n`);
      for (let i = 0; i < chunks; i++) {
        chunk(call, `${fileChunk('AAAA'.repeat(1000))}\n`);
      }
      chunk(call, `${fileEnd(chunks * 3000)}\n`);
      const step = events[0] as { blob: Blob };
      expect(step.blob.size).toBe(chunks * 3000);
    });
  });

  it('fails with the code of an error line', () => {
    const { call, events, state } = run();
    call.flush(
      `${progress(0, 2)}\n${JSON.stringify({ type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'troppe righe' } })}\n`,
    );
    expect(events).toHaveLength(1);
    expect(state.error).toBeInstanceOf(ApiError);
    expect(state.error).toMatchObject({ code: 'STATS_TOO_HEAVY', message: 'troppe righe' });
    expect(state.completed).toBe(false);
  });

  it.each([
    [
      'an error line with an unknown code',
      JSON.stringify({ type: 'error', error: { code: 'WHAT', message: 'x' } }),
    ],
    ['an error line without error', JSON.stringify({ type: 'error' })],
    ['a line that is not JSON', '{"type":"progress"'],
    ['a line that is not an object', '[1,2]'],
    ['a progress without integers', JSON.stringify({ type: 'progress', done: 1.5, total: 3 })],
    ['a line of an unknown type', JSON.stringify({ type: 'other' })],
    ['a file line where a result is expected', fileStart],
    ['a result without data', JSON.stringify({ type: 'result' })],
  ])('fails with a bad answer on %s', (_name, line) => {
    const { call, state } = run();
    call.flush(`${line}\n`);
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR', status: 200 });
  });

  it('fails with a bad answer on a result line where a file is expected', () => {
    const { call, state } = run('file');
    call.flush(`${JSON.stringify({ type: 'result', data: {} })}\n`);
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('fails when the stream ends without its final line', () => {
    const { call, events, state } = run();
    call.flush(`${progress(1, 2)}\n`);
    expect(events).toHaveLength(1);
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('fails when the stream is empty', () => {
    const { call, state } = run();
    call.flush(null);
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('stops reading at the first line that fails', () => {
    const { call, events, state } = run();
    call.flush(`nope\n${progress(1, 2)}\n${result()}\n`);
    expect(events).toEqual([]);
    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('turns a refusal before the stream into the ApiError of the envelope', () => {
    const { call, state } = run();
    call.flush(JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'x', details: [] } }), {
      status: 422,
      statusText: 'Unprocessable Entity',
    });
    expect(state.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });
  });

  it('cancels the request when unsubscribed', () => {
    const { call, subscription } = run();
    subscription.unsubscribe();
    expect(call.cancelled).toBe(true);
  });
});

describe('decodeBase64', () => {
  afterEach(() => {
    delete (Uint8Array as unknown as Record<string, unknown>)['fromBase64'];
  });

  it('decodes the bytes with the loop where the engine has no decoder', () => {
    delete (Uint8Array as unknown as Record<string, unknown>)['fromBase64'];
    expect(Array.from(decodeBase64('AP8='))).toEqual([0, 255]);
    expect(decodeBase64('')).toHaveLength(0);
  });

  it('uses the decoder of the engine when there is one', () => {
    const fromBase64 = vi.fn(() => new Uint8Array([7]));
    (Uint8Array as unknown as Record<string, unknown>)['fromBase64'] = fromBase64;
    expect(Array.from(decodeBase64('Bw=='))).toEqual([7]);
    expect(fromBase64).toHaveBeenCalledWith('Bw==');
  });

  it('refuses what the decoder of the engine refuses', () => {
    (Uint8Array as unknown as Record<string, unknown>)['fromBase64'] = () => {
      throw new SyntaxError('bad');
    };
    expect(() => decodeBase64('***')).toThrow(ApiError);
  });

  it('refuses text that is not base64 with the loop', () => {
    delete (Uint8Array as unknown as Record<string, unknown>)['fromBase64'];
    expect(() => decodeBase64('***')).toThrow(ApiError);
  });
});
