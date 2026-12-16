import { frozenArray, frozenSet } from '../frozen.ts';
import type { ReadOnlySet } from '../frozen.ts';
import { PERMISSIONS as P, isRole } from './permissions.ts';
import type { Permission, Role } from './permissions.ts';

const SESSIONS = [P.SESSIONS_READ, P.SESSIONS_REVOKE] as const;
const PROFILE = [P.PROFILE_READ, P.PROFILE_UPDATE] as const;
const CLIENT_ERRORS = [P.CLIENT_ERRORS_CREATE] as const;
const USERS = [P.USERS_READ, P.USERS_CREATE, P.USERS_UPDATE, P.USERS_TRASH] as const;
/** Permanent deletion of a user from the trash (D-14): only PSA, D and SA. */
const USERS_DELETE = [P.USERS_DELETE] as const;
/** The dealer registry (`doc/Tasks.md` D-09): only the PSA reaches it. */
const DEALERS = [P.DEALERS_READ, P.DEALERS_CREATE, P.DEALERS_UPDATE] as const;
const COMPANIES = [P.COMPANIES_READ, P.COMPANIES_CREATE, P.COMPANIES_UPDATE, P.COMPANIES_TRASH, P.COMPANIES_DELETE] as const;
/** Loyalty data, the product data kept in the group document (favorites, promotions), the contacts of the group (`doc/Tasks.md` step K1: shared by every place of the group) the read of its sales (step V1, `sales:read`, which the server limits to the perimeter of the role) and of its documents (step DOC1, `documents:read`: invoices, credit notes, delivery notes, estimates and orders, limited the same way; PSA and D hold it too, decision 10 of `doc/Tasks.md` 9-terdecies.2) and their calculation and writing (step DOC3, `documents:write`, from the flag `documents.w`, limited to the perimeter the same way) and of its statistics (step ST4, `stats:read`, limited the same way) and of its calendar (`calendar:read` and `calendar:write`, from the flags `calendar.r` and `calendar.w`, limited the same way) and of its warehouse (step MG1, `warehouse:read` and `warehouse:write`, from the flags `warehouse.r` and `warehouse.w`, limited the same way): every role that works in a group; the user's own matrix narrows it. */
const GROUP_DATA = [P.FIDELITY_READ, P.FIDELITY_UPDATE, P.PRODUCTS_READ, P.PRODUCTS_UPDATE, P.CONTACTS_READ, P.CONTACTS_WRITE, P.SALES_READ, P.SALES_WRITE, P.DOCUMENTS_READ, P.DOCUMENTS_WRITE, P.STATS_READ, P.WAREHOUSE_READ, P.WAREHOUSE_WRITE, P.CALENDAR_READ, P.CALENDAR_WRITE] as const;
/** The reset of a storage of the warehouse (`doc/Tasks.md` step MG6, decision 9): only the PSA, the dealers and the group administrators, with `warehouse.w`; never a company or place administrator, the employee or a store key. */
const WAREHOUSE_RESET = [P.WAREHOUSE_RESET] as const;
/** The definitive deletion of a sale that is not fiscal (`doc/Tasks.md` step VS4b, decision 9): only the PSA, the dealers and the group administrators, whatever the matrix says; never a company or place administrator. */
const SALES_DELETE = [P.SALES_DELETE] as const;
/** The definitive deletion of an image of the media library from the trash (`media:delete`): only the PSA, the dealers and the group administrators, whatever the matrix says; never a company or place administrator. */
const MEDIA_DELETE = [P.MEDIA_DELETE] as const;
/**
 * The CRM of a group (step ST13b, decisions of the user of 2026-12-02): reading it is for the group administrators and, only when their matrix grants `crm.r`, for the company and place administrators (always limited to their perimeter); never for the PSA, the dealers
 * and the employees, whatever their matrix says (their ceiling does not contain it).
 */
const CRM = [P.CRM_READ] as const;
/** The definitions of the CRM (tags, rules, segments, their previews and libraries, step ST13c): only the group administrators, with `crm.w`, never a company or place administrator. */
const CRM_MANAGE = [P.CRM_MANAGE] as const;
/** The manual tags on the customers of the CRM (step ST13c): the group, company and place administrators with `crm.w` (inside their perimeter). */
const CRM_TAG = [P.CRM_TAG] as const;
/** The export of the personal lists of the CRM (the directory of the customers, the birthdays): only the group administrators, with `crm.r`, and never a company or place administrator. */
const CRM_EXPORT = [P.CRM_EXPORT] as const;
/** The places a group administrator manages: read, update, trash and delete (a trashed place is deleted for good with its own permission, like `users:delete`); he does not create them. A CA and a PA read and update (a CA the places of his companies, a PA his own). */
const PLACES = [P.PLACES_READ, P.PLACES_UPDATE, P.PLACES_TRASH, P.PLACES_DELETE] as const;
/** The state of the tables (step TV2, and the read only table reservations, step PT, `doc/Tasks.md` 9-quindecies): read the open bills and clean them for a place, every role that works in a group (PSA, D, SA, CA, PA; always inside their perimeter), never the employee and never the store key. */
const TABLE_STATES = [P.TABLE_STATES_READ, P.TABLE_STATES_CLEAR, P.TABLE_RESERVATIONS_READ] as const;
/** The orders of the integrations (step OI): read only, every role that works in a group (PSA, D, SA, CA, PA; always inside their perimeter), never the employee and never the store key. */
const INTEGRATION_ORDERS = [P.INTEGRATION_ORDERS_READ] as const;

/** The key of the server of a point of sale (`doc/Security-Model.md` section 5): see and manage it, only the PSA and the dealers (D-24). The store itself never holds them. */
const STORE_KEYS = [P.STORE_KEYS_READ, P.STORE_KEYS_MANAGE] as const;

/** The public API keys of a group (`doc/Security-Model.md` section 6): see them and manage them (create, change, revoke), only the PSA and the dealers. The limits of a key are the PSA's alone, which the service decides. */
const API_KEYS = [P.API_KEYS_READ, P.API_KEYS_MANAGE] as const;

/** The platform integrators (third parties that integrate through `/partner/v1`): see and manage the registry, only the PSA. */
const INTEGRATORS = [P.INTEGRATORS_READ, P.INTEGRATORS_MANAGE] as const;

/** The grants of a group to the integrators: see them and manage them, the group administrators; the PSA and the dealers act on behalf of a group (with the password re-checked). Never a company or place administrator, the employee or a store key. */
const INTEGRATOR_GRANTS = [P.INTEGRATOR_GRANTS_READ, P.INTEGRATOR_GRANTS_MANAGE] as const;

/** The QR codes of the tables of a place (`doc/Tasks.md` 9-quattuorvicies.3-quinquies, step PG2): seeing them (the fixed codes and the state of the key) is for every role that works in a group, inside its perimeter (it follows `places.r`); making and rotating the key and reprinting a table is for the PSA, the dealers and the group administrators (it follows `places.w`), never a company or place administrator, the employee or a store key. */
const TABLE_CODES_READ = [P.TABLE_CODES_READ] as const;
const TABLE_CODES_MANAGE = [P.TABLE_CODES_MANAGE] as const;

/** The keys of the integrations of a group (the providers it switches on, with a key the server generates): reading one in clear, only the PSA and the dealers (D-29, amended on 2026-12-11), inside their perimeter. Every read is logged. */
const INTEGRATION_KEYS = [P.INTEGRATION_KEYS_READ] as const;

/** The national tobacco price list of the platform (`doc/Tasks.md` 9-bis, step T3): read it and replace it with the official file, only the PSA. */
const TOBACCOS = [P.TOBACCOS_READ, P.TOBACCOS_IMPORT] as const;

/** The synchronization of the national tobacco price list into the products of a group (`doc/Tasks.md` step C7): only the PSA, the dealers and the group administrators, with `products.w`. */
const TOBACCO_SYNC = [P.TOBACCOS_SYNC] as const;

/** The XLSX workbooks of the contacts and of the advanced loyalty cards (`doc/Tasks.md` step K3): model, export and import, only the PSA, the dealers and the group administrators; never a company or place administrator, whatever the matrix says. */
const WORKBOOKS = [P.CONTACTS_EXPORT, P.CONTACTS_IMPORT, P.FIDELITY_CARDS_EXPORT, P.FIDELITY_CARDS_IMPORT] as const;

/** The countries and provinces of the platform (`doc/Tasks.md` 9-ter): create, rename and delete them, only the PSA. Reading them is `profile:read`, for every user. */
const COUNTRIES = [P.COUNTRIES_MANAGE] as const;

/** Emptying the trash of a group, tab by tab (`doc/Tasks.md` 9-ter, step P2): only the PSA. Restoring and deleting selected items use the permissions of each domain. */
const TRASH = [P.TRASH_EMPTY] as const;

/** The electronic invoices and credit notes of the legacy send queue that Aruba refused or that ended in error (`doc/Tasks.md` 9-ter, step 3): read only, the PSA and the dealers (the legacy page was theirs). */
const ERROR_DOCUMENTS = [P.ERROR_DOCUMENTS_READ] as const;

/** The activations of the licences and the billing of the dealers (`doc/Tasks.md` step Attivazioni): reading them is the PSA's and the dealers' (a dealer sees only his own data), managing the price list, the price overrides of a dealer and the closures is the PSA's alone. */
const ACTIVATIONS_READ = [P.ACTIVATIONS_READ] as const;
const ACTIVATIONS_MANAGE = [P.ACTIVATIONS_MANAGE] as const;
/** The fLite accounts (`flite:read`, `flite:write`): only the PSA and the dealers; the server limits a dealer to the accounts assigned to him. Never a store key. */
const FLITE = [P.FLITE_READ, P.FLITE_WRITE] as const;

/** The security policy of the platform (what happens to a request that does not look like a browser's): read it and change it, only the PSA. */
const SECURITY_POLICY = [P.SECURITY_POLICY_MANAGE] as const;

/** The Aruba accounts of the e-invoicing (the platform's and the dealers' own, with the password written but never read back): only the PSA. */
const E_INVOICING_ACCOUNTS = [P.E_INVOICING_ACCOUNTS_MANAGE] as const;

/**
 * What the server of a point of sale may do with its store key (`doc/Security-Model.md` section 8.2): an explicit allowlist, never derived from a role, a matrix or a request, and never
 * extended from the interface. For now only the reading of its own place; the domains that come later (cash desk, sales, catalog) add what they decide, each with its own step.
 */
export const STORE_PROFILE: ReadOnlySet<Permission> = frozenSet<Permission>([P.PLACES_READ]);

/**
 * Ceiling of each role: the most a user of that role can ever do. A user's own permissions
 * (D-06) can only narrow it. `E` has an empty ceiling: no access to the backoffice. Deeply
 * immutable.
 */
export const ROLE_CEILING: Readonly<Record<Role, ReadOnlySet<Permission>>> = Object.freeze({
  PSA: frozenSet<Permission>([...TABLE_CODES_READ, ...TABLE_CODES_MANAGE, ...INTEGRATOR_GRANTS, ...MEDIA_DELETE, ...TABLE_STATES, ...INTEGRATION_ORDERS, ...WAREHOUSE_RESET, ...TOBACCO_SYNC, ...WORKBOOKS, P.GROUPS_READ, P.GROUPS_CREATE, P.GROUPS_UPDATE, P.GROUPS_SUSPEND, P.GROUPS_TRASH, ...DEALERS, ...TOBACCOS, ...COUNTRIES, ...TRASH, ...ERROR_DOCUMENTS, ...ACTIVATIONS_READ, ...ACTIVATIONS_MANAGE, ...FLITE, ...SECURITY_POLICY, ...E_INVOICING_ACCOUNTS, ...INTEGRATORS, ...COMPANIES, ...PLACES, P.PLACES_CREATE, ...STORE_KEYS, ...API_KEYS, ...INTEGRATION_KEYS, ...GROUP_DATA, ...SALES_DELETE, ...USERS, ...USERS_DELETE, P.ACTIVITY_LOG_READ, P.ROOMS_LOG_READ, ...SESSIONS, ...PROFILE, ...CLIENT_ERRORS]),
  D: frozenSet<Permission>([...TABLE_CODES_READ, ...TABLE_CODES_MANAGE, ...INTEGRATOR_GRANTS, ...MEDIA_DELETE, ...TABLE_STATES, ...INTEGRATION_ORDERS, ...WAREHOUSE_RESET, ...TOBACCO_SYNC, ...WORKBOOKS, P.GROUPS_READ, P.GROUPS_CREATE, P.GROUPS_UPDATE, ...ERROR_DOCUMENTS, ...ACTIVATIONS_READ, ...FLITE, ...COMPANIES, ...PLACES, P.PLACES_CREATE, ...STORE_KEYS, ...API_KEYS, ...INTEGRATION_KEYS, ...GROUP_DATA, ...SALES_DELETE, ...USERS, ...USERS_DELETE, P.ACTIVITY_LOG_READ, P.ROOMS_LOG_READ, ...SESSIONS, ...PROFILE, ...CLIENT_ERRORS]),
  SA: frozenSet<Permission>([...TABLE_CODES_READ, ...TABLE_CODES_MANAGE, ...INTEGRATOR_GRANTS, ...MEDIA_DELETE, ...TABLE_STATES, ...INTEGRATION_ORDERS, ...WAREHOUSE_RESET, ...TOBACCO_SYNC, ...WORKBOOKS, P.GROUPS_READ, P.GROUPS_UPDATE, ...COMPANIES, ...PLACES, ...GROUP_DATA, ...CRM, ...CRM_EXPORT, ...CRM_MANAGE, ...CRM_TAG, ...SALES_DELETE, ...USERS, ...USERS_DELETE, P.ACTIVITY_LOG_READ, P.ROOMS_LOG_READ, ...SESSIONS, ...PROFILE, ...CLIENT_ERRORS]),
  CA: frozenSet<Permission>([...TABLE_CODES_READ, ...TABLE_STATES, ...INTEGRATION_ORDERS, P.COMPANIES_READ, P.COMPANIES_UPDATE, P.PLACES_READ, P.PLACES_UPDATE, ...GROUP_DATA, ...CRM, ...CRM_TAG, ...USERS, P.ACTIVITY_LOG_READ, P.ROOMS_LOG_READ, ...SESSIONS, ...PROFILE, ...CLIENT_ERRORS]),
  PA: frozenSet<Permission>([...TABLE_CODES_READ, ...TABLE_STATES, ...INTEGRATION_ORDERS, P.PLACES_READ, P.PLACES_UPDATE, ...GROUP_DATA, ...CRM, ...CRM_TAG, ...USERS, P.ACTIVITY_LOG_READ, P.ROOMS_LOG_READ, ...SESSIONS, ...PROFILE, ...CLIENT_ERRORS]),
  E: frozenSet<Permission>(),
});

/**
 * Roles each role may create and manage (always inside its own perimeter). Peers are included
 * where the product decision says so (PSA over PSA, SA over SA, CA over CA, PA over PA); a dealer
 * does not manage other dealers. Deeply immutable.
 */
export const MANAGEABLE_ROLES: Readonly<Record<Role, readonly Role[]>> = Object.freeze({
  PSA: frozenArray<Role>(['PSA', 'D', 'SA', 'CA', 'PA', 'E']),
  D: frozenArray<Role>(['SA', 'CA', 'PA', 'E']),
  SA: frozenArray<Role>(['SA', 'CA', 'PA', 'E']),
  CA: frozenArray<Role>(['CA', 'PA', 'E']),
  PA: frozenArray<Role>(['PA', 'E']),
  E: frozenArray<Role>([]),
});

/**
 * Ceiling of a role that may come from stored data.
 *
 * @param role Any value.
 * @returns The ceiling, or an empty set when the value is not a role.
 */
export function ceilingOf(role: unknown): ReadOnlySet<Permission> {
  return isRole(role) ? ROLE_CEILING[role] : ROLE_CEILING.E;
}

/**
 * Roles a role manages.
 *
 * @param role Any value.
 * @returns The manageable roles, none when the value is not a role.
 */
export function manageableRoles(role: unknown): readonly Role[] {
  return isRole(role) ? MANAGEABLE_ROLES[role] : MANAGEABLE_ROLES.E;
}

/** The part of an authenticated principal the policy looks at. */
export interface PermissionHolder {
  readonly role: Role;
  /** Effective permissions of the user (already narrowed by the user's own matrix). */
  readonly permissions: ReadOnlySet<Permission>;
}

/**
 * Tells whether a principal holds a permission. Both the role ceiling and the effective
 * permissions must contain it, so a corrupted set or role can never exceed the role.
 *
 * @param principal Role and effective permissions of the caller.
 * @param permission Permission to check.
 * @returns `true` when the caller may exercise the permission.
 */
export function hasPermission(principal: PermissionHolder, permission: Permission): boolean {
  return ceilingOf(principal.role).has(permission) && principal.permissions.has(permission);
}
