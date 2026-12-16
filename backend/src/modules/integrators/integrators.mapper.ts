import type { Document, ObjectId } from 'mongodb';
import type { IntegratorPermission } from '../../shared/security/rbac/integrator-permissions.ts';
import type { DpopJwk } from '../../shared/security/dpop.ts';
import type { GrantActor, Integrator, IntegratorGrant, IntegratorKey, IntegratorToken, PlatformManager } from './integrators.types.ts';

/** Reads a stored key of an integrator. This backend is the only writer of the collection, so the shape is trusted. */
function keyFromDocument(document: Document): IntegratorKey {
  return {
    kid: document['kid'] as string,
    jwk: document['jwk'] as DpopJwk,
    thumbprint: document['thumbprint'] as string,
    createdAt: document['createdAt'] as Date,
    expiresAt: document['expiresAt'] as Date,
    revokedAt: document['revokedAt'] as Date | null,
  };
}

/**
 * Reads a stored integrator.
 *
 * @param document The stored document.
 * @returns The integrator.
 */
export function integratorFromDocument(document: Document): Integrator {
  return {
    id: document['_id'] as ObjectId,
    name: document['name'] as string,
    legalName: document['legalName'] as string,
    securityContact: document['securityContact'] as string,
    termsVersion: document['termsVersion'] as string,
    termsAcceptedAt: document['termsAcceptedAt'] as Date,
    maxPermissions: document['maxPermissions'] as IntegratorPermission[],
    ipAllowlist: document['ipAllowlist'] as string[] | null,
    limits: document['limits'] as { perMinute: number; perDay: number } | null,
    status: document['status'] as Integrator['status'],
    keys: (document['keys'] as Document[]).map(keyFromDocument),
    createdAt: document['createdAt'] as Date,
    createdBy: document['createdBy'] as PlatformManager,
    updatedAt: document['updatedAt'] as Date,
    updatedBy: document['updatedBy'] as PlatformManager,
    statusChangedAt: document['statusChangedAt'] as Date | null,
    statusChangedBy: document['statusChangedBy'] as PlatformManager | null,
  };
}

/**
 * Reads a stored grant.
 *
 * @param document The stored document.
 * @returns The grant.
 */
export function grantFromDocument(document: Document): IntegratorGrant {
  return {
    id: document['_id'] as ObjectId,
    integratorId: document['integratorId'] as ObjectId,
    groupId: document['groupId'] as ObjectId,
    permissions: document['permissions'] as IntegratorPermission[],
    placeIds: document['placeIds'] as ObjectId[] | null,
    status: document['status'] as IntegratorGrant['status'],
    grantedBy: document['grantedBy'] as GrantActor,
    grantedAt: document['grantedAt'] as Date,
    updatedAt: document['updatedAt'] as Date,
    updatedBy: document['updatedBy'] as GrantActor,
    revokedAt: document['revokedAt'] as Date | null,
    revokedBy: document['revokedBy'] as GrantActor | null,
    // A document written before the field existed counts as seen (no migration).
    acknowledgedAt: document['acknowledgedAt'] === undefined ? (document['updatedAt'] as Date) : (document['acknowledgedAt'] as Date | null),
  };
}

/**
 * Reads a stored access token.
 *
 * @param document The stored document.
 * @returns The token.
 */
export function tokenFromDocument(document: Document): IntegratorToken {
  return {
    hash: document['_id'] as string,
    integratorId: document['integratorId'] as ObjectId,
    kid: document['kid'] as string,
    jkt: document['jkt'] as string,
    createdAt: document['createdAt'] as Date,
    expiresAt: document['expiresAt'] as Date,
  };
}

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());
const manager = (value: PlatformManager) => ({ id: value.userId.toHexString(), role: value.role });
const grantActor = (value: GrantActor) => ({ id: value.userId.toHexString(), role: value.role, onBehalf: value.onBehalf });

/**
 * The representation of a key of an integrator: only the public part (the JWK carries the four public members), its thumbprint and its dates.
 *
 * @param key The key.
 */
export function toKeyResponse(key: IntegratorKey) {
  return {
    kid: key.kid,
    jwk: { kty: key.jwk.kty, crv: key.jwk.crv, x: key.jwk.x, y: key.jwk.y },
    thumbprint: key.thumbprint,
    createdAt: key.createdAt.toISOString(),
    expiresAt: key.expiresAt.toISOString(),
    revokedAt: iso(key.revokedAt),
  };
}

/**
 * The representation of an integrator on `/v1`, field by field: only the public part of its keys (never anything secret, the JWK carries no private member) and no raw input.
 *
 * @param integrator The integrator.
 */
export function toIntegratorResponse(integrator: Integrator) {
  return {
    id: integrator.id.toHexString(),
    name: integrator.name,
    legalName: integrator.legalName,
    securityContact: integrator.securityContact,
    termsVersion: integrator.termsVersion,
    termsAcceptedAt: integrator.termsAcceptedAt.toISOString(),
    maxPermissions: [...integrator.maxPermissions],
    ipAllowlist: integrator.ipAllowlist === null ? null : [...integrator.ipAllowlist],
    limits: integrator.limits === null ? null : { perMinute: integrator.limits.perMinute, perDay: integrator.limits.perDay },
    status: integrator.status,
    keys: integrator.keys.map(toKeyResponse),
    createdAt: integrator.createdAt.toISOString(),
    createdBy: manager(integrator.createdBy),
    updatedAt: integrator.updatedAt.toISOString(),
    updatedBy: manager(integrator.updatedBy),
    statusChangedAt: iso(integrator.statusChangedAt),
    statusChangedBy: integrator.statusChangedBy === null ? null : manager(integrator.statusChangedBy),
  };
}

/**
 * What a group administrator sees of an integrator he can choose: name, legal name, what it may be granted at most and the version of the terms it accepted. Nothing of its keys, contact, addresses or limits.
 *
 * @param integrator The integrator.
 */
export function toAvailableIntegratorResponse(integrator: Integrator) {
  return { id: integrator.id.toHexString(), name: integrator.name, legalName: integrator.legalName, maxPermissions: [...integrator.maxPermissions], termsVersion: integrator.termsVersion };
}

/**
 * The representation of a grant on `/v1`.
 *
 * @param grant The grant.
 * @param integratorName Name of the integrator, `null` when it is not known to the caller.
 */
export function toGrantResponse(grant: IntegratorGrant, integratorName: string | null) {
  return {
    id: grant.id.toHexString(),
    integratorId: grant.integratorId.toHexString(),
    integratorName,
    permissions: [...grant.permissions],
    placeIds: grant.placeIds === null ? null : grant.placeIds.map((id) => id.toHexString()),
    status: grant.status,
    grantedBy: grantActor(grant.grantedBy),
    grantedAt: grant.grantedAt.toISOString(),
    updatedAt: grant.updatedAt.toISOString(),
    updatedBy: grantActor(grant.updatedBy),
    revokedAt: iso(grant.revokedAt),
    revokedBy: grant.revokedBy === null ? null : grantActor(grant.revokedBy),
    acknowledgedAt: iso(grant.acknowledgedAt),
  };
}
