import type { RequestHandler } from 'express';
import { AppError } from '../../http/errors.ts';
import type { IntegratorPermission } from '../rbac/integrator-permissions.ts';

/**
 * Builds the guard of a route of the partner surface: the integrator authentication must have set the principal (else `401 UNAUTHENTICATED`, which cannot happen through the route builder and is the deny-by-default net) and, when the
 * route needs a permission, the integrator must hold it among its maximum permissions (else `403 FORBIDDEN`, before any other lookup). What a group granted is checked later, by `resolveIntegratorGrant`.
 *
 * @param permission The permission of the integrator catalog the integrator must be allowed at most, or `null` for a route every valid integrator may call (`GET /me`).
 * @returns The handler.
 */
export function requireIntegratorPermission(permission: IntegratorPermission | null): RequestHandler {
  return (_req, res, next) => {
    const principal = res.locals.integrator;
    if (principal === undefined) {
      throw new AppError('UNAUTHENTICATED');
    }
    if (permission !== null && !principal.maxPermissions.has(permission)) {
      throw new AppError('FORBIDDEN');
    }
    next();
  };
}
