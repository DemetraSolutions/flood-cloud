import {
  AUTOMATIC_CASH,
  AUTOMATIC_CASH_DEVICES,
  AutomaticCashDevice,
  POS_BOOLEAN_OPTIONS,
  POS_CHOICE_NAMES,
  POS_CHOICES,
  POS_FLAGS,
  PosFlag,
  PosPriceList,
} from '../../core/users/pos.catalog';
import { percentIssue } from './percent';
import { PosModel, UserFormModel } from './user-model';
import { PERMISSION_MODULES, PermissionMatrix, PermissionModule } from './user.types';

/** Value of `format` in the permission files. */
export const USER_PERMISSIONS_FORMAT = 'flood-cloud.user-permissions';
/** Version of the permission file layout this client writes and reads. */
export const USER_PERMISSIONS_VERSION = 1;
/** Largest permission file the client reads (bytes of the file, characters of the text). */
export const MAX_PERMISSIONS_FILE_BYTES = 256 * 1024;

const MAX_PRICE_LISTS = 50;
const MAX_SHOWN_ITEMS = 8;
const MAX_ITEM_LENGTH = 60;
const ROOT_KEYS = ['format', 'version', 'role', 'permissions', 'pos'];

/** Content of a permission file. */
export interface UserPermissionsFile {
  format: typeof USER_PERMISSIONS_FORMAT;
  version: typeof USER_PERMISSIONS_VERSION;
  role: string;
  permissions: PermissionMatrix;
  /** POS data; `null` when the user has no POS section. */
  pos: PosModel | null;
}

/**
 * Text of the file that exports the permissions of the form (the values on screen, saved or not).
 *
 * @param model Values of the form.
 * @param withPos Whether the POS data apply to the user (otherwise the file carries `null`).
 */
export function exportPermissions(model: UserFormModel, withPos: boolean): string {
  const file: UserPermissionsFile = {
    format: USER_PERMISSIONS_FORMAT,
    version: USER_PERMISSIONS_VERSION,
    role: model.role,
    permissions: model.permissions,
    pos: withPos ? model.pos : null,
  };
  return JSON.stringify(file, null, 2);
}

/** Name of the exported file: `<role>-permessi.json` (the role only keeps its letters). */
export function permissionsFileName(role: string): string {
  return `${role.replace(/[^A-Za-z]/g, '') || 'utente'}-permessi.json`;
}

/** What the form lets the importer touch, and what the current user may give. */
export interface ImportContext {
  /** Role of the user in the form. */
  readonly role: string;
  /** The permission matrix can be edited. */
  readonly matrix: boolean;
  /** The POS section applies (role, group feature). */
  readonly posApplies: boolean;
  /** The POS permissions can be edited. */
  readonly grants: boolean;
  /** The POS preferences can be edited. */
  readonly options: boolean;
  /** Whether the current user may change a flag of a module. */
  readonly canGiveModule: (module: PermissionModule, flag: 'r' | 'w') => boolean;
  /** Whether the current user may change a POS permission. */
  readonly canGiveFlag: (flag: PosFlag) => boolean;
  /** Whether the current user may change a flag of an automatic cash device. */
  readonly canGiveAutomatic: (device: AutomaticCashDevice, key: string) => boolean;
  /** Whether the current user may switch the POS on or off. */
  readonly canEnablePos: () => boolean;
  /** Highest discount the current user may give, `null` for no limit. */
  readonly discountCap: number | null;
  /** Favorites lists of the group; `null` when they cannot be verified. */
  readonly favoriteIds: ReadonlySet<string> | null;
  /** Price lists of the group; `null` when they cannot be verified. */
  readonly priceListIds: ReadonlySet<string> | null;
}

/** Kind of a notice of an import; the dictionary has `USERS.TRANSFER.NOTICE.<CODE>`. */
export type ImportNoticeCode =
  'roleDiffers' | 'ignored' | 'dropped' | 'notGrantable' | 'matrixNotApplied' | 'posNotApplied';

/** Something the user must know about an import. */
export interface ImportNotice {
  readonly code: ImportNoticeCode;
  /** The things concerned, already shortened for display. */
  readonly items: readonly string[];
}

/** Why a file was refused as a whole. */
export type ImportFailure = 'tooLarge' | 'notJson' | 'notPermissions' | 'version';

/** Outcome of reading a permission file. */
export type ImportResult =
  | { readonly ok: false; readonly failure: ImportFailure }
  | {
      readonly ok: true;
      readonly permissions: PermissionMatrix;
      readonly pos: PosModel;
      readonly notices: readonly ImportNotice[];
      /** Number of values of the form the file changes. */
      readonly changed: number;
    };

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (source: Plain, key: string): unknown =>
  Object.hasOwn(source, key) ? source[key] : undefined;

function shown(items: string[]): string[] {
  const cut = items.slice(0, MAX_SHOWN_ITEMS).map((item) => item.slice(0, MAX_ITEM_LENGTH));
  return items.length > MAX_SHOWN_ITEMS ? [...cut, `+${items.length - MAX_SHOWN_ITEMS}`] : cut;
}

/** A text for a percentage: numbers and numeric text are accepted, `null` and `''` mean no value. */
function percentText(value: unknown): string | null {
  if (value === null) {
    return '';
  }
  const text = typeof value === 'number' ? String(value) : value;
  return typeof text === 'string' && percentIssue(text) === undefined ? text.trim() : null;
}

/**
 * Reads a permission file and returns the values to put in the form. Nothing is trusted: the text
 * must be JSON of the right format and version, only the known keys count (the others are listed
 * as ignored), each value must have the type of the model, references to lists of the group that
 * do not exist in the current group are dropped, and what the current user may not give is left
 * as it is. Parts the form cannot edit are not applied. The server validates again on save.
 *
 * @param text Content of the file.
 * @param current Values of the form now: what the file does not say stays as it is.
 * @param context What the form lets the file change.
 */
export function importPermissions(
  text: string,
  current: Pick<UserFormModel, 'permissions' | 'pos'>,
  context: ImportContext,
): ImportResult {
  if (text.length > MAX_PERMISSIONS_FILE_BYTES) {
    return { ok: false, failure: 'tooLarge' };
  }
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    // Not JSON: the user is told the file is not a valid one.
    return { ok: false, failure: 'notJson' };
  }
  if (!isPlain(root) || own(root, 'format') !== USER_PERMISSIONS_FORMAT) {
    return { ok: false, failure: 'notPermissions' };
  }
  if (own(root, 'version') !== USER_PERMISSIONS_VERSION) {
    return { ok: false, failure: 'version' };
  }

  const permissions = structuredClone(current.permissions);
  const pos = structuredClone(current.pos);
  const ignored: string[] = [];
  const dropped: string[] = [];
  const notGrantable: string[] = [];
  const notices: ImportNotice[] = [];
  let changed = 0;

  /** Sets a value if it is different, counting the change. */
  const put = <T>(target: T, key: keyof T, value: T[keyof T]): void => {
    if (JSON.stringify(target[key]) !== JSON.stringify(value)) {
      target[key] = value;
      changed += 1;
    }
  };
  const unknownKeys = (source: Plain, known: readonly string[], path: string): void => {
    for (const key of Object.keys(source)) {
      if (!known.includes(key)) {
        ignored.push(`${path}${key}`);
      }
    }
  };
  /** A boolean of the file, or `undefined` (a value of another type is listed as ignored). */
  const flagOf = (source: Plain, key: string, path: string): boolean | undefined => {
    const value = own(source, key);
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== 'boolean') {
      ignored.push(`${path}${key}`);
      return undefined;
    }
    return value;
  };
  /** The object under a key, or `undefined` (a value that is not an object is listed as ignored). */
  const sectionOf = (source: Plain, key: string, path: string): Plain | undefined => {
    const value = own(source, key);
    if (value === undefined) {
      return undefined;
    }
    if (!isPlain(value)) {
      ignored.push(`${path}${key}`);
      return undefined;
    }
    return value;
  };

  unknownKeys(root, ROOT_KEYS, '');
  const role = own(root, 'role');
  if (role !== undefined && (typeof role !== 'string' || role !== context.role)) {
    notices.push({
      code: 'roleDiffers',
      items: shown([typeof role === 'string' ? role : '?', context.role]),
    });
  }

  // The permission matrix.
  const matrixFile = sectionOf(root, 'permissions', '');
  if (matrixFile !== undefined && !context.matrix) {
    notices.push({ code: 'matrixNotApplied', items: [] });
  } else if (matrixFile !== undefined) {
    unknownKeys(matrixFile, ['modules', 'canManagePermissions'], 'permissions.');
    const modules = sectionOf(matrixFile, 'modules', 'permissions.');
    if (modules !== undefined) {
      unknownKeys(modules, PERMISSION_MODULES, 'permissions.modules.');
      for (const module of PERMISSION_MODULES) {
        const flags = sectionOf(modules, module, 'permissions.modules.');
        if (flags === undefined) {
          continue;
        }
        unknownKeys(
          flags,
          module === 'logs' ? ['r'] : ['r', 'w'],
          `permissions.modules.${module}.`,
        );
        for (const flag of module === 'logs' ? (['r'] as const) : (['r', 'w'] as const)) {
          const value = flagOf(flags, flag, `permissions.modules.${module}.`);
          if (value === undefined || value === permissions.modules[module][flag]) {
            continue;
          }
          if (context.canGiveModule(module, flag)) {
            put(permissions.modules[module], flag, value);
          } else {
            notGrantable.push(`${module}.${flag}`);
          }
        }
      }
    }
    const manage = flagOf(matrixFile, 'canManagePermissions', 'permissions.');
    if (manage !== undefined) {
      put(permissions, 'canManagePermissions', manage);
    }
  }

  // The POS data.
  const posFile = sectionOf(root, 'pos', '');
  if (posFile !== undefined && !context.posApplies) {
    notices.push({ code: 'posNotApplied', items: [] });
  } else if (posFile !== undefined) {
    unknownKeys(posFile, ['enabled', 'grants', 'options'], 'pos.');
    const enabled = flagOf(posFile, 'enabled', 'pos.');
    if (enabled !== undefined && enabled !== pos.enabled) {
      if (context.grants && context.canEnablePos()) {
        put(pos, 'enabled', enabled);
      } else {
        notGrantable.push('pos.enabled');
      }
    }
    const grants = sectionOf(posFile, 'grants', 'pos.');
    if (grants !== undefined) {
      importGrants(grants);
    }
    const options = sectionOf(posFile, 'options', 'pos.');
    if (options !== undefined) {
      importOptions(options);
    }
  }

  function importGrants(grants: Plain): void {
    const path = 'pos.grants.';
    unknownKeys(
      grants,
      [...POS_FLAGS, 'discountMaxPercentage', 'servicePercentage', 'automaticCash'],
      path,
    );
    if (!context.grants) {
      if (Object.keys(grants).length > 0) {
        notices.push({ code: 'posNotApplied', items: [] });
      }
      return;
    }
    for (const flag of POS_FLAGS) {
      const value = flagOf(grants, flag, path);
      if (value === undefined || value === pos.grants[flag]) {
        continue;
      }
      if (context.canGiveFlag(flag)) {
        put(pos.grants, flag, value);
      } else {
        notGrantable.push(`grants.${flag}`);
      }
    }
    for (const field of ['discountMaxPercentage', 'servicePercentage'] as const) {
      if (!Object.hasOwn(grants, field)) {
        continue;
      }
      const value = percentText(grants[field]);
      if (value === null) {
        ignored.push(`${path}${field}`);
      } else if (
        field === 'discountMaxPercentage' &&
        context.discountCap !== null &&
        value !== pos.grants[field] &&
        (value === '' || Number(value) > context.discountCap)
      ) {
        notGrantable.push(`grants.${field}`);
      } else {
        put(pos.grants, field, value);
      }
    }
    const automatic = sectionOf(grants, 'automaticCash', path);
    if (automatic === undefined) {
      return;
    }
    unknownKeys(automatic, AUTOMATIC_CASH_DEVICES, `${path}automaticCash.`);
    for (const device of AUTOMATIC_CASH_DEVICES) {
      const keys = sectionOf(automatic, device, `${path}automaticCash.`);
      if (keys === undefined) {
        continue;
      }
      unknownKeys(keys, AUTOMATIC_CASH[device], `${path}automaticCash.${device}.`);
      for (const key of AUTOMATIC_CASH[device]) {
        const value = flagOf(keys, key, `${path}automaticCash.${device}.`);
        const stored = (pos.grants.automaticCash[device] as Record<string, boolean>)[key];
        if (value === undefined || value === stored) {
          continue;
        }
        if (context.canGiveAutomatic(device, key)) {
          put(pos.grants.automaticCash[device] as Record<string, boolean>, key, value);
        } else {
          notGrantable.push(`automaticCash.${device}.${key}`);
        }
      }
    }
  }

  function importOptions(options: Plain): void {
    const path = 'pos.options.';
    unknownKeys(
      options,
      [
        ...POS_BOOLEAN_OPTIONS,
        ...POS_CHOICE_NAMES,
        'favoritesId',
        'quickDiscount',
        'defaultPriceListId',
        'priceLists',
      ],
      path,
    );
    if (!context.options) {
      if (Object.keys(options).length > 0) {
        notices.push({ code: 'posNotApplied', items: [] });
      }
      return;
    }
    for (const name of POS_BOOLEAN_OPTIONS) {
      const value = flagOf(options, name, path);
      if (value !== undefined) {
        put(pos.options, name, value);
      }
    }
    for (const name of POS_CHOICE_NAMES) {
      if (!Object.hasOwn(options, name)) {
        continue;
      }
      const value = options[name];
      const choice = typeof value === 'number' ? String(value) : value;
      if (typeof choice === 'string' && (POS_CHOICES[name] as readonly string[]).includes(choice)) {
        put(pos.options, name, choice);
      } else {
        ignored.push(`${path}${name}`);
      }
    }
    if (Object.hasOwn(options, 'quickDiscount')) {
      const value = percentText(options['quickDiscount']);
      if (value === null) {
        ignored.push(`${path}quickDiscount`);
      } else {
        put(pos.options, 'quickDiscount', value);
      }
    }
    importReferences(options);
  }

  /** The references to lists of the group: the ones that do not exist here are dropped. */
  function importReferences(options: Plain): void {
    const path = 'pos.options.';
    const exists = (ids: ReadonlySet<string> | null, id: string): boolean =>
      ids !== null && ids.has(id);
    for (const [name, ids] of [
      ['favoritesId', context.favoriteIds],
      ['defaultPriceListId', context.priceListIds],
    ] as const) {
      if (!Object.hasOwn(options, name)) {
        continue;
      }
      const value = options[name];
      if (value !== null && typeof value !== 'string') {
        ignored.push(`${path}${name}`);
      } else if (value === null || value === '') {
        put(pos.options, name, '');
      } else if (exists(ids, value)) {
        put(pos.options, name, value);
      } else {
        put(pos.options, name, '');
        dropped.push(name);
      }
    }
    if (!Object.hasOwn(options, 'priceLists')) {
      return;
    }
    const lists = options['priceLists'];
    if (!Array.isArray(lists)) {
      ignored.push(`${path}priceLists`);
      return;
    }
    const kept: PosPriceList[] = [];
    for (const item of lists.slice(0, MAX_PRICE_LISTS)) {
      const id = isPlain(item) ? own(item, 'priceListId') : undefined;
      if (!isPlain(item) || typeof id !== 'string') {
        ignored.push(`${path}priceLists`);
      } else if (!exists(context.priceListIds, id)) {
        dropped.push(`priceLists ${id}`);
      } else if (!kept.some((list) => list.priceListId === id)) {
        kept.push({
          priceListId: id,
          enabled: own(item, 'enabled') !== false,
          isDefault: own(item, 'isDefault') === true && !kept.some((list) => list.isDefault),
        });
      }
    }
    if (lists.length > MAX_PRICE_LISTS) {
      ignored.push(`${path}priceLists (${lists.length - MAX_PRICE_LISTS})`);
    }
    put(pos.options, 'priceLists', kept);
  }

  if (ignored.length > 0) {
    notices.push({ code: 'ignored', items: shown(ignored) });
  }
  if (dropped.length > 0) {
    notices.push({ code: 'dropped', items: shown(dropped) });
  }
  if (notGrantable.length > 0) {
    notices.push({ code: 'notGrantable', items: shown(notGrantable) });
  }
  return { ok: true, permissions, pos, notices, changed };
}
