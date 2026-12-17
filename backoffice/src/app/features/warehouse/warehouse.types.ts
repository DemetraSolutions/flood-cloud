import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/** The types of a warehouse movement (`doc/API.md`, "Movimenti di magazzino"): load, unload, correction, transfer, production. */
export const MOVEMENT_TYPES = ['L', 'D', 'LC', 'DC', 'LT', 'DT', 'LP', 'DP'] as const;

/** Type of a movement. */
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/** What produced a movement: a sale, a document, the user by hand, or the old system (the movement does not say). */
export const MOVEMENT_ORIGINS = ['sale', 'document', 'manual', 'legacy'] as const;

/** Origin of a movement. */
export type MovementOrigin = (typeof MOVEMENT_ORIGINS)[number];

/** Segment of the group area under which the warehouse pages live. */
export const WAREHOUSE_SEGMENT = 'warehouse';

/** The rule of a movement as the list shows it. */
export interface MovementRuleRef {
  readonly id: string | null;
  readonly name: string | null;
  readonly type: string | null;
  readonly quantity: string | null;
}

/** A movement of the list (`GET …/warehouse/movements`). */
export interface MovementRow {
  readonly id: string;
  readonly type: string | null;
  readonly date: string | null;
  readonly rule: MovementRuleRef | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly storageId: string | null;
  readonly supplierId: string | null;
  readonly customerId: string | null;
  readonly documentType: string | null;
  readonly documentNumber: string | null;
  readonly documentDate: string | null;
  readonly note: string | null;
  readonly lineCount: number;
  readonly origin: { readonly kind: MovementOrigin; readonly saleId: string | null; readonly documentId: string | null };
  readonly canceled: boolean;
  /** For a reversal, the movement it cancels. */
  readonly reversalOf: string | null;
  readonly userId: string | null;
  readonly operation: { readonly id: string | null; readonly kind: string | null } | null;
}

/** A line of a movement. */
export interface MovementLine {
  readonly product: {
    readonly id: string | null;
    readonly code: string | null;
    readonly name: string | Readonly<Record<string, string>> | null;
    readonly type: string | null;
    readonly measureLoad: string | null;
  };
  readonly barcode: string | null;
  readonly listId: string | null;
  readonly code: string | null;
  readonly name: string | null;
  readonly quantity: number | null;
  readonly price: number | null;
  readonly tax: number | null;
  readonly discount1: number | null;
  readonly discount2: number | null;
  readonly discount3: number | null;
  readonly discountedPrice: number | null;
  /** The signed quantity moved (not money). */
  readonly value: number | null;
  /** The amount of the line in the currency of the group (two decimals, never negative), `null` when the line has no price. */
  readonly amount: number | null;
  /** The lot the line moved, as it was when the line was written (only for a tracked product that moved a lot). */
  readonly lot?: { readonly id: string | null; readonly code: string | null; readonly expiry: string | null };
  /** The serial numbers the line moved (only for a product tracked by serial number). */
  readonly serials?: readonly string[];
}

/** The detail of a movement (`GET …/warehouse/movements/{id}`), with the other movements of its operation. */
export interface MovementDetail extends Omit<MovementRow, 'lineCount'> {
  readonly lines: readonly MovementLine[];
  /** The amount of the whole movement in the currency of the group (the server adds the lines up). */
  readonly totalAmount: number;
  /** Who wrote it; `name` is the name the user is shown with, `null` when the user does not exist any more. */
  readonly author: { readonly userId: string | null; readonly storeKeyId: string | null; readonly name: string | null };
  readonly insertDate: string | null;
  readonly updateDate: string | null;
  readonly cancellation: { readonly at: string | null; readonly userId: string | null; readonly reversalId: string | null } | null;
  readonly siblings?: readonly MovementRow[];
}

/** The answer of a correction, a transfer or a production. */
export interface OperationResult {
  readonly operation: { readonly id: string; readonly kind: string } | null;
  readonly movements: readonly MovementDetail[];
  /** A correction found no difference: nothing was written. */
  readonly unchanged: boolean;
}

/** A rule (causale) of the group as `GET …/warehouse/setup` shows it. */
export interface SetupRule {
  readonly id: string;
  readonly name: string;
  /** `L` (load) or `D` (unload). */
  readonly type: 'L' | 'D';
  /** Who is on the other side: the suppliers, the customers or nobody. */
  readonly counterpart: 'suppliers' | 'customers' | null;
  /** How the rule changes the stock: `+`, `-` or `=`. */
  readonly quantity: '+' | '-' | '=';
  /** Whether it is one of the rules every group has. */
  readonly default: boolean;
}

/** A storage of a point of sale as the setup shows it. */
export interface SetupStorage {
  readonly id: string;
  readonly name: string;
  /** Whether it is the storage of a cash desk. */
  readonly cash: boolean;
}

/** A point of sale of the perimeter of the user, with its company and storages. */
export interface SetupPlace {
  readonly id: string;
  readonly name: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly storages: readonly SetupStorage[];
}

/** What the warehouse pages need to be filled (`GET …/warehouse/setup`, `warehouse:read` only): the rules and the points of sale with their storages. */
export interface WarehouseSetup {
  readonly rules: readonly SetupRule[];
  readonly places: readonly SetupPlace[];
}

const TYPES: ReadonlySet<string> = new Set(MOVEMENT_TYPES);
const ORIGINS: ReadonlySet<string> = new Set(MOVEMENT_ORIGINS);
const LOAD_TYPES: ReadonlySet<string> = new Set<MovementType>(['L', 'LC', 'LT', 'LP']);

/**
 * Whether a text is a movement type.
 *
 * @param value Any text.
 */
export function isMovementType(value: string): value is MovementType {
  return TYPES.has(value);
}

/**
 * Whether a text is a movement origin.
 *
 * @param value Any text.
 */
export function isMovementOrigin(value: string): value is MovementOrigin {
  return ORIGINS.has(value);
}

/**
 * Dictionary key of the label of a type; a type the client does not know (it cannot come from the server today) reads "other".
 *
 * @param type Type of a movement.
 */
export function typeKey(type: string | null): string {
  return type !== null && isMovementType(type) ? `WAREHOUSE.TYPE.${type}` : 'WAREHOUSE.TYPE.OTHER';
}

/**
 * Tone of the badge of a type: the stock goes up (success) or down (warning); the label says the same in words.
 *
 * @param type Type of a movement.
 */
export function typeTone(type: string | null): BadgeTone {
  return type === null || !isMovementType(type) ? 'neutral' : LOAD_TYPES.has(type) ? 'success' : 'warning';
}

/**
 * Whether a type puts goods into the storage.
 *
 * @param type Type of a movement.
 */
export function isLoadType(type: string | null): boolean {
  return type !== null && LOAD_TYPES.has(type);
}

/**
 * The kind of rule (`load` or `unload`) that goes with a type, used to narrow the rules a filter offers.
 *
 * @param type Type of a movement.
 */
export function ruleTypeOf(type: MovementType): 'L' | 'D' {
  return LOAD_TYPES.has(type) ? 'L' : 'D';
}

/**
 * Dictionary key of the label of an origin.
 *
 * @param kind Origin of a movement.
 */
export function originKey(kind: MovementOrigin): string {
  return `WAREHOUSE.ORIGIN.${kind.toUpperCase()}`;
}

/**
 * The name a line of a movement shows: the one it was written with, else the one of the product (in the language, else the first).
 *
 * @param line The line.
 * @param language Language of the user, `null` while unknown.
 * @returns The name, `null` when there is none.
 */
export function lineName(line: MovementLine, language: string | null): string | null {
  if (line.name !== null) {
    return line.name;
  }
  const name = line.product.name;
  if (typeof name === 'string' || name === null) {
    return name;
  }
  return (language !== null ? name[language] : undefined) ?? Object.values(name)[0] ?? null;
}

/**
 * Path of a warehouse page of a group.
 *
 * @param groupId The group.
 * @param tail Segments after `warehouse`.
 */
export function warehouseRoute(groupId: string, ...tail: string[]): string[] {
  return ['/groups', groupId, WAREHOUSE_SEGMENT, ...tail];
}

/**
 * Whether the user can cancel a movement: a manual one, not canceled already and not itself a reversal. The server decides again (`409`).
 *
 * @param detail The movement.
 * @param canWrite Whether the user holds `warehouse:write`.
 */
export function canCancel(detail: MovementDetail, canWrite: boolean): boolean {
  return canWrite && detail.origin.kind === 'manual' && !detail.canceled && detail.reversalOf === null;
}

/** The kinds of operation the server writes (`operation.kind`), each with its own texts. */
export const OPERATION_KINDS = ['adjustment', 'transfer', 'production'] as const;

/** A kind of operation. */
export type OperationKind = (typeof OPERATION_KINDS)[number];

/**
 * The kind of operation a movement belongs to, `null` for a movement written alone (or a kind this version does not know).
 *
 * @param operation The `operation` of a movement.
 */
export function operationKindOf(operation: { readonly kind: string | null } | null | undefined): OperationKind | null {
  return OPERATION_KINDS.find((kind) => kind === operation?.kind) ?? null;
}

/**
 * The name of the rule (causale) of a movement as the user reads it. The movements of an operation carry the synthetic rule
 * of the server ("Default T", "Default C", "Default P"): the API tells they belong to an operation (`operation.kind`), so the
 * kind of operation is shown in its place; any other movement shows the name of its rule.
 *
 * @param i18n The translations.
 * @param movement The movement (only its rule and operation are read).
 * @returns The text, `null` when the movement has neither a known operation nor a named rule.
 */
export function ruleLabel(i18n: { t(key: string): string }, movement: { readonly rule: { readonly name: string | null } | null; readonly operation: { readonly kind: string | null } | null }): string | null {
  const kind = operationKindOf(movement.operation);
  return kind === null ? (movement.rule?.name ?? null) : i18n.t(`WAREHOUSE.OPERATION_RULE.${kind.toUpperCase()}`);
}
