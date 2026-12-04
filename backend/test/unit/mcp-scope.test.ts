import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MCP_SCOPES, hasCustomerTrends, parseScope, scopeOf } from '../../src/modules/mcp-oauth/oauth.constants.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { testConfig } from '../helpers/app.ts';

describe('the scopes of the MCP credentials', () => {
  it('knows the two scopes and writes them in a fixed order', () => {
    assert.deepEqual([...MCP_SCOPES], ['mcp:stats', 'mcp:customer-trends']);
    assert.equal(scopeOf(false), 'mcp:stats');
    assert.equal(scopeOf(true), 'mcp:stats mcp:customer-trends');
  });

  it('reads only the two allowed combinations, in any order, and nothing else', () => {
    assert.equal(parseScope('mcp:stats'), 'mcp:stats');
    assert.equal(parseScope('mcp:customer-trends mcp:stats'), 'mcp:stats mcp:customer-trends');
    for (const bad of ['', ' ', 'mcp:customer-trends', 'mcp:stats mcp:stats', 'mcp:stats admin', 'admin', 'MCP:STATS']) {
      assert.equal(parseScope(bad), null, bad);
    }
  });

  it('has the customer trends only when the stored scope says so, and a credential without a scope does not', () => {
    assert.equal(hasCustomerTrends('mcp:stats mcp:customer-trends'), true);
    for (const value of ['mcp:stats', 'mcp:customer-trends', 'admin', '', null, undefined]) {
      assert.equal(hasCustomerTrends(value), false, String(value));
    }
  });

  it('limits the trends of a user to ten a minute in a bucket of their own (never the one of the CRM pages) and to two hundred a day', () => {
    const rules = createRateLimitRules(testConfig());
    assert.deepEqual([rules.mcpTrendsPerUser.bucket, rules.mcpTrendsPerUser.limit, rules.mcpTrendsPerUser.windowSeconds], ['mcp-trends:user', 10, undefined]);
    assert.notEqual(rules.mcpTrendsPerUser.bucket, rules.crmPerUser.bucket);
    assert.deepEqual([createRateLimitRules(testConfig()).mcpTrendsPerUserDaily.bucket, createRateLimitRules(testConfig()).mcpTrendsPerUserDaily.limit, createRateLimitRules(testConfig()).mcpTrendsPerUserDaily.windowSeconds], ['mcp-trends-day:user', 200, 86_400]);
  });
});
