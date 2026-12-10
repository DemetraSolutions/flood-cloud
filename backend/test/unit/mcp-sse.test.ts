import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { MCP_HEARTBEAT_MS, MCP_PROGRESS_INTERVAL_MS, createSseSession } from '../../src/modules/mcp/mcp.sse.ts';

/** A response that records what is written; `full` makes `write` answer `false` (the buffer of the socket is full). */
function fakeResponse(options: { full?: boolean } = {}) {
  const emitter = new EventEmitter();
  const written: string[] = [];
  const res = Object.assign(emitter, {
    locals: {} as Record<string, unknown>,
    headers: {} as Record<string, string>,
    statusCode: 0,
    destroyed: false,
    writableEnded: false,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    set(headers: Record<string, string>) {
      Object.assign(res.headers, headers);
      return res;
    },
    flushHeaders() {},
    write(chunk: string) {
      written.push(chunk);
      return options.full !== true;
    },
    end() {
      res.writableEnded = true;
    },
    destroy() {
      res.destroyed = true;
      emitter.emit('close');
    },
  });
  return { res: res as unknown as Response & typeof res, written };
}

const clock = (start = 0) => {
  let at = start;
  return { now: () => at, advance: (ms: number) => void (at += ms) };
};

describe('the stream of server-sent events', () => {
  it('opens with the headers of a stream that nobody compresses, buffers or keeps', () => {
    const { res } = fakeResponse();
    const session = createSseSession(res, { progressToken: 'p', now: Date.now, onStalled: () => undefined });
    assert.deepEqual([session.opened, session.alive], [false, false]);
    session.open();
    assert.deepEqual([session.opened, session.alive, res.statusCode, res.locals['noCompression']], [true, true, 200, true]);
    assert.equal(res.headers['Content-Type'], 'text/event-stream; charset=utf-8');
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['X-Accel-Buffering'], 'no');
    res.destroy();
    assert.equal(session.alive, false);
  });

  it('sends progress at most once a second, never backwards, and the final message last', async () => {
    const { res, written } = fakeResponse();
    const time = clock(1000);
    const session = createSseSession(res, { progressToken: 7, now: time.now, onStalled: () => undefined });
    session.open();
    await session.progress(0, 10);
    await session.progress(1, 10);
    await session.progress(2, 10);
    time.advance(MCP_PROGRESS_INTERVAL_MS - 1);
    await session.progress(3, 10);
    time.advance(1);
    await session.progress(1, 10);
    await session.progress(2, 10);
    await session.progress(4, 3);
    await session.finish({ jsonrpc: '2.0', id: 1, result: {} });
    const events = written.map((chunk) => chunk.replace(/^event: message\ndata: /, '').trim()).map((data) => JSON.parse(data) as { method?: string; params?: { progress: number; total?: number }; result?: unknown });
    assert.deepEqual(events.map((event) => event.params?.progress ?? 'final'), [1, 2, 'final']);
    assert.deepEqual(events[0]!.params, { progressToken: 7, progress: 1, total: 10 });
    assert.equal(res.writableEnded, true);
  });

  it('leaves out the total when it is smaller than the progress', async () => {
    const { res, written } = fakeResponse();
    const session = createSseSession(res, { progressToken: 'p', now: Date.now, onStalled: () => undefined });
    session.open();
    await session.progress(5, 3);
    assert.deepEqual(JSON.parse(written[0]!.split('data: ')[1]!), { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p', progress: 5 } });
  });

  it('writes a heartbeat comment while it is idle, and stops when it is closed', async () => {
    const { res, written } = fakeResponse();
    const session = createSseSession(res, { progressToken: 'p', heartbeatMs: 5, now: Date.now, onStalled: () => undefined });
    session.open();
    // Waits for the second heartbeat instead of a fixed time: under the load of the whole suite a timer of 5 ms may fire late.
    for (const deadline = Date.now() + 5_000; written.length < 2 && Date.now() < deadline; ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(written.length >= 2);
    assert.ok(written.every((chunk) => chunk === ': keepalive\n\n'));
    await session.finish({ jsonrpc: '2.0', id: 1, result: {} });
    const count = written.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(written.length, count);
    assert.equal(MCP_HEARTBEAT_MS, 15_000);
  });

  it('writes nothing once the client left, and a final message to a closed stream only closes it', async () => {
    const { res, written } = fakeResponse();
    const session = createSseSession(res, { progressToken: 'p', heartbeatMs: 5, now: Date.now, onStalled: () => undefined });
    session.open();
    res.emit('close');
    await session.progress(1, 2);
    await session.finish({ jsonrpc: '2.0', id: 1, result: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(written, []);
    assert.equal(session.alive, false);
  });

  it('waits for a client that is slow to read, and goes on when it drains', async () => {
    const { res, written } = fakeResponse({ full: true });
    const session = createSseSession(res, { progressToken: 'p', stallMs: 1000, now: Date.now, onStalled: () => assert.fail('not stalled') });
    session.open();
    const pending = session.progress(1, 2);
    setTimeout(() => res.emit('drain'), 5);
    await pending;
    assert.equal(written.length, 1);
    assert.equal(session.alive, true);
  });

  it('cuts a client that does not read within the stall time', async () => {
    const { res } = fakeResponse({ full: true });
    let stalled = 0;
    const session = createSseSession(res, { progressToken: 'p', stallMs: 10, now: Date.now, onStalled: () => void (stalled += 1) });
    session.open();
    await session.progress(1, 2);
    assert.equal(stalled, 1);
    assert.equal(res.destroyed, true);
    assert.equal(session.alive, false);
    await session.finish({ jsonrpc: '2.0', id: 1, result: {} });
  });
});
