import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import type { Logger } from '../../src/shared/logging/logger.ts';
import type { StatsService, StatsStreamRelay } from '../../src/modules/stats/stats.service.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import type { StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import { createStatsController, relayTo, wireOf } from '../../src/modules/stats/stats.controller.ts';

/** A response that records what is written and can refuse a write until it drains. */
class FakeResponse extends EventEmitter {
  destroyed = false;
  headers: Record<string, string> = {};
  statusCode = 0;
  written: string[] = [];
  ended = false;
  destroyedByRelay = false;
  flushed = false;
  /** Writes that answer `false`, as a socket whose buffer is full does. */
  refuse = 0;
  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  set(headers: Record<string, string>): this {
    this.headers = headers;
    return this;
  }
  flushHeaders(): void {
    this.flushed = true;
  }
  write(chunk: string | Buffer): boolean {
    this.written.push(chunk.toString());
    if (this.refuse > 0) {
      this.refuse -= 1;
      return false;
    }
    return true;
  }
  end(): void {
    this.ended = true;
  }
  destroy(): void {
    this.destroyedByRelay = true;
    this.destroyed = true;
  }
}

async function* lines(...all: StatsStreamLine[]): AsyncGenerator<StatsStreamLine> {
  yield* all;
}
const progress = (done: number): StatsStreamLine => ({ type: 'progress', done, total: 3 });

describe('the relay of a statistics stream', () => {
  it('sends the headers of a stream before the first line, one line per write, and ends the response with the stream', async () => {
    const res = new FakeResponse();
    await relayTo(res as unknown as Response, { headers: { 'Content-Disposition': 'attachment; filename="x.csv"' } })(lines(progress(0), { type: 'result', data: { a: 1 }, raw: Buffer.from('{"type":"result","data":{"a":1}}') }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.headers, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no', 'Content-Disposition': 'attachment; filename="x.csv"' });
    assert.deepEqual([res.flushed, res.ended], [true, true]);
    assert.equal(res.written.join(''), '{"type":"progress","done":0,"total":3}\n{"type":"result","data":{"a":1}}\n');
    assert.deepEqual(res.written.slice(1), ['{"type":"result","data":{"a":1}}', '\n'], 'the bytes of the service go out as they are');
  });

  it('writes an error as its code and message (and details), never the error object', () => {
    assert.deepEqual(wireOf({ type: 'error', error: new AppError('BUSY') }), { type: 'error', error: { code: 'BUSY', message: new AppError('BUSY').message } });
    const details = [{ field: 'a', issue: 'b' }];
    assert.deepEqual(wireOf({ type: 'error', error: new AppError('VALIDATION_ERROR', { details }) }), { type: 'error', error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details } });
  });

  it('waits for the client to take what it was sent when the socket is full, and goes on when it drains or the client leaves', async () => {
    for (const event of ['drain', 'close']) {
      const res = new FakeResponse();
      res.refuse = 1;
      const done = relayTo(res as unknown as Response)(lines(progress(0), progress(1)));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(res.written.length, 1, 'the second line waits');
      res.emit(event);
      await done;
      assert.equal(res.written.length, 2);
      assert.equal(res.listenerCount('drain') + res.listenerCount('close'), 0);
    }
  });

  it('writes nothing more to a client that left, and stops reading the stream', async () => {
    const res = new FakeResponse();
    let taken = 0;
    async function* source(): AsyncGenerator<StatsStreamLine> {
      for (let done = 0; done < 5; done += 1) {
        taken += 1;
        yield progress(done);
        res.destroyed = true;
      }
    }
    await relayTo(res as unknown as Response)(source());
    assert.deepEqual([res.written.length, taken, res.ended], [1, 2, true]);
  });

  it('cuts a client that does not read within the time allowed: the connection is destroyed, the stream of the service is abandoned, and the stall is reported', async () => {
    const res = new FakeResponse();
    res.refuse = 1;
    let taken = 0;
    let closed = false;
    async function* source(): AsyncGenerator<StatsStreamLine> {
      try {
        for (let done = 0; done < 5; done += 1) {
          taken += 1;
          yield progress(done);
        }
      } finally {
        closed = true;
      }
    }
    let stalled = 0;
    const started = Date.now();
    await relayTo(res as unknown as Response, { stallMs: 30, onStalled: () => void (stalled += 1) })(source());
    assert.ok(Date.now() - started >= 25);
    assert.deepEqual([stalled, taken, closed, res.destroyedByRelay, res.written.length, res.ended], [1, 1, true, true, 1, false]);
    assert.equal(res.listenerCount('drain') + res.listenerCount('close'), 0);
    // Without a callback the stall is still a cut; and a client that drains in time is not cut, however long the whole takes.
    const quiet = new FakeResponse();
    quiet.refuse = 1;
    await relayTo(quiet as unknown as Response, { stallMs: 20 })(lines(progress(0), progress(1)));
    assert.equal(quiet.destroyedByRelay, true);
    const slow = new FakeResponse();
    slow.refuse = 2;
    const done = relayTo(slow as unknown as Response, { stallMs: 200 })(lines(progress(0), progress(1), progress(2)));
    for (let n = 0; n < 2; n += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      slow.emit('drain');
    }
    await done;
    assert.deepEqual([slow.destroyedByRelay, slow.written.length, slow.ended], [false, 3, true]);
  });

  it('reports a cut stream in the log, on the query stream and on the export stream, whatever the resource', async () => {
    const events: Array<[string, unknown]> = [];
    const logger = { warn: (message: string, fields: unknown) => void events.push([message, fields]) } as unknown as Logger;
    const service = {
      queryStream: async (_p: unknown, _a: unknown, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))),
      exportStream: async (_p: unknown, _a: unknown, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))),
    } as unknown as StatsService;
    const controller = createStatsController(service, logger, 20);
    for (const handler of [controller.queryStream, controller.exportStream, controller.compare.queryStream]) {
      const res = new FakeResponse() as FakeResponse & { locals: unknown };
      res.refuse = 1;
      res.locals = { auth: {}, groupAccess: {}, sessionId: 's', input: { body: { format: 'csv', query: {} } } };
      await handler({} as Request, res as unknown as Response, () => undefined);
      assert.equal(res.destroyedByRelay, true);
    }
    assert.deepEqual(events, Array(3).fill(['a statistics stream was cut: the client did not read it', { stallMs: 20 }]));
  });
});
