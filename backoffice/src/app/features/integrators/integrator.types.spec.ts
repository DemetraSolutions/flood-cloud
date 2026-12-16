import { fakeKey } from '../../../testing/integrators';
import {
  addressesText,
  earliestKeyDay,
  integratorPermissionKey,
  isIntegratorSort,
  isIntegratorStatus,
  isKeyActive,
  keyDayIssue,
  keyExpiry,
  keyState,
  latestKeyDay,
  parseAddresses,
  parsePublicJwk,
} from './integrator.types';

const NOW = new Date('2026-12-16T10:00:00.000Z');
const X = 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU';
const Y = 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0';
const PUBLIC = { kty: 'EC', crv: 'P-256', x: X, y: Y };

describe('integratorPermissionKey', () => {
  it('builds the dictionary key of a permission', () => {
    expect(integratorPermissionKey('tablePayments:write', 'LABEL')).toBe(
      'INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.LABEL',
    );
    expect(integratorPermissionKey('tableBills:read', 'HINT')).toBe(
      'INTEGRATORS.PERMISSION.TABLEBILLS_READ.HINT',
    );
  });
});

describe('type guards', () => {
  it('recognises statuses', () => {
    expect(isIntegratorStatus('active')).toBe(true);
    expect(isIntegratorStatus('revoked')).toBe(true);
    expect(isIntegratorStatus('x')).toBe(false);
    expect(isIntegratorStatus(undefined)).toBe(false);
  });

  it('recognises sorts', () => {
    expect(isIntegratorSort('-name')).toBe(true);
    expect(isIntegratorSort('createdAt')).toBe(true);
    expect(isIntegratorSort('status')).toBe(false);
    expect(isIntegratorSort(null)).toBe(false);
  });
});

describe('key states', () => {
  it('counts as active a key that is neither revoked nor expired', () => {
    expect(isKeyActive(fakeKey(), NOW)).toBe(true);
    expect(isKeyActive(fakeKey({ expiresAt: '2026-12-16T09:59:59.000Z' }), NOW)).toBe(false);
    expect(isKeyActive(fakeKey({ revokedAt: '2026-12-01T00:00:00.000Z' }), NOW)).toBe(false);
  });

  it('gives the state, revoked winning over expired', () => {
    expect(keyState(fakeKey(), NOW)).toBe('active');
    expect(keyState(fakeKey({ expiresAt: '2020-01-01T00:00:00.000Z' }), NOW)).toBe('expired');
    expect(
      keyState(
        fakeKey({ expiresAt: '2020-01-01T00:00:00.000Z', revokedAt: '2019-01-01T00:00:00.000Z' }),
        NOW,
      ),
    ).toBe('revoked');
    expect(keyState(fakeKey({ revokedAt: '2026-12-01T00:00:00.000Z' }), NOW)).toBe('revoked');
  });
});

describe('parsePublicJwk', () => {
  it('refuses an empty paste', () => {
    expect(parsePublicJwk('')).toEqual({ problem: 'empty' });
    expect(parsePublicJwk('  \n ')).toEqual({ problem: 'empty' });
  });

  it.each(['{nope', '[]', 'null', '42', '"text"', 'true'])('refuses %s as not JSON', (text) => {
    expect(parsePublicJwk(text)).toEqual({ problem: 'notJson' });
  });

  it.each(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'])(
    'refuses a key with the private member %s',
    (member) => {
      expect(parsePublicJwk(JSON.stringify({ ...PUBLIC, [member]: 'secret' }))).toEqual({
        problem: 'private',
      });
    },
  );

  it('looks for private members before anything else', () => {
    expect(parsePublicJwk(JSON.stringify({ kty: 'RSA', d: 'x' }))).toEqual({ problem: 'private' });
  });

  it.each([
    { ...PUBLIC, kty: 'RSA' },
    { ...PUBLIC, crv: 'P-384' },
    { x: X, y: Y },
  ])('refuses a key that is not EC P-256', (jwk) => {
    expect(parsePublicJwk(JSON.stringify(jwk))).toEqual({ problem: 'notEc' });
  });

  it.each([
    { kty: 'EC', crv: 'P-256', y: Y },
    { kty: 'EC', crv: 'P-256', x: X },
    { ...PUBLIC, x: 12 },
    { ...PUBLIC, y: 12 },
    { ...PUBLIC, x: 'not base64url!' },
    { ...PUBLIC, y: '' },
  ])('refuses an incomplete key', (jwk) => {
    expect(parsePublicJwk(JSON.stringify(jwk))).toEqual({ problem: 'incomplete' });
  });

  it('keeps only the four public members', () => {
    const result = parsePublicJwk(
      JSON.stringify({ ...PUBLIC, kid: 'mine', use: 'sig', alg: 'ES256', extra: 1 }),
    );
    expect(result).toEqual({ jwk: PUBLIC });
    expect(Object.keys((result as { jwk: object }).jwk)).toEqual(['kty', 'crv', 'x', 'y']);
  });
});

describe('days of expiry', () => {
  it('the earliest is tomorrow and the latest is 729 days ahead, in UTC', () => {
    expect(earliestKeyDay(NOW)).toBe('2026-12-17');
    expect(latestKeyDay(NOW)).toBe('2028-12-14');
  });

  it('turns a day into the last second of it', () => {
    expect(keyExpiry('2027-01-31')).toBe('2027-01-31T23:59:59.000Z');
  });

  it('judges a day', () => {
    expect(keyDayIssue('', NOW)).toBe('required');
    expect(keyDayIssue('2026-12-16', NOW)).toBe('minimum');
    expect(keyDayIssue('2026-12-17', NOW)).toBeUndefined();
    expect(keyDayIssue('2028-12-14', NOW)).toBeUndefined();
    expect(keyDayIssue('2028-12-15', NOW)).toBe('maximum');
  });
});

describe('allowlist text', () => {
  it('writes one address per line', () => {
    expect(addressesText(null)).toBe('');
    expect(addressesText([])).toBe('');
    expect(addressesText(['1.2.3.4', '10.0.0.0/8'])).toBe('1.2.3.4\n10.0.0.0/8');
  });

  it('reads addresses separated by lines, commas, semicolons or spaces, dropping blanks', () => {
    expect(parseAddresses(' 1.2.3.4,\n10.0.0.0/8 ; ::1  \n\n')).toEqual([
      '1.2.3.4',
      '10.0.0.0/8',
      '::1',
    ]);
    expect(parseAddresses('  ')).toEqual([]);
  });
});
