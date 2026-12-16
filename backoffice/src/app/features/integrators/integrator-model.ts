import { numberIssue } from '../groups/catalogs/catalog-fields';
import {
  addressesText,
  Integrator,
  INTEGRATOR_PERMISSIONS,
  IntegratorPermission,
  MAX_ADDRESSES,
  MAX_PER_DAY,
  MAX_PER_MINUTE,
  parseAddresses,
} from './integrator.types';

/** The integrator form as the user edits it: numbers and the allowlist are text. */
export interface IntegratorModel {
  name: string;
  legalName: string;
  securityContact: string;
  termsVersion: string;
  permissions: Record<IntegratorPermission, boolean>;
  /** One address per line; empty means no restriction. */
  addresses: string;
  /** Empty (with `perDay`) means the defaults of the server. */
  perMinute: string;
  perDay: string;
  password: string;
}

/** Form values of an integrator, or of a new one (nothing chosen yet). */
export function toIntegratorModel(item: Integrator | null): IntegratorModel {
  const limits = item?.limits ?? null;
  return {
    name: item?.name ?? '',
    legalName: item?.legalName ?? '',
    securityContact: item?.securityContact ?? '',
    termsVersion: item?.termsVersion ?? '',
    permissions: Object.fromEntries(
      INTEGRATOR_PERMISSIONS.map((permission) => [
        permission,
        item?.maxPermissions.includes(permission) ?? false,
      ]),
    ) as Record<IntegratorPermission, boolean>,
    addresses: addressesText(item?.ipAllowlist ?? null),
    perMinute: limits === null ? '' : String(limits.perMinute),
    perDay: limits === null ? '' : String(limits.perDay),
    password: '',
  };
}

/** The permissions ticked, in the order of the catalog. */
export function chosenMaxPermissions(model: IntegratorModel): IntegratorPermission[] {
  return INTEGRATOR_PERMISSIONS.filter((permission) => model.permissions[permission]);
}

function samePermissions(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((permission) => b.includes(permission));
}

function sameList(a: readonly string[] | null, b: readonly string[] | null): boolean {
  return a === null || b === null ? a === b : a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The allowlist of the model, `null` when it is empty. */
function addressList(model: IntegratorModel): string[] | null {
  const addresses = parseAddresses(model.addresses);
  return addresses.length === 0 ? null : addresses;
}

/** The own limits of the model, `null` when both are empty. */
function limitsOf(model: IntegratorModel): { perMinute: number; perDay: number } | null {
  return model.perMinute.trim() === '' && model.perDay.trim() === ''
    ? null
    : { perMinute: Number(model.perMinute), perDay: Number(model.perDay) };
}

/**
 * Body of the creation: the data, the permissions, the optional allowlist and limits, and the
 * password (always asked: creating an integrator gives access).
 */
export function buildCreateBody(model: IntegratorModel): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: model.name.trim(),
    legalName: model.legalName.trim(),
    securityContact: model.securityContact.trim(),
    termsVersion: model.termsVersion.trim(),
    maxPermissions: chosenMaxPermissions(model),
    password: model.password,
  };
  const addresses = addressList(model);
  if (addresses !== null) {
    body['ipAllowlist'] = addresses;
  }
  const limits = limitsOf(model);
  if (limits !== null) {
    body['limits'] = limits;
  }
  return body;
}

/**
 * Whether a change needs the password: the maximum permissions or the allowlist changed, even
 * only to restrict them (the server asks for it in the same cases).
 */
export function needsPassword(model: IntegratorModel, item: Integrator): boolean {
  return (
    !samePermissions(chosenMaxPermissions(model), item.maxPermissions) ||
    !sameList(addressList(model), item.ipAllowlist)
  );
}

/**
 * Merge patch of a modification: only what differs from the stored integrator (`null` removes the
 * allowlist or the own limits), and the password when the change needs it.
 */
export function buildPatch(model: IntegratorModel, item: Integrator): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const field of ['name', 'legalName', 'securityContact', 'termsVersion'] as const) {
    if (model[field].trim() !== item[field]) {
      patch[field] = model[field].trim();
    }
  }
  const permissions = chosenMaxPermissions(model);
  if (!samePermissions(permissions, item.maxPermissions)) {
    patch['maxPermissions'] = permissions;
  }
  const addresses = addressList(model);
  if (!sameList(addresses, item.ipAllowlist)) {
    patch['ipAllowlist'] = addresses;
  }
  const limits = limitsOf(model);
  const stored = item.limits;
  if (
    limits === null || stored === null
      ? limits !== stored
      : limits.perMinute !== stored.perMinute || limits.perDay !== stored.perDay
  ) {
    patch['limits'] = limits;
  }
  if (needsPassword(model, item)) {
    patch['password'] = model.password;
  }
  return patch;
}

/** Issue of a limit text: both limits are given together, or none. */
export function limitIssue(
  text: string,
  other: string,
  kind: 'minute' | 'day',
): 'required' | 'type' | 'minimum' | 'maximum' | undefined {
  return numberIssue(text, {
    min: 1,
    max: kind === 'minute' ? MAX_PER_MINUTE : MAX_PER_DAY,
    integer: true,
    optional: other.trim() === '',
  });
}

/** Whether the allowlist has more addresses than the server accepts. */
export function tooManyAddresses(text: string): boolean {
  return parseAddresses(text).length > MAX_ADDRESSES;
}
