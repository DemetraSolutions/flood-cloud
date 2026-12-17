import { Integrator, IntegratorKey } from '../app/features/integrators/integrator.types';

/** A key of an integrator for tests, valid until 2999; override what the test cares about. */
export function fakeKey(overrides: Partial<IntegratorKey> = {}): IntegratorKey {
  return {
    kid: 'Ab3dE6gH9jK2mN5p',
    thumbprint: 'thumb-1',
    createdAt: '2026-12-16T09:05:00.000Z',
    expiresAt: '2999-01-01T23:59:59.000Z',
    revokedAt: null,
    ...overrides,
  };
}

/** A complete integrator for tests; override what the test cares about. */
export function fakeIntegrator(overrides: Partial<Integrator> = {}): Integrator {
  return {
    id: '6650c0a1b2c3d4e5f6a7b8c9',
    name: 'Flood Pay',
    legalName: 'Flood S.r.l.',
    securityContact: 'sicurezza@example.com',
    termsVersion: '2026-12',
    termsAcceptedAt: '2026-12-16T09:00:00.000Z',
    maxPermissions: ['tableBills:read', 'tablePayments:read'],
    ipAllowlist: ['203.0.113.0/24'],
    limits: { perMinute: 120, perDay: 50000 },
    status: 'active',
    keys: [fakeKey()],
    createdAt: '2026-12-16T09:00:00.000Z',
    createdBy: { id: '665f1c2e9b1d4a0012ab34b2', role: 'PSA' },
    updatedAt: '2026-12-16T09:05:00.000Z',
    updatedBy: { id: '665f1c2e9b1d4a0012ab34b2', role: 'PSA' },
    statusChangedAt: null,
    statusChangedBy: null,
    ...overrides,
  };
}
