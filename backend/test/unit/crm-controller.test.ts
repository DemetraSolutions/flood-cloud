import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import type { Logger } from '../../src/shared/logging/logger.ts';
import { CRM_EXPORT_FILE_BASES, createCrmController } from '../../src/modules/crm/crm.controller.ts';
import { createCrmDefinitionsController } from '../../src/modules/crm/crm.definitions.controller.ts';
import type { CrmDefinitionsService } from '../../src/modules/crm/crm.definitions.service.ts';
import type { CrmContext, CrmService } from '../../src/modules/crm/crm.service.ts';
import type { StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import type { StatsStreamRelay } from '../../src/modules/stats/stats.service.ts';

/** A response that records what is written and can refuse a write until it drains. */
class FakeResponse extends EventEmitter {
  destroyed = false;
  writableFinished = false;
  headers: Record<string, string> = {};
  statusCode = 0;
  written: string[] = [];
  body: unknown;
  refuse = 0;
  locals: Record<string, unknown> = { auth: { role: 'SA' }, groupAccess: {}, sessionId: 's1', requestId: 'req-9', input: { body: { a: 1 } } };
  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  set(headers: Record<string, string>): this {
    this.headers = { ...this.headers, ...headers };
    return this;
  }
  json(body: unknown): this {
    this.body = body;
    return this;
  }
  end(body?: unknown): void {
    this.body = body ?? this.body;
  }
  flushHeaders(): void {}
  write(chunk: string | Buffer): boolean {
    this.written.push(chunk.toString());
    if (this.refuse > 0) {
      this.refuse -= 1;
      return false;
    }
    return true;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

async function* lines(...all: StatsStreamLine[]): AsyncGenerator<StatsStreamLine> {
  yield* all;
}
const progress = (done: number): StatsStreamLine => ({ type: 'progress', done, total: 2 });
const request = { ip: '203.0.113.5', get: (name: string) => (name === 'user-agent' ? 'agent/1' : undefined) } as unknown as Request;

describe('the controller of the CRM', () => {
  it('names the files of the exports without anything of the request in them', () => {
    assert.deepEqual({ ...CRM_EXPORT_FILE_BASES }, { customers: 'crm-customers', overview: 'crm-overview', birthdays: 'crm-birthdays' });
  });

  it('passes the session, the client of the request and a signal that fires when the client leaves before the answer, and never when the answer was finished', async () => {
    const contexts: CrmContext[] = [];
    const service = {
      query: async (_p: unknown, _a: unknown, resource: string, _b: unknown, context: CrmContext) => (contexts.push(context), { resource }),
    } as unknown as CrmService;
    const controller = createCrmController(service, {} as Logger);
    for (const finished of [false, true]) {
      const res = new FakeResponse();
      await controller.customers.query(request, res as unknown as Response, () => undefined);
      assert.deepEqual(res.body, { data: { resource: 'customers' } });
      const context = contexts.at(-1)!;
      assert.deepEqual([context.credential.kind, String((context.credential as { id: unknown }).id), context.client], ['session', 's1', { requestId: 'req-9', ip: '203.0.113.5', userAgent: 'agent/1' }]);
      assert.equal(context.signal.aborted, false);
      res.writableFinished = finished;
      res.emit('close');
      assert.equal(context.signal.aborted, !finished);
    }
  });

  it('sends the file of an export with the fixed name and the headers of a download, and the stream of one with the same name in its header', async () => {
    const calls: string[] = [];
    const service = {
      export: async (_p: unknown, _a: unknown, resource: string) => (calls.push(resource), { contentType: 'text/csv; charset=utf-8', body: Buffer.from('a;b\n') }),
      exportStream: async (_p: unknown, _a: unknown, resource: string, _b: unknown, _c: unknown, relay: StatsStreamRelay) => (calls.push(`${resource} stream`), relay(lines(progress(0)))),
    } as unknown as CrmService;
    const controller = createCrmController(service, {} as Logger);
    for (const [resource, name] of [['customers', 'crm-customers.csv'], ['overview', 'crm-overview.csv'], ['birthdays', 'crm-birthdays.csv']] as const) {
      const res = new FakeResponse();
      res.locals['input'] = { body: { format: 'csv', query: {} } };
      await controller[resource].export(request, res as unknown as Response, () => undefined);
      assert.deepEqual([res.statusCode, res.headers['Content-Type'], res.headers['Content-Length'], res.headers['Content-Disposition'], res.headers['Cache-Control'], res.headers['X-Content-Type-Options'], String(res.body)], [200, 'text/csv; charset=utf-8', '4', `attachment; filename="${name}"`, 'no-store', 'nosniff', 'a;b\n']);
      const streamed = new FakeResponse();
      streamed.locals['input'] = { body: { format: 'csv', query: {} } };
      await controller[resource].exportStream(request, streamed as unknown as Response, () => undefined);
      assert.equal(streamed.headers['Content-Disposition'], `attachment; filename="${name}"`);
    }
    for (const format of ['xlsx', 'pdf']) {
      for (const handler of ['export', 'exportStream'] as const) {
        const res = new FakeResponse();
        res.locals['input'] = { body: { format, query: {} } };
        await controller.birthdays[handler](request, res as unknown as Response, () => undefined);
        assert.equal(res.headers['Content-Disposition'], `attachment; filename="crm-birthdays.${format}"`);
      }
    }
    assert.deepEqual(calls.slice(0, 6), ['customers', 'customers stream', 'overview', 'overview stream', 'birthdays', 'birthdays stream']);
  });

  it('streams the lines of a query, and the card of a customer has no export', async () => {
    const service = { queryStream: async (_p: unknown, _a: unknown, _r: string, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))) } as unknown as CrmService;
    const controller = createCrmController(service, {} as Logger);
    const res = new FakeResponse();
    await controller.customer.queryStream(request, res as unknown as Response, () => undefined);
    assert.deepEqual(res.written.filter((text) => text !== '\n').map((text) => JSON.parse(text).done), [0, 1]);
    assert.equal('export' in controller.customer, false);
    assert.equal('exportStream' in controller.customer, false);
  });

  it('reports a stream cut because the client did not read it, on the query stream and on the export stream', async () => {
    const events: Array<[string, unknown]> = [];
    const logger = { warn: (message: string, fields: unknown) => void events.push([message, fields]) } as unknown as Logger;
    const service = {
      queryStream: async (_p: unknown, _a: unknown, _r: string, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))),
      exportStream: async (_p: unknown, _a: unknown, _r: string, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))),
    } as unknown as CrmService;
    const controller = createCrmController(service, logger, 20);
    for (const handler of [controller.customers.queryStream, controller.birthdays.exportStream]) {
      const res = new FakeResponse();
      res.refuse = 1;
      await handler(request, res as unknown as Response, () => undefined);
      assert.equal(res.destroyed, true);
    }
    assert.deepEqual(events, Array(2).fill(['a CRM stream was cut: the client did not read it', { stallMs: 20 }]));
  });
});

describe('the controller of the definitions of the CRM', () => {
  it('reports a preview stream cut because the client did not read it, for a tag and for a segment', async () => {
    const events: Array<[string, unknown]> = [];
    const logger = { warn: (message: string, fields: unknown) => void events.push([message, fields]) } as unknown as Logger;
    const service = {
      previewTagStream: async (_p: unknown, _a: unknown, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))),
      previewSegmentStream: async (_p: unknown, _a: unknown, _b: unknown, _c: unknown, relay: StatsStreamRelay) => relay(lines(progress(0), progress(1))),
    } as unknown as CrmDefinitionsService;
    const controller = createCrmDefinitionsController(service, {} as never, logger, 20);
    for (const handler of [controller.previewTagStream, controller.previewSegmentStream]) {
      const res = new FakeResponse();
      res.refuse = 1;
      await handler(request, res as unknown as Response, () => undefined);
      assert.equal(res.destroyed, true);
    }
    assert.deepEqual(events, Array(2).fill(['a CRM stream was cut: the client did not read it', { stallMs: 20 }]));
  });
});
