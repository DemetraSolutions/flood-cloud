import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MCP_LATEST_PROTOCOL_VERSION, classifyMessage, isRpcId, isSupportedVersionHeader, negotiatedVersion, progressTokenOf, rpcError, rpcResult } from '../../src/modules/mcp/mcp.protocol.ts';

const request = { jsonrpc: '2.0', id: 1, method: 'ping' };

describe('classifyMessage', () => {
  it('reads a request, with and without params, and a notification', () => {
    assert.deepEqual(classifyMessage(request), { kind: 'request', id: 1, method: 'ping', params: undefined });
    assert.deepEqual(classifyMessage({ ...request, id: 'a-1', params: { x: 1 } }), { kind: 'request', id: 'a-1', method: 'ping', params: { x: 1 } });
    assert.deepEqual(classifyMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), { kind: 'notification', method: 'notifications/initialized' });
  });

  it('refuses a batch, a body that is not an object and an empty body (-32600 material)', () => {
    for (const body of [[request], [], 'x', 1, null, undefined]) {
      const message = classifyMessage(body);
      assert.equal(message.kind, 'invalid');
      assert.equal((message as { id: unknown }).id, null);
    }
    assert.match((classifyMessage([request]) as { reason: string }).reason, /Batching/);
  });

  it('refuses an id that is not a string of 1 to 64 characters or a safe integer, null included', () => {
    for (const id of [null, '', 'x'.repeat(65), 1.5, Number.MAX_SAFE_INTEGER + 1, true, {}, []]) {
      assert.equal(classifyMessage({ ...request, id }).kind, 'invalid', String(id));
    }
    assert.equal(classifyMessage({ ...request, id: 'x'.repeat(64) }).kind, 'request');
    assert.equal(classifyMessage({ ...request, id: 0 }).kind, 'request');
    assert.equal(isRpcId(-5), true);
  });

  it('refuses what is not JSON-RPC 2.0, a response of the client, a missing method and members the protocol does not define', () => {
    assert.match((classifyMessage({ ...request, jsonrpc: '1.0' }) as { reason: string }).reason, /JSON-RPC 2.0/);
    assert.equal((classifyMessage({ ...request, jsonrpc: '1.0' }) as { id: unknown }).id, 1);
    assert.match((classifyMessage({ jsonrpc: '2.0', id: 1, result: {} }) as { reason: string }).reason, /responses/);
    assert.match((classifyMessage({ jsonrpc: '2.0', id: 1, error: {} }) as { reason: string }).reason, /responses/);
    assert.match((classifyMessage({ jsonrpc: '2.0', id: 1 }) as { reason: string }).reason, /method is missing/);
    assert.match((classifyMessage({ jsonrpc: '2.0', id: 1, method: '' }) as { reason: string }).reason, /method is missing/);
    assert.match((classifyMessage({ jsonrpc: '2.0', id: 1, method: 7 }) as { reason: string }).reason, /method is missing/);
    assert.match((classifyMessage({ ...request, extra: 1 }) as { reason: string }).reason, /members/);
  });

  it('refuses params that are not an object', () => {
    for (const params of [[], 'x', 1, null]) {
      assert.match((classifyMessage({ ...request, params }) as { reason: string }).reason, /params/, JSON.stringify(params));
    }
  });
});

describe('progressTokenOf', () => {
  it('takes a string of 1 to 64 safe characters or a safe integer, nothing else', () => {
    assert.equal(progressTokenOf({ _meta: { progressToken: 'abc-1.2_3' } }), 'abc-1.2_3');
    assert.equal(progressTokenOf({ _meta: { progressToken: 7 } }), 7);
    for (const token of ['', 'x'.repeat(65), 'has space', 'a/b', 1.5, Number.MAX_SAFE_INTEGER + 1, null, {}, true]) {
      assert.equal(progressTokenOf({ _meta: { progressToken: token } }), undefined, String(token));
    }
    assert.equal(progressTokenOf({ _meta: 'x' }), undefined);
    assert.equal(progressTokenOf({}), undefined);
    assert.equal(progressTokenOf(undefined), undefined);
  });
});

describe('versions', () => {
  it('answers the version of the client when it is spoken and the latest otherwise', () => {
    assert.equal(negotiatedVersion('2025-03-26'), '2025-03-26');
    assert.equal(negotiatedVersion('2025-06-18'), '2025-06-18');
    assert.equal(negotiatedVersion('2024-11-05'), MCP_LATEST_PROTOCOL_VERSION);
    assert.equal(negotiatedVersion(undefined), MCP_LATEST_PROTOCOL_VERSION);
  });

  it('accepts a header that is absent or spoken', () => {
    assert.equal(isSupportedVersionHeader(undefined), true);
    assert.equal(isSupportedVersionHeader('2025-06-18'), true);
    assert.equal(isSupportedVersionHeader('2025-03-26'), true);
    assert.equal(isSupportedVersionHeader('2024-11-05'), false);
    assert.equal(isSupportedVersionHeader(''), false);
  });
});

describe('responses', () => {
  it('builds a result and an error', () => {
    assert.deepEqual(rpcResult(3, { a: 1 }), { jsonrpc: '2.0', id: 3, result: { a: 1 } });
    assert.deepEqual(rpcError(null, -32700, 'Parse error'), { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  });
});
