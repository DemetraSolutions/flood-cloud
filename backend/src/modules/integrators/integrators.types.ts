import type { ObjectId } from 'mongodb';
import type { IntegratorPermission } from '../../shared/security/rbac/integrator-permissions.ts';
import type { DpopJwk } from '../../shared/security/dpop.ts';
import type { IntegratorLimits } from '../../shared/security/scope/principal.ts';

/** Lifecycle of an integrator: `suspended` can come back to `active`, `revoked` is final. */
export type IntegratorStatus = 'active' | 'suspended' | 'revoked';

/** Whether a grant of a group still works: a revoked grant stays for the history and never works again. */
export type GrantStatus = 'active' | 'revoked';

/** Roles that manage the integrators of the platform: the PSA alone. */
export interface PlatformManager {
  readonly userId: ObjectId;
  readonly role: 'PSA';
}

/** Who made or ended a grant: the administrator of the group, or the PSA or a dealer on behalf of the group. */
export interface GrantActor {
  readonly userId: ObjectId;
  readonly role: 'PSA' | 'D' | 'SA';
  /** `true` when the PSA or a dealer acted for the group (with the password asked again). */
  readonly onBehalf: boolean;
}

/** A public key of an integrator (ES256, P-256), with the thumbprint of the key. */
export interface IntegratorKey {
  /** Public identifier of the key, chosen by the server (`kid` of the assertions). */
  readonly kid: string;
  readonly jwk: DpopJwk;
  /** RFC 7638 thumbprint of the key. */
  readonly thumbprint: string;
  readonly createdAt: Date;
  /** Mandatory end of the key, at most two years from its creation. */
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

/** A platform integrator as stored in `common.integrators`. */
export interface Integrator {
  readonly id: ObjectId;
  readonly name: string;
  readonly legalName: string;
  /** E-mail address to reach in case of a security problem. */
  readonly securityContact: string;
  /** Version of the terms the integrator accepted. */
  readonly termsVersion: string;
  readonly termsAcceptedAt: Date;
  /** The most a group may grant to this integrator. */
  readonly maxPermissions: readonly IntegratorPermission[];
  /** Addresses (single, or CIDR) the integrator may call from, or `null` for no restriction. */
  readonly ipAllowlist: readonly string[] | null;
  /** Its own limits, or `null` for the defaults of the configuration. */
  readonly limits: IntegratorLimits | null;
  readonly status: IntegratorStatus;
  readonly keys: readonly IntegratorKey[];
  readonly createdAt: Date;
  readonly createdBy: PlatformManager;
  readonly updatedAt: Date;
  readonly updatedBy: PlatformManager;
  /** When the status last changed, with who did it; `null` while it was never changed. */
  readonly statusChangedAt: Date | null;
  readonly statusChangedBy: PlatformManager | null;
}

/** A grant of a group to an integrator, as stored in `common.integratorGrants`. */
export interface IntegratorGrant {
  readonly id: ObjectId;
  readonly integratorId: ObjectId;
  readonly groupId: ObjectId;
  readonly permissions: readonly IntegratorPermission[];
  /** The places the integrator sees, or `null` for every place of the group (present and future). */
  readonly placeIds: readonly ObjectId[] | null;
  readonly status: GrantStatus;
  readonly grantedBy: GrantActor;
  readonly grantedAt: Date;
  readonly updatedAt: Date;
  readonly updatedBy: GrantActor;
  readonly revokedAt: Date | null;
  readonly revokedBy: GrantActor | null;
  /**
   * When the group administrator saw the grant: the write time when he made or changed it himself, `null` while a grant made, changed or revoked on his behalf (PSA, dealer) is waiting to be seen. A stored grant without the field counts as seen.
   */
  readonly acknowledgedAt: Date | null;
}

/** An access token of an integrator, as stored in `common.integratorTokens` (its `_id` is the SHA-256 of the token). */
export interface IntegratorToken {
  /** SHA-256 of the token, lower case hexadecimal. */
  readonly hash: string;
  readonly integratorId: ObjectId;
  /** The key whose assertion this token was issued for. */
  readonly kid: string;
  /** Thumbprint of the key of the DPoP proof the token is bound to. */
  readonly jkt: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}
