import { mcpTokenState, McpToken } from './mcp-tokens.types';

const NOW = new Date('2026-12-01T10:00:00.000Z');
const BASE: McpToken = {
  id: 't',
  name: 'n',
  prefix: 'fc_mcp_AbCd',
  createdAt: '2026-11-01T10:00:00.000Z',
  expiresAt: '2026-12-31T10:00:00.000Z',
  lastUsedAt: null,
  customerTrends: false,
};

describe('mcpTokenState', () => {
  it('is active before expiry and without revocation', () => {
    expect(mcpTokenState(BASE, NOW)).toBe('active');
    expect(mcpTokenState({ ...BASE, revokedAt: null }, NOW)).toBe('active');
  });

  it('is expired at or after the expiry', () => {
    expect(mcpTokenState({ ...BASE, expiresAt: NOW.toISOString() }, NOW)).toBe('expired');
  });

  it('is revoked whenever revokedAt is set, even if also expired', () => {
    const revoked = { ...BASE, revokedAt: '2026-11-15T10:00:00.000Z' };
    expect(mcpTokenState(revoked, NOW)).toBe('revoked');
    expect(mcpTokenState({ ...revoked, expiresAt: '2026-11-20T10:00:00.000Z' }, NOW)).toBe(
      'revoked',
    );
  });
});
