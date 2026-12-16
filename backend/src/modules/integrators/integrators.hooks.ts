import type { ObjectId } from 'mongodb';
import type { IntegratorGrant } from './integrators.types.ts';

/**
 * What must happen elsewhere when an integrator, or what a group granted it, stops working: the payment holds that the integrator opened (a later step of the partner API) must be released, so no table stays blocked by an integrator that can
 * no longer finish what it began. The operations that end or narrow access call the hook after the change is stored and its event recorded (and the access tokens are deleted), and never before; a request that finds the target state already in place runs the hook again (it must be idempotent): a failure of the hook is an error of the request, which can be repeated.
 */
export interface IntegratorAccessHook {
  /**
   * An integrator was suspended: none of its requests work now.
   *
   * @param integratorId Id of the integrator.
   */
  integratorSuspended(integratorId: ObjectId): Promise<void>;
  /**
   * An integrator was revoked for good.
   *
   * @param integratorId Id of the integrator.
   */
  integratorRevoked(integratorId: ObjectId): Promise<void>;
  /**
   * The grant of a group to an integrator was revoked.
   *
   * @param grant The grant as it is after the revocation.
   */
  grantRevoked(grant: IntegratorGrant): Promise<void>;
  /**
   * What a grant allows was narrowed (a permission or a place was taken away): holds that depend on what was taken away must be released.
   *
   * @param grant The grant as it is after the change.
   */
  grantNarrowed(grant: IntegratorGrant): Promise<void>;
  /**
   * The maximum permissions of an integrator were narrowed (a permission was taken away).
   *
   * @param integratorId Id of the integrator.
   */
  integratorNarrowed(integratorId: ObjectId): Promise<void>;
  /** The PSA switched the whole partner API off: every hold must be released. */
  partnerApiDisabled(): Promise<void>;
}

/** The hook of a platform that holds nothing yet: it does nothing. The step that opens payment holds replaces it. */
export const noopIntegratorAccessHook: IntegratorAccessHook = Object.freeze({
  integratorSuspended: () => Promise.resolve(),
  integratorRevoked: () => Promise.resolve(),
  grantRevoked: () => Promise.resolve(),
  grantNarrowed: () => Promise.resolve(),
  integratorNarrowed: () => Promise.resolve(),
  partnerApiDisabled: () => Promise.resolve(),
});
