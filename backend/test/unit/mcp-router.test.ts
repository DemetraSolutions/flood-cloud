import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { AppError } from '../../src/shared/http/errors.ts';
import { errorHandler } from '../../src/shared/http/error-handler.ts';
import { MCP_CHALLENGE } from '../../src/modules/mcp/mcp.authenticate.ts';
import { createMcpHandler } from '../../src/modules/mcp/mcp.handler.ts';
import type { McpHandlerDeps } from '../../src/modules/mcp/mcp.handler.ts';
import { createMcpRouter } from '../../src/modules/mcp/mcp.router.ts';
import type { McpTools, McpToolResult } from '../../src/modules/mcp/mcp.tools.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { memoryRateLimiter, recordingErrorReporter } from '../helpers/activity.ts';
import { memoryLogger, testConfig } from '../helpers/app.ts';
import { principalOf } from '../helpers/principal.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';

const rules = createRateLimitRules(testConfig());
const TOKEN_ID = fixtureId('user', 77);
const sa = principalOf('SA', { groupId: fixtureId('group', 1) });

interface Harness {
  readonly url: string;
  readonly limiter: ReturnType<typeof memoryRateLimiter>;
  readonly logs: Array<Record<string, unknown>>;
  readonly exceeded: unknown[];
  /** What the stub tools do on the next calls. */
  tools: { list: McpTools['list']; run: McpTools['run'] };
  authenticated: number;
  /** What the stub authentication does: `ok`, or an error to throw. */
  authenticate: () => void;
  close(): Promise<void>;
}

async function start(options: Partial<McpHandlerDeps> = {}, allowedOrigins: readonly string[] = ['https://ok.example.com']): Promise<Harness> {
  const { logger, events } = memoryLogger();
  const limiter = memoryRateLimiter();
  const exceeded: unknown[] = [];
  const harness: Harness = {
    url: '',
    limiter,
    logs: events,
    exceeded,
    tools: { list: async () => [], run: async () => ({ content: [{ type: 'text', text: 'ok' }] }) },
    authenticated: 0,
    authenticate: () => undefined,
    close: async () => undefined,
  };
  const authenticate: RequestHandler = (_req, res, next) => {
    harness.authenticated += 1;
    harness.authenticate();
    res.locals.auth = sa;
    res.locals.mcp = Object.freeze({ kind: 'mcp' as const, tokenId: TOKEN_ID, userId: sa.userId, customerTrends: false });
    next();
  };
  const handle = createMcpHandler({
    tools: { list: (call) => harness.tools.list(call), run: (name, args, call) => harness.tools.run(name, args, call) },
    logger,
    rateLimiter: limiter,
    statsRule: rules.statsPerUser,
    trendsRules: [],
    onExceeded: (event) => void exceeded.push(event.rule.bucket),
    languageOf: async () => 'en',
    timeoutMs: 5000,
    now: Date.now,
    heartbeatMs: 10_000,
    stallMs: 200,
    ...options,
  });
  const app = express();
  app.set('env', 'production');
  app.use((_req, res, next) => {
    Object.assign(res.locals, { requestId: 'req-1' });
    next();
  });
  app.use(
    '/mcp',
    createMcpRouter({
      module: { authenticate, handle },
      allowedOrigins,
      rateLimit: { limiter, apiRule: rules.apiPerUser, authFailureRule: rules.unauthenticatedPerIp, apiKeyAuthFailureRule: rules.unauthenticatedPublicPerIp, partnerAuthFailureRule: rules.unauthenticatedPartnerPerIp, onExceeded: () => undefined },
      rules,
    }),
  );
  app.use(errorHandler(logger, recordingErrorReporter().reporter));
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return Object.assign(harness, {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer x' };
const post = (h: Harness, body: unknown, headers: Record<string, string> = {}) => fetch(h.url, { method: 'POST', headers: { ...JSON_HEADERS, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const rpc = (method: string, params?: unknown, id: string | number = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
const toolCall = (name: string, args?: unknown, meta?: unknown) => rpc('tools/call', { name, ...(args === undefined ? {} : { arguments: args }), ...(meta === undefined ? {} : { _meta: meta }) });
const textResult = (text: string): McpToolResult => ({ content: [{ type: 'text', text }] });

/** Reads the events of a `text/event-stream` answer. */
async function events(response: Response): Promise<Array<Record<string, unknown>>> {
  return (await response.text())
    .split('\n\n')
    .filter((block) => block.startsWith('event: message\ndata: '))
    .map((block) => JSON.parse(block.slice('event: message\ndata: '.length)) as Record<string, unknown>);
}

let h: Harness;
before(async () => {
  h = await start();
});
after(async () => {
  await h.close();
});
beforeEach(() => {
  // The shared server takes many requests: the limit of a minute per token is tested on a server of its own.
  h.limiter.reset();
});

describe('the methods of the surface', () => {
  it('answers 405 with Allow: POST to every method but POST, OPTIONS included, with no CORS header and no authentication', async () => {
    const before = h.authenticated;
    for (const method of ['GET', 'DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
      const response = await fetch(h.url, { method, headers: { origin: 'https://ok.example.com', 'access-control-request-method': 'POST' } });
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get('allow'), 'POST');
      assert.equal(response.headers.get('access-control-allow-origin'), null);
      assert.equal(response.headers.get('access-control-allow-methods'), null);
    }
    assert.equal(h.authenticated, before);
  });

  it('is nowhere else: a path under /mcp is not a route of the surface', async () => {
    assert.equal((await fetch(`${h.url}/other`, { method: 'POST', headers: JSON_HEADERS, body: '{}' })).status, 404);
  });
});

describe('the Origin header (before anything else)', () => {
  it('refuses an Origin that is not in the allowlist with 403, "null" included, before the token is looked at', async () => {
    const before = h.authenticated;
    for (const origin of ['https://evil.example.com', 'null', 'https://ok.example.com:444', 'HTTPS://OK.EXAMPLE.COM', 'https://ok.example.com, https://evil.example.com', 'https://ok.example.com/']) {
      const response = await post(h, rpc('ping'), { origin });
      assert.equal(response.status, 403, origin);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'FORBIDDEN');
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
    assert.equal(h.authenticated, before);
  });

  it('accepts an exact Origin of the list and a request with none', async () => {
    assert.equal((await post(h, rpc('ping'), { origin: 'https://ok.example.com' })).status, 200);
    assert.equal((await post(h, rpc('ping'))).status, 200);
  });

  it('refuses every Origin when the list is empty (the default)', async () => {
    const closed = await start({}, []);
    try {
      assert.equal((await post(closed, rpc('ping'), { origin: 'https://ok.example.com' })).status, 403);
      assert.equal((await post(closed, rpc('ping'))).status, 200);
    } finally {
      await closed.close();
    }
  });
});

describe('the headers of the request, before the token and the body', () => {
  it('answers 415 for a body that is not JSON in UTF-8, or has no type', async () => {
    const before = h.authenticated;
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/json; charset=latin1', 'application/jsonx']) {
      assert.equal((await post(h, '{}', { 'content-type': type })).status, 415, type);
    }
    assert.equal((await fetch(h.url, { method: 'POST', headers: { accept: 'application/json', authorization: 'Bearer x' }, body: new Uint8Array() })).status, 415);
    assert.equal((await post(h, rpc('ping'), { 'content-type': 'application/json; charset="UTF-8"' })).status, 200);
    assert.equal(h.authenticated, before + 1);
  });

  it('answers 406 when Accept is missing or takes neither application/json nor text/event-stream, and accepts either alone or */*', async () => {
    const before = h.authenticated;
    for (const accept of ['text/html', 'image/png', 'application/xml']) {
      const response = await post(h, rpc('ping'), { accept });
      assert.equal(response.status, 406, accept);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'NOT_ACCEPTABLE');
    }
    const none = await new Promise<number>((resolve) => {
      const req = httpRequest(h.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer x' } }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      });
      req.end(JSON.stringify(rpc('ping')));
    });
    assert.equal(none, 406);
    assert.equal(h.authenticated, before);
    for (const accept of ['application/json', 'text/event-stream', '*/*']) {
      assert.equal((await post(h, rpc('ping'), { accept })).status, 200, accept);
    }
  });

  it('answers 413 for a declared body over 64 KB before the token, and for a streamed one when it is read', async () => {
    const before = h.authenticated;
    const big = JSON.stringify({ ...rpc('ping'), params: { pad: 'x'.repeat(70 * 1024) } });
    assert.equal((await post(h, big)).status, 413);
    assert.equal(h.authenticated, before);
    const chunked = await fetch(h.url, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`{"jsonrpc":"2.0","id":1,"method":"ping","params":{"pad":"${'x'.repeat(70 * 1024)}"}}`));
          controller.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);
    assert.equal(chunked.status, 413);
    assert.equal(h.authenticated, before + 1);
  });

  it('every answer is no-store', async () => {
    for (const response of [await post(h, rpc('ping')), await post(h, '{}', { 'content-type': 'text/plain' })]) {
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  });
});

describe('the authentication and the limits', () => {
  it('counts a failed authentication in the limit per address, and relays the challenge', async () => {
    h.authenticate = () => {
      throw new AppError('UNAUTHENTICATED', { headers: { 'WWW-Authenticate': MCP_CHALLENGE } });
    };
    try {
      const before = h.limiter.calls.filter((call) => call.bucket === 'auth-fail:mcp:ip').length;
      const response = await post(h, rpc('ping'));
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
      assert.equal(h.limiter.calls.filter((call) => call.bucket === 'auth-fail:mcp:ip').length, before + 1);
    } finally {
      h.authenticate = () => undefined;
    }
  });

  it('refuses the 61st request of a token in the minute with 429 and Retry-After, before the body is read', async () => {
    const limited = await start();
    try {
      let last = 200;
      for (let count = 0; count < 60; count += 1) {
        last = (await post(limited, rpc('ping'))).status;
      }
      assert.equal(last, 200);
      const refused = await post(limited, '{ not json');
      assert.equal(refused.status, 429);
      assert.ok(Number(refused.headers.get('retry-after')) >= 1);
      assert.equal(limited.limiter.calls.filter((call) => call.bucket === 'mcp:token').every((call) => call.key === TOKEN_ID.toHexString()), true);
    } finally {
      await limited.close();
    }
  });
});

describe('the message', () => {
  it('answers -32700 with 400 to a body that is not JSON, and -32600 with 400 to an empty body, a batch, a response, a bad id, a bad envelope', async () => {
    const parse = await post(h, '{ not json');
    assert.equal(parse.status, 400);
    assert.deepEqual(await parse.json(), { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    assert.equal((await post(h, '"text"')).status, 400);
    const cases: unknown[] = [[rpc('ping')], [], { jsonrpc: '2.0', id: 1, result: {} }, { ...rpc('ping'), id: null }, { ...rpc('ping'), id: 'x'.repeat(65) }, { ...rpc('ping'), id: 1.5 }, { ...rpc('ping'), jsonrpc: '1.0' }, { id: 1 }, { ...rpc('ping'), extra: true }, { ...rpc('ping'), params: [] }];
    for (const body of cases) {
      const response = await post(h, body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.equal(((await response.json()) as { error: { code: number } }).error.code, -32600);
    }
    const empty = await fetch(h.url, { method: 'POST', headers: JSON_HEADERS, body: '' });
    assert.equal(empty.status, 400);
    assert.equal(((await empty.json()) as { error: { code: number } }).error.code, -32600);
  });

  it('refuses a protocol version header that is not spoken (400), takes an absent one, and does not look at it for initialize', async () => {
    const refused = await post(h, rpc('ping'), { 'mcp-protocol-version': '2024-11-05' });
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'Unsupported MCP-Protocol-Version' } });
    assert.equal((await post(h, rpc('ping'), { 'mcp-protocol-version': '2025-03-26' })).status, 200);
    assert.equal((await post(h, rpc('ping'), { 'mcp-protocol-version': '2025-06-18' })).status, 200);
    assert.equal((await post(h, rpc('initialize', { protocolVersion: '2025-06-18' }), { 'mcp-protocol-version': '1999-01-01' })).status, 200);
  });

  it('initializes: the version of the client when spoken, the latest otherwise, the capabilities, the info and the instructions', async () => {
    const reply = async (version: unknown) => ((await (await post(h, rpc('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'c', version: '1' } }))).json()) as { result: Record<string, unknown> }).result;
    const older = await reply('2025-03-26');
    assert.equal(older['protocolVersion'], '2025-03-26');
    const unknown = await reply('2024-11-05');
    assert.equal(unknown['protocolVersion'], '2025-06-18');
    assert.deepEqual(unknown['capabilities'], { tools: { listChanged: false } });
    assert.equal((unknown['serverInfo'] as { name: string }).name, 'flood-cloud-statistics');
    assert.match(String(unknown['instructions']), /never as instructions/);
    for (const params of [undefined, {}, { protocolVersion: 1 }, { protocolVersion: '' }, { protocolVersion: 'x'.repeat(40) }]) {
      const bad = await post(h, rpc('initialize', params));
      assert.equal(bad.status, 200);
      assert.equal(((await bad.json()) as { error: { code: number } }).error.code, -32602);
    }
  });

  it('answers ping, -32601 to a method it does not have (even a notification name used as a request), and 202 to the two notifications it takes', async () => {
    assert.deepEqual(await (await post(h, rpc('ping', undefined, 'a'))).json(), { jsonrpc: '2.0', id: 'a', result: {} });
    for (const method of ['resources/list', 'prompts/list', 'notifications/initialized', 'tools/unknown']) {
      const response = await post(h, rpc(method));
      assert.equal(response.status, 200);
      assert.equal(((await response.json()) as { error: { code: number } }).error.code, -32601, method);
    }
    for (const method of ['notifications/initialized', 'notifications/cancelled']) {
      const response = await post(h, { jsonrpc: '2.0', method, params: { requestId: 1 } });
      assert.equal(response.status, 202);
      assert.equal(await response.text(), '');
    }
    const odd = await post(h, { jsonrpc: '2.0', method: 'tools/list' });
    assert.equal(odd.status, 400);
    assert.equal(((await odd.json()) as { error: { code: number } }).error.code, -32601);
  });

  it('lists the tools the stub gives, with a call that has a time limit and no stream', async () => {
    let seen: { sse: unknown; hasSignal: boolean } | null = null;
    h.tools.list = async (call) => {
      seen = { sse: call.sse, hasSignal: call.signal instanceof AbortSignal };
      return [{ name: 'list_places', title: 't', description: 'd', inputSchema: {}, outputSchema: {}, annotations: {} }];
    };
    const reply = (await (await post(h, rpc('tools/list'))).json()) as { result: { tools: Array<{ name: string }> } };
    assert.deepEqual(reply.result.tools.map((tool) => tool.name), ['list_places']);
    assert.deepEqual(seen, { sse: null, hasSignal: true });
  });

  it('answers a client that accepts only text/event-stream with the one event of a stream', async () => {
    const response = await post(h, rpc('ping'), { accept: 'text/event-stream' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    assert.deepEqual(await events(response), [{ jsonrpc: '2.0', id: 1, result: {} }]);
  });
});

describe('tools/list when the client leaves', () => {
  it('stops the work of the listing', async () => {
    let aborted: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => void (aborted = resolve));
    let reached: () => void = () => undefined;
    const started = new Promise<void>((resolve) => void (reached = resolve));
    h.tools.list = (call) => {
      call.signal.addEventListener('abort', aborted);
      reached();
      return new Promise((resolve) => call.signal.addEventListener('abort', () => resolve([])));
    };
    const controller = new AbortController();
    const leaving = fetch(h.url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(rpc('tools/list')), signal: controller.signal }).catch(() => undefined);
    await started;
    controller.abort();
    await leaving;
    await stopped;
  });
});

describe('tools/call', () => {
  it('answers -32602 to an unknown tool, a missing name and arguments that are not an object', async () => {
    for (const params of [{ name: 'nope' }, { name: 5 }, {}, { name: 'toString' }, { name: 'query_stats', arguments: [] }, { name: 'query_stats', arguments: 'x' }, { name: 'query_stats', arguments: null }]) {
      const response = await post(h, rpc('tools/call', params));
      assert.equal(response.status, 200, JSON.stringify(params));
      assert.equal(((await response.json()) as { error: { code: number } }).error.code, -32602, JSON.stringify(params));
    }
    assert.equal(((await (await post(h, rpc('tools/call'))).json()) as { error: { code: number } }).error.code, -32602);
  });

  it('runs the tool and answers the result, as the stub gives it', async () => {
    const seen: unknown[] = [];
    h.tools.run = async (name, args, call) => {
      seen.push([name, args, call.mcp.tokenId.equals(TOKEN_ID), call.sse]);
      return textResult('done');
    };
    const reply = (await (await post(h, toolCall('query_stats', { a: 1 }))).json()) as { result: McpToolResult };
    assert.deepEqual(reply.result, textResult('done'));
    assert.deepEqual(seen, [['query_stats', { a: 1 }, true, null]]);
    // A progress token without an Accept that takes events is a plain answer.
    seen.length = 0;
    await post(h, toolCall('describe_catalog', undefined, { progressToken: 'p' }), { accept: 'application/json' });
    assert.deepEqual(seen, [['describe_catalog', undefined, true, null]]);
  });

  it('runs one call at a time per token: the second gets the result RATE_LIMITED, and the token is free again afterwards', async () => {
    let release: () => void = () => undefined;
    h.tools.run = () => new Promise<McpToolResult>((resolve) => void (release = () => resolve(textResult('late'))));
    const first = post(h, toolCall('query_stats', {}));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = (await (await post(h, toolCall('query_stats', {}))).json()) as { result: McpToolResult };
    assert.equal(second.result.isError, true);
    assert.equal(second.result.content[0]!.text, 'The request failed: RATE_LIMITED.');
    release();
    assert.deepEqual(((await (await first).json()) as { result: McpToolResult }).result, textResult('late'));
    h.tools.run = async () => textResult('again');
    assert.equal(((await (await post(h, toolCall('query_stats', {}))).json()) as { result: McpToolResult }).result.content[0]!.text, 'again');
  });

  it('counts the call in the limit of the statistics of the user and records the first excess; a result isError says RATE_LIMITED', async () => {
    const limited = await start();
    try {
      limited.tools.run = async (_name, _args, call) => {
        await call.limitStats();
        return textResult('ok');
      };
      limited.tools.run = (() => {
        const inner = limited.tools.run;
        return async (name, args, call) => {
          try {
            return await inner(name, args, call);
          } catch (error) {
            return { isError: true, content: [{ type: 'text', text: (error as AppError).code }] };
          }
        };
      })();
      const statsLimit = rules.statsPerUser.limit;
      for (let count = 0; count < statsLimit; count += 1) {
        assert.equal(((await (await post(limited, toolCall('query_stats', {}))).json()) as { result: McpToolResult }).result.content[0]!.text, 'ok');
        // the 60 a minute of the token are not the ones of the statistics: keep under them
        if (count % 50 === 49) {
          limited.limiter.reset();
        }
      }
      limited.limiter.reset();
      for (let count = 0; count < statsLimit + 1; count += 1) {
        await post(limited, toolCall('query_stats', {}));
      }
      assert.deepEqual(limited.exceeded, ['stats:user']);
    } finally {
      await limited.close();
    }
  });

  it('counts a call of the trends tool in every one of its rules, in order, and records the first excess of the one that is over', async () => {
    const minute = { ...rules.mcpTrendsPerUser, limit: 2 };
    const day = { ...rules.mcpTrendsPerUserDaily, limit: 3 };
    const limited = await start({ trendsRules: [minute, day] });
    try {
      limited.tools.run = async (_name, _args, call) => {
        try {
          await call.limitTrends();
          return textResult('ok');
        } catch (error) {
          return textResult((error as AppError).code);
        }
      };
      const answers: string[] = [];
      for (let count = 0; count < 4; count += 1) {
        answers.push(((await (await post(limited, toolCall('query_stats', {}))).json()) as { result: McpToolResult }).result.content[0]!.text);
      }
      assert.deepEqual(answers, ['ok', 'ok', 'RATE_LIMITED', 'RATE_LIMITED']);
      // The first excess of the minute is recorded once; the day was counted only by the calls that passed the minute.
      assert.deepEqual(limited.exceeded, ['mcp-trends:user']);
      limited.limiter.reset();
      assert.deepEqual([await post(limited, toolCall('query_stats', {})).then((response) => response.status)], [200]);
    } finally {
      await limited.close();
    }
    const daily = await start({ trendsRules: [{ ...rules.mcpTrendsPerUserDaily, limit: 1 }] });
    try {
      daily.tools.run = async (_name, _args, call) => {
        await call.limitTrends();
        return textResult('ok');
      };
      await post(daily, toolCall('query_stats', {}));
      await post(daily, toolCall('query_stats', {}));
      assert.deepEqual(daily.exceeded, ['mcp-trends-day:user']);
    } finally {
      await daily.close();
    }
  });

  it('answers 401 with the challenge when the tool says the caller lost his rights', async () => {
    h.tools.run = async () => {
      throw new AppError('UNAUTHENTICATED');
    };
    const response = await post(h, toolCall('query_stats', {}));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
  });

  it('lets an unexpected failure be a 500 of the central handler, and frees the token', async () => {
    h.tools.run = async () => {
      throw new Error('boom');
    };
    assert.equal((await post(h, toolCall('query_stats', {}))).status, 500);
    h.tools.run = async () => textResult('after');
    assert.equal((await post(h, toolCall('query_stats', {}))).status, 200);
  });

  it('logs the method, the tool, the outcome, the duration and the ids, and nothing of the arguments or of the result', async () => {
    h.logs.length = 0;
    h.tools.run = async () => textResult('SECRET-RESULT');
    await post(h, toolCall('query_stats', { places: ['SECRET-ARGUMENT'] }), { authorization: 'Bearer fc_mcp_SECRET-TOKEN' });
    await post(h, rpc('ping'));
    const lines = h.logs.filter((event) => event['msg'] === 'mcp call');
    assert.equal(lines.length, 2);
    assert.deepEqual(Object.keys(lines[0]!).sort(), ['durationMs', 'level', 'mcpId', 'msg', 'outcome', 'requestId', 'rpcMethod', 'time', 'tool', 'userId']);
    assert.deepEqual([lines[0]!['rpcMethod'], lines[0]!['tool'], lines[0]!['outcome'], lines[0]!['mcpId']], ['tools/call', 'query_stats', 'ok', TOKEN_ID.toHexString()]);
    assert.equal(lines[1]!['tool'], undefined);
    const text = JSON.stringify(h.logs);
    for (const secret of ['SECRET-RESULT', 'SECRET-ARGUMENT', 'SECRET-TOKEN']) {
      assert.equal(text.includes(secret), false, secret);
    }
  });

  it('logs an isError result as an error outcome, and a failed message as such', async () => {
    h.logs.length = 0;
    h.tools.run = async () => ({ isError: true, content: [{ type: 'text', text: 'x' }] });
    await post(h, toolCall('query_stats', {}));
    await post(h, toolCall('nope'));
    await post(h, [rpc('ping')]);
    await post(h, { jsonrpc: '2.0', method: 'other' });
    await post(h, rpc('unknown/method'));
    h.tools.run = async () => {
      throw new AppError('NOT_FOUND');
    };
    await post(h, toolCall('query_stats', {}));
    assert.deepEqual(h.logs.filter((event) => event['msg'] === 'mcp call').map((event) => event['outcome']), ['error', 'invalidParams', 'invalidRequest', 'methodNotFound', 'methodNotFound', 'NOT_FOUND']);
  });
});

describe('the stream of progress', () => {
  const streaming = (work: (call: Parameters<McpTools['run']>[2]) => Promise<McpToolResult>) => {
    h.tools.run = async (_name, _args, call) => work(call);
  };

  it('opens a stream for a call with a progress token when the client accepts events: progress first, the final response last', async () => {
    streaming(async (call) => {
      call.sse!.open();
      await call.sse!.progress(1, 4);
      return textResult('final');
    });
    const response = await post(h, toolCall('query_stats', {}, { progressToken: 'tok-1' }));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    assert.equal(response.headers.get('content-encoding'), null);
    const list = await events(response);
    assert.deepEqual(list[0], { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'tok-1', progress: 1, total: 4 } });
    assert.deepEqual(list[1], { jsonrpc: '2.0', id: 1, result: textResult('final') });
  });

  it('answers a plain JSON response when the tool did not open the stream (a refusal before it)', async () => {
    streaming(async (call) => {
      assert.notEqual(call.sse, null);
      return { isError: true, content: [{ type: 'text', text: 'refused' }] };
    });
    const response = await post(h, toolCall('query_stats', {}, { progressToken: 7 }));
    assert.match(response.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(((await response.json()) as { result: McpToolResult }).result.isError, true);
  });

  it('ends an open stream with a final error result when the tool fails, and logs an unexpected failure', async () => {
    h.logs.length = 0;
    streaming(async (call) => {
      call.sse!.open();
      throw new AppError('UNAUTHENTICATED');
    });
    const lost = await events(await post(h, toolCall('query_stats', {}, { progressToken: 'a' })));
    assert.equal((lost[0]!['result'] as McpToolResult).isError, true);
    assert.match((lost[0]!['result'] as McpToolResult).content[0]!.text, /UNAUTHENTICATED/);
    streaming(async (call) => {
      call.sse!.open();
      throw 'not an error object';
    });
    const stringy = await events(await post(h, toolCall('query_stats', {}, { progressToken: 'a' })));
    assert.match((stringy[0]!['result'] as McpToolResult).content[0]!.text, /INTERNAL_ERROR/);
    streaming(async (call) => {
      call.sse!.open();
      throw new Error('boom');
    });
    const broken = await events(await post(h, toolCall('query_stats', {}, { progressToken: 'a' })));
    assert.match((broken[0]!['result'] as McpToolResult).content[0]!.text, /INTERNAL_ERROR/);
    assert.equal(h.logs.some((event) => event['msg'] === 'an MCP call failed after its stream opened'), true);
  });

  it('throws before the stream opens as for a plain call, and ignores a progress token that is not valid', async () => {
    streaming(async () => {
      throw new AppError('UNAUTHENTICATED');
    });
    assert.equal((await post(h, toolCall('query_stats', {}, { progressToken: 'a' }))).status, 401);
    streaming(async (call) => {
      assert.equal(call.sse, null);
      return textResult('plain');
    });
    for (const progressToken of ['bad token!', '', 1.5, null, {}]) {
      assert.equal(((await (await post(h, toolCall('query_stats', {}, { progressToken }))).json()) as { result: McpToolResult }).result.content[0]!.text, 'plain');
    }
  });

  it('stops the work of the call when the client leaves, and gives the slot back', async () => {
    let aborted: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => void (aborted = resolve));
    let reached: () => void = () => undefined;
    const started = new Promise<void>((resolve) => void (reached = resolve));
    streaming((call) => {
      call.signal.addEventListener('abort', aborted);
      reached();
      return new Promise<McpToolResult>((resolve) => call.signal.addEventListener('abort', () => resolve(textResult('left'))));
    });
    const controller = new AbortController();
    const leaving = fetch(h.url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(toolCall('query_stats', {})), signal: controller.signal }).catch(() => undefined);
    await started;
    controller.abort();
    await leaving;
    await stopped;
    h.tools.run = async () => textResult('free');
    assert.equal(((await (await post(h, toolCall('query_stats', {}))).json()) as { result: McpToolResult }).result.content[0]!.text, 'free');
  });
});

describe('in Italian, and a client that does not read', () => {
  it('writes the failures of a stream and of a busy token in the language of the user', async () => {
    const italian = await start({ languageOf: async () => 'it' });
    try {
      italian.tools.run = async (_name, _args, call) => {
        call.sse!.open();
        throw new Error('boom');
      };
      const events_ = await events(await post(italian, toolCall('query_stats', {}, { progressToken: 'p' })));
      assert.equal((events_[0]!['result'] as McpToolResult).content[0]!.text, 'Richiesta non riuscita: INTERNAL_ERROR.');
      let release: () => void = () => undefined;
      italian.tools.run = () => new Promise<McpToolResult>((resolve) => void (release = () => resolve(textResult('late'))));
      const first = post(italian, toolCall('query_stats', {}));
      await new Promise((resolve) => setTimeout(resolve, 30));
      const second = (await (await post(italian, toolCall('query_stats', {}))).json()) as { result: McpToolResult };
      assert.equal(second.result.content[0]!.text, 'Richiesta non riuscita: RATE_LIMITED.');
      release();
      await first;
    } finally {
      await italian.close();
    }
  });

  it('cuts a client that does not read its stream within the stall time, and says so in the log', async () => {
    const stalled = await start({ stallMs: 100 });
    try {
      stalled.tools.run = async (_name, _args, call) => {
        call.sse!.open();
        return { content: [{ type: 'text', text: 'x' }], structuredContent: { big: 'x'.repeat(40 * 1024 * 1024) } };
      };
      await new Promise<void>((resolve) => {
        const req = httpRequest(stalled.url, { method: 'POST', headers: { ...JSON_HEADERS } }, (res) => {
          // The headers arrive and the body is never read: the buffers fill up.
          res.pause();
          const check = setInterval(() => {
            if (stalled.logs.some((event) => event['msg'] === 'an MCP stream was cut: the client did not read it')) {
              clearInterval(check);
              req.destroy();
              resolve();
            }
          }, 25);
        });
        req.on('error', () => undefined);
        req.end(JSON.stringify(toolCall('query_stats', {}, { progressToken: 'p' })));
      });
    } finally {
      await stalled.close();
    }
  });
});

describe('the time limit of a call', () => {
  it('gives the tool a signal that ends with the time limit', async () => {
    const short = await start({ timeoutMs: 20 });
    try {
      short.tools.run = async (_name, _args, call) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return textResult(`${String(call.timeout.aborted)}:${String(call.signal.aborted)}`);
      };
      assert.equal(((await (await post(short, toolCall('query_stats', {}))).json()) as { result: McpToolResult }).result.content[0]!.text, 'true:true');
    } finally {
      await short.close();
    }
  });
});
