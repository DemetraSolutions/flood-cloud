import { fakeGrant, fakeGrantActor } from '../../../../testing/integrator-grants';
import { actsOnBehalf, awaitsAcknowledgement, isGrantStatus } from './integrator-grant.types';

describe('integrator grant types', () => {
  it('recognises the statuses of a grant', () => {
    expect(isGrantStatus('active')).toBe(true);
    expect(isGrantStatus('revoked')).toBe(true);
    expect(isGrantStatus('suspended')).toBe(false);
    expect(isGrantStatus('')).toBe(false);
    expect(isGrantStatus(undefined)).toBe(false);
  });

  it('says only PSA and dealers act on behalf of the customer', () => {
    expect(actsOnBehalf('PSA')).toBe(true);
    expect(actsOnBehalf('D')).toBe(true);
    expect(actsOnBehalf('SA')).toBe(false);
    expect(actsOnBehalf('CA')).toBe(false);
    expect(actsOnBehalf(undefined)).toBe(false);
  });

  describe('awaitsAcknowledgement', () => {
    const onBehalf = fakeGrantActor({ role: 'PSA', onBehalf: true });

    it('is false when nothing was done on behalf of the customer', () => {
      expect(awaitsAcknowledgement(fakeGrant())).toBe(false);
      expect(
        awaitsAcknowledgement(fakeGrant({ revokedBy: fakeGrantActor(), revokedAt: 'x' })),
      ).toBe(false);
    });

    it('is true for a grant created, updated or revoked on behalf and not yet seen', () => {
      expect(awaitsAcknowledgement(fakeGrant({ grantedBy: onBehalf }))).toBe(true);
      expect(awaitsAcknowledgement(fakeGrant({ updatedBy: onBehalf }))).toBe(true);
      expect(awaitsAcknowledgement(fakeGrant({ revokedBy: onBehalf, revokedAt: 'x' }))).toBe(true);
    });

    it('is false once the administrator acknowledged it', () => {
      expect(
        awaitsAcknowledgement(
          fakeGrant({ grantedBy: onBehalf, acknowledgedAt: '2026-11-18T10:00:00.000Z' }),
        ),
      ).toBe(false);
    });
  });
});
