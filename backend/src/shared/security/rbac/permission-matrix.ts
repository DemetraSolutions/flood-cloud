import { PERMISSIONS as P, isRole } from './permissions.ts';
import type { Permission, Role } from './permissions.ts';

/** Read and write flags of one legacy permission module. */
export interface ModuleFlags {
  readonly r: boolean;
  readonly w: boolean;
}

/**
 * The legacy per-user permission matrix, normalized: only flags that are strictly `true` grant
 * anything (absent means no permission); modules with an explicit boolean flag are all kept.
 */
export interface PermissionMatrix {
  /** Legacy `permissions.status`: may manage other users' matrix. */
  readonly status: boolean;
  /** Module name to flags, core and non-core modules alike (null-prototype object). */
  readonly modules: Readonly<Record<string, ModuleFlags>>;
}

/** The permissions a core legacy module grants with its `r` and `w` flags. */
export interface CoreModule {
  readonly read: readonly Permission[];
  readonly write: readonly Permission[];
}

/** Core modules of the legacy matrix and what they map to. Other modules are kept as data only. */
export const CORE_MODULES: Readonly<Record<string, CoreModule>> = Object.freeze({
  // The dealer registry (`dealers:*`), the tobacco price list (`tobaccos:*`) the management of the countries (`countries:manage`), the emptying of the trash (`trash:empty`), the read of the electronic documents in error (`errorDocuments:read`, the legacy page of the PSA and the dealers, whose default matrix has `groups` and not `documents`) and the activations and the billing of the dealers (`activations:read`, `activations:manage`), the security policy (`securityPolicy:manage`) and the Aruba accounts of the e-invoicing (`eInvoicingAccounts:manage`) and the fLite accounts (`flite:read`, `flite:write`, in the ceiling of the PSA and the D only, as the legacy page asked `groups.r` of them) ride on the `groups` module: only the PSA's ceiling contains most of those permissions (`errorDocuments:read` and `activations:read` are in the PSA and D ceilings), so for the other roles they never become effective.
  groups: {
    read: [P.GROUPS_READ, P.DEALERS_READ, P.TOBACCOS_READ, P.ERROR_DOCUMENTS_READ, P.ACTIVATIONS_READ, P.FLITE_READ, P.INTEGRATORS_READ, P.INTEGRATOR_GRANTS_READ],
    write: [P.GROUPS_CREATE, P.GROUPS_UPDATE, P.GROUPS_SUSPEND, P.GROUPS_TRASH, P.DEALERS_CREATE, P.DEALERS_UPDATE, P.TOBACCOS_IMPORT, P.COUNTRIES_MANAGE, P.TRASH_EMPTY, P.ACTIVATIONS_MANAGE, P.SECURITY_POLICY_MANAGE, P.E_INVOICING_ACCOUNTS_MANAGE, P.FLITE_WRITE, P.INTEGRATORS_MANAGE, P.INTEGRATOR_GRANTS_MANAGE],
  },
  users: { read: [P.USERS_READ], write: [P.USERS_CREATE, P.USERS_UPDATE, P.USERS_TRASH, P.USERS_DELETE] },
  companies: { read: [P.COMPANIES_READ], write: [P.COMPANIES_CREATE, P.COMPANIES_UPDATE, P.COMPANIES_TRASH, P.COMPANIES_DELETE, P.MEDIA_DELETE] },
  // The state of the tables (step TV2, `doc/Tasks.md` 9-quindecies): `places.r` grants `tableStates:read` and `places.w` grants `tableStates:clear` (the cleaning of the open bills of a place), inside the ceiling of PSA, D, SA, CA and PA; never the employee, never the store key. `places.r` also grants `tableReservations:read` (step PT, the read only table reservations), with the same ceiling. `places.r` grants `tableCodes:read` and `places.w` grants `tableCodes:manage` (step PG2, the QR codes of the tables): the first in the ceiling of PSA, D, SA, CA and PA, the second in the ceiling of PSA, D and SA only.
  places: { read: [P.PLACES_READ, P.TABLE_STATES_READ, P.INTEGRATION_ORDERS_READ, P.TABLE_RESERVATIONS_READ, P.TABLE_CODES_READ], write: [P.PLACES_CREATE, P.PLACES_UPDATE, P.PLACES_TRASH, P.PLACES_DELETE, P.TABLE_STATES_CLEAR, P.TABLE_CODES_MANAGE] },
  // Group-wide loyalty and catalog data kept in the group document (card types, points collections, prize catalogues; favorites and promotions): the legacy menus are governed by these two modules.
  // `fidelityCards:export` and `fidelityCards:import` (step K3, the XLSX workbook of the advanced cards) follow `fidelity.r` and `fidelity.w`, inside the ceiling of PSA, D and SA only.
  fidelity: { read: [P.FIDELITY_READ, P.FIDELITY_CARDS_EXPORT], write: [P.FIDELITY_UPDATE, P.FIDELITY_CARDS_IMPORT] },
  // `media:delete` (the definitive deletion of an image of the media library, inside the ceiling of PSA, D and SA only) follows `products.w` and `companies.w`: the library serves both, as the permissions that open it do.
  // `tobaccos:sync` (step C7, the synchronization of the tobacco price list into the products of the group): it follows `products.w`, inside the ceiling of the roles that have it (PSA, D, SA).
  products: { read: [P.PRODUCTS_READ], write: [P.PRODUCTS_UPDATE, P.TOBACCOS_SYNC, P.MEDIA_DELETE] },
  // The contacts of the group and their groups (step K1): the contacts are of the whole group, shared by every place, so the module is not limited to a perimeter.
  // `contacts:export` and `contacts:import` (step K3, the XLSX workbook of the contacts) follow `contacts.r` and `contacts.w`, inside the ceiling of PSA, D and SA only.
  contacts: { read: [P.CONTACTS_READ, P.CONTACTS_EXPORT], write: [P.CONTACTS_WRITE, P.CONTACTS_IMPORT] },
  // The sales of the group are documents of the legacy matrix (step V1, decision of the user): `documents.r` grants `sales:read` and, from step DOC1, `documents:read` (the read of the documents of the group: invoices, credit notes, delivery notes, estimates and orders, limited to the perimeter of the role), `documents.w` grants `sales:write` (create, amend, refund and cancel, step VS4b), `sales:delete` (the deletion of a sale that is not fiscal, inside the ceiling of PSA, D and SA only) and, from step DOC3, `documents:write` (the calculation preview and the writes of the documents of the group, limited to the perimeter of the role).
  documents: { read: [P.SALES_READ, P.DOCUMENTS_READ], write: [P.SALES_WRITE, P.SALES_DELETE, P.DOCUMENTS_WRITE] },
  // The statistics of a group (step ST4, decision of the user): `stats.r` grants `stats:read` (the queries of the statistics service and the UM elevation); `stats.w` grants nothing (the legacy page deleted sales, which is not carried over).
  stats: { read: [P.STATS_READ], write: [] },
  // The rooms log (read only): `logs.r` grants `activityLog:read` and `roomsLog:read` (the legacy log of the operations on the tables), inside the ceiling of PSA, D, SA, CA and PA; never the employee, never the store key.
  logs: { read: [P.ACTIVITY_LOG_READ, P.ROOMS_LOG_READ], write: [] },
  // The warehouse of the group (step MG1, `doc/Tasks.md` 9-octodecies): `warehouse.r` grants `warehouse:read` (the movements of the stock) and `warehouse.w` grants `warehouse:write` (the manual loads and unloads and their cancellation), both limited to the perimeter of the role and only in a group with the warehouse module on. `warehouse:reset` (step MG6, the reset of a storage) follows `warehouse.w` too, inside the ceiling of PSA, D and SA only.
  warehouse: { read: [P.WAREHOUSE_READ], write: [P.WAREHOUSE_WRITE, P.WAREHOUSE_RESET] },
  // The calendar and the appointments of a group (`doc/Technical-Guide.md`, calendar module): `calendar.r` grants `calendar:read` (the events and the bookings of the places of the perimeter, the options and the free slots) and `calendar.w` grants `calendar:write` (create, move, change and delete them), both limited to the perimeter of the role and only in a group with the appointments module on.
  calendar: { read: [P.CALENDAR_READ], write: [P.CALENDAR_WRITE] },
  // The CRM of a group (step ST13b, decision of the user): `crm.r` grants `crm:read` (the directory of the customers, the card, the overview, the birthdays) and `crm:export` (the export of the personal lists, inside the ceiling of the SA only); `crm.w` grants `crm:manage` (the definitions of tags, rules and segments, with their previews and libraries: inside the ceiling of the SA only) and `crm:tag` (the manual tags on the customers: inside the ceiling of the SA, CA and PA), step ST13c.
  // A module that is not in the matrix of a user gives nothing: there is no implicit default for a user stored before the module existed (the migration tool `migrate:crm` gives `crm.r` to the existing SA users).
  crm: { read: [P.CRM_READ, P.CRM_EXPORT], write: [P.CRM_MANAGE, P.CRM_TAG] },
});

/**
 * The flags (`<module>.<flag>`) of a core module that no permission follows: the matrix stores them and shows them, and an actor hands one out only if he holds it himself (the rule of the modules kept as data).
 * Today `stats.w` only, which grants nothing (the legacy page deleted sales, which is not carried over).
 */
export const DATA_ONLY_FLAGS: ReadonlySet<string> = Object.freeze(new Set(['stats.w']));

/** Reads a plain data property: getters are never executed, inherited properties never seen. */
function dataField(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(value, key)?.value as unknown;
}

function freezeModules(entries: Iterable<[string, ModuleFlags]>): Readonly<Record<string, ModuleFlags>> {
  const modules: Record<string, ModuleFlags> = Object.create(null) as Record<string, ModuleFlags>;
  for (const [name, flags] of entries) {
    modules[name] = Object.freeze({ ...flags });
  }
  return Object.freeze(modules);
}

/** A matrix granting nothing. */
export const EMPTY_MATRIX: PermissionMatrix = Object.freeze({ status: false, modules: freezeModules([]) });

/**
 * Normalizes the legacy `permissions` value of unknown shape. Only own data properties whose
 * value is exactly `true` grant anything; getters are not run; arrays, scalars and nulls give
 * nothing. A module that carries a boolean `r` or `w` is represented even when both are false, so
 * a change in either direction is always visible. Anything else (for example `apps.cash.*`, which
 * has no `r`/`w`) is not part of the matrix and is left untouched.
 *
 * Constraint for the user area (area 3): the matrix is written only with targeted `$set` of
 * `permissions.<module>.r|w` and `permissions.status`, with modules from an allowlist, keeping the
 * rest of `permissions` (`apps.cash.*` included); `/v1` rejects with 422 any change to `apps`.
 *
 * @param raw The legacy `permissions` value.
 * @returns The normalized matrix.
 */
export function normalizeMatrix(raw: unknown): PermissionMatrix {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return EMPTY_MATRIX;
  }
  const entries: Array<[string, ModuleFlags]> = [];
  for (const name of Object.keys(raw)) {
    if (name === 'status') {
      continue;
    }
    const entry = dataField(raw, name);
    const r = dataField(entry, 'r');
    const w = dataField(entry, 'w');
    // A module is represented as soon as it carries a boolean flag, also when both are false.
    if (typeof r === 'boolean' || typeof w === 'boolean') {
      entries.push([name, { r: r === true, w: w === true }]);
    }
  }
  return Object.freeze({ status: dataField(raw, 'status') === true, modules: freezeModules(entries) });
}

/** Flags of a module in a matrix (`false`/`false` when absent). */
export function flagsOf(matrix: PermissionMatrix, module: string): ModuleFlags {
  return Object.hasOwn(matrix.modules, module) ? matrix.modules[module]! : { r: false, w: false };
}

/**
 * Compares two matrices by flags, with absent modules equal to all-false modules.
 *
 * @returns `true` when they grant exactly the same.
 */
export function matricesEqual(a: PermissionMatrix, b: PermissionMatrix): boolean {
  if (a.status !== b.status) {
    return false;
  }
  const names = new Set([...Object.keys(a.modules), ...Object.keys(b.modules)]);
  return [...names].every((name) => flagsOf(a, name).r === flagsOf(b, name).r && flagsOf(a, name).w === flagsOf(b, name).w);
}

const RW: ModuleFlags = { r: true, w: true };
const R: ModuleFlags = { r: true, w: false };
const NONE: ModuleFlags = { r: false, w: false };

/**
 * Every module of the legacy matrix, in the order of the legacy form: the core ones (see {@link CORE_MODULES}) produce permissions, the others
 * (`settings`) are data of the matrix that this backend stores and shows but that no
 * permission of the catalog follows yet. `logs` has only the read flag in the legacy documents.
 */
export const LEGACY_MODULES: readonly string[] = Object.freeze([
  'groups',
  'users',
  'companies',
  'places',
  'documents',
  'products',
  'calendar',
  'warehouse',
  'contacts',
  'fidelity',
  'settings',
  'stats',
  'logs',
  'crm',
]);

/**
 * The modules of the matrix that did not exist in the legacy documents: a user stored before they were introduced has no such key, which is the normal state (it means no permission), not an anomaly of the document. The legacy form
 * does not know them and may write the matrix without them (see the migration tool of the CRM).
 */
export const OPTIONAL_MODULES: readonly string[] = Object.freeze(['crm']);

/** The modules the PSA and the dealers never hold, though they hold the whole ceiling of their role (D-10): their ceiling does not contain the permissions of the module, so every flag of it is off for them, whatever the matrix stores. */
export const WHOLE_CEILING_EXCLUDED_MODULES: readonly string[] = Object.freeze(['crm']);

/** The one module of the legacy matrix without a write flag. */
export const READ_ONLY_MODULE = 'logs';

/** Default flags of a module, by role: `[PSA and D, SA, CA, PA, E]`, as the legacy form (`setDefaultPermissions`) sets them when the role is chosen. */
const MODULE_DEFAULTS: Readonly<Record<string, readonly [ModuleFlags, ModuleFlags, ModuleFlags, ModuleFlags, ModuleFlags]>> = Object.freeze({
  groups: [RW, RW, NONE, NONE, NONE],
  users: [RW, RW, RW, RW, NONE],
  companies: [RW, RW, RW, NONE, NONE],
  places: [RW, RW, RW, RW, R],
  documents: [NONE, RW, RW, RW, NONE],
  products: [NONE, RW, RW, RW, R],
  calendar: [NONE, RW, RW, RW, NONE],
  warehouse: [NONE, RW, RW, RW, NONE],
  contacts: [NONE, RW, RW, RW, RW],
  fidelity: [NONE, RW, NONE, NONE, NONE],
  settings: [NONE, RW, NONE, NONE, NONE],
  stats: [NONE, R, R, R, NONE],
  logs: [R, R, R, R, NONE],
  // The CRM: the group administrator has it by default (read and write, step ST13c); the PSA and the dealers never (not in their ceiling), the company and place administrators only when it is granted to them.
  crm: [NONE, RW, NONE, NONE, NONE],
});

/**
 * Default matrix of a role, from the legacy form (`setDefaultPermissions`, A3 of the legacy analysis). Every module of
 * {@link LEGACY_MODULES} is present. `status` (permission management) is always false. `stats.w` is never on, and `logs` has only
 * the read flag.
 *
 * | Module | PSA, D | SA | CA | PA | E |
 * |---|---|---|---|---|---|
 * | groups | rw | rw | - | - | - |
 * | users | rw | rw | rw | rw | - |
 * | companies | rw | rw | rw | - | - |
 * | places | rw | rw | rw | rw | r |
 * | documents, calendar, warehouse | - | rw | rw | rw | - |
 * | products | - | rw | rw | rw | r |
 * | contacts | - | rw | rw | rw | rw |
 * | fidelity, settings | - | rw | - | - | - |
 * | stats | - | r | r | r | - |
 * | logs | r | r | r | r | - |
 * | crm | - | rw | - | - | - |
 *
 * @param role Role of the user; an invalid role gets nothing.
 */
export function defaultMatrix(role: Role): PermissionMatrix {
  if (!isRole(role)) {
    return EMPTY_MATRIX;
  }
  const column = role === 'PSA' || role === 'D' ? 0 : role === 'SA' ? 1 : role === 'CA' ? 2 : role === 'PA' ? 3 : 4;
  return Object.freeze({ status: false, modules: freezeModules(LEGACY_MODULES.map((name): [string, ModuleFlags] => [name, MODULE_DEFAULTS[name]![column]!])) });
}
