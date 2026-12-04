import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld } from '../helpers/mcp-oauth.ts';

const BOTH = 'mcp:stats mcp:customer-trends';
const permissionsOf = (crm: boolean) =>
  legacyPermissions({ status: true, modules: { stats: { r: true, w: false }, contacts: { r: true, w: false }, ...(crm ? { crm: { r: true, w: false } } : {}) }, sub: { discounts: true }, options: { receipts: false } });

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld();
});
after(async () => {
  await w.close();
});

const common = () => w.ctx.databases.common();

describe('the scope of the customer trends on the OAuth flow', () => {
  it('is asked with the authorization, kept on the request, offered at the consent, and chosen by the user', async () => {
    const user = await w.newUser({ permissions: permissionsOf(true) });
    const flow = await w.start({ scope: BOTH });
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['scope'], BOTH);
    const view = await w.as(user.id, 'GET', `/oauth/consent/${flow.id}`);
    assert.deepEqual([view.body.data.scope, view.body.data.customerTrendsRequested, view.body.data.customerTrendsAvailable], [BOTH, true, true]);
    const plain = await w.start();
    const plainView = await w.as(user.id, 'GET', `/oauth/consent/${plain.id}`);
    assert.deepEqual([plainView.body.data.customerTrendsRequested, plainView.body.data.customerTrendsAvailable], [false, true]);
  });

  it('gives the grant the scope only when the user chooses it, whatever the client asked', async () => {
    const user = await w.newUser({ permissions: permissionsOf(true) });
    const chosen = await w.connect(user.id, { scope: BOTH, customerTrends: true });
    assert.equal(chosen.response.json.scope, BOTH);
    assert.equal((await w.grants({ clientId: chosen.clientId }))[0]!['scope'], BOTH);
    const declined = await w.connect(user.id, { scope: BOTH, customerTrends: false });
    assert.equal(declined.response.json.scope, 'mcp:stats');
    const silent = await w.connect(user.id, { scope: BOTH });
    assert.equal((await w.grants({ clientId: silent.clientId }))[0]!['scope'], 'mcp:stats');
  });

  it('never gives a scope the client did not ask for: choosing the trends of a client that asked for the statistics only is a 422, the request stays pending and a new decision without the choice is accepted', async () => {
    const user = await w.newUser({ permissions: permissionsOf(true) });
    const flow = await w.start();
    const refused = await w.decide(user.id, flow.id, { decision: 'approve', password: TEST_PASSWORD, customerTrends: true });
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.error.details, [{ field: 'customerTrends', issue: 'notRequested' }]);
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
    assert.equal((await w.grants({ clientId: flow.clientId })).length, 0);
    // a denial and an explicit `false` are not a choice
    assert.equal((await w.decide(user.id, flow.id, { decision: 'approve', password: TEST_PASSWORD, customerTrends: false })).status, 200);
    assert.equal((await w.grants({ clientId: flow.clientId }))[0]!['scope'], 'mcp:stats');
  });

  it('is refused to a user without the permission, who can still connect without it', async () => {
    const user = await w.newUser({ permissions: permissionsOf(false) });
    const flow = await w.start({ scope: BOTH });
    const view = await w.as(user.id, 'GET', `/oauth/consent/${flow.id}`);
    assert.deepEqual([view.body.data.customerTrendsRequested, view.body.data.customerTrendsAvailable], [true, false]);
    const refused = await w.decide(user.id, flow.id, { decision: 'approve', password: TEST_PASSWORD, customerTrends: true });
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.error.details, [{ field: 'customerTrends', issue: 'notAllowed' }]);
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
    assert.equal((await w.decide(user.id, flow.id, { decision: 'approve', password: TEST_PASSWORD })).status, 200);
  });

  it('accepts only the two known scopes, in any registration, authorization and token request', async () => {
    const client = await w.newClient({ scope: BOTH });
    assert.ok(client.clientId);
    for (const scope of ['mcp:customer-trends', 'mcp:stats mcp:stats', 'mcp:customer-trends admin']) {
      assert.equal((await w.register({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], client_name: 'Claude', scope })).json.error, 'invalid_client_metadata', scope);
      const reply = await w.authorize({ response_type: 'code', client_id: client.clientId, redirect_uri: client.redirectUri, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', scope });
      assert.equal(new URL(reply.headers.get('location') ?? 'http://x').searchParams.get('error') ?? reply.json?.error, 'invalid_scope', scope);
    }
  });

  it('lets the tool show up in tools/list with the access token of a grant that has the scope, and only then', async () => {
    const user = await w.newUser({ permissions: permissionsOf(true) });
    const names = async (token: string): Promise<string[]> => {
      const reply = await w.raw('POST', '/mcp', { headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
      return (reply.json.result.tools as { name: string }[]).map((tool) => tool.name);
    };
    const without = await w.connect(user.id, { customerTrends: false });
    const withScope = await w.connect(user.id, { scope: BOTH, customerTrends: true });
    assert.equal((await names(without.accessToken)).includes('customer_trends'), false);
    assert.equal((await names(withScope.accessToken)).includes('customer_trends'), true);
  });
});
