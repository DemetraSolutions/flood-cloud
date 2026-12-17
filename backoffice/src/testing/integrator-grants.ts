import {
  AvailableIntegrator,
  GrantActor,
  IntegratorGrant,
} from '../app/features/groups/integrator-grants/integrator-grant.types';

/** An actor of a grant for tests. */
export function fakeGrantActor(overrides: Partial<GrantActor> = {}): GrantActor {
  return { id: '665f1c2e9b1d4a0012ab34d1', role: 'SA', onBehalf: false, ...overrides };
}

/** A complete grant for tests: active, two permissions, every place; override what matters. */
export function fakeGrant(overrides: Partial<IntegratorGrant> = {}): IntegratorGrant {
  return {
    id: '6650c0a1b2c3d4e5f6a7b8aa',
    integratorId: '6650c0a1b2c3d4e5f6a7b8bb',
    integratorName: 'Tavoli Facili',
    permissions: ['tableBills:read', 'tablePayments:read'],
    placeIds: null,
    status: 'active',
    grantedBy: fakeGrantActor(),
    grantedAt: '2026-11-17T10:00:00.000Z',
    updatedAt: '2026-11-17T10:00:00.000Z',
    updatedBy: fakeGrantActor(),
    revokedAt: null,
    revokedBy: null,
    acknowledgedAt: null,
    ...overrides,
  };
}

/** An integrator a group can choose, for tests. */
export function fakeAvailable(overrides: Partial<AvailableIntegrator> = {}): AvailableIntegrator {
  return {
    id: '6650c0a1b2c3d4e5f6a7b8bb',
    name: 'Tavoli Facili',
    legalName: 'Tavoli Facili Srl',
    maxPermissions: ['tableBills:read', 'tablePayments:read', 'tablePayments:write'],
    termsVersion: '2026-01',
    ...overrides,
  };
}
