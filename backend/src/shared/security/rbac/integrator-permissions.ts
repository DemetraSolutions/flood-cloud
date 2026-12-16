/**
 * Catalog of the permissions of the platform integrators (`/partner/v1`), kept apart from the backoffice and the public ones: an integrator
 * holds a maximum set of these (`maxPermissions`, decided by the PSA) and each group grants a subset of that maximum. `tableBills:read` is the
 * reading of the open bills of the tables, `tablePayments:read` the reading of the payments registered on a table and `tablePayments:write` the
 * registration of a payment; `*:write` never implies `*:read`. `GET /partner/v1/me` needs none. Every entry must be described in the documentation of the partner API.
 */
export const INTEGRATOR_PERMISSIONS = Object.freeze(['tableBills:read', 'tablePayments:read', 'tablePayments:write'] as const);

/** A permission an integrator may hold. */
export type IntegratorPermission = (typeof INTEGRATOR_PERMISSIONS)[number];

/**
 * Tells whether a value is a permission of the integrator catalog.
 *
 * @param value Any value.
 * @returns `true` only for a string present in {@link INTEGRATOR_PERMISSIONS}.
 */
export function isIntegratorPermission(value: unknown): value is IntegratorPermission {
  return typeof value === 'string' && (INTEGRATOR_PERMISSIONS as readonly string[]).includes(value);
}
