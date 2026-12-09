import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';

/** The most storages of one point of sale the setup shows. */
export const SETUP_MAX_STORAGES = 50;

/** A rule (causale) of the warehouse as the form of a movement needs it. Nothing else of the stored rule is shown. */
export interface SetupRule {
  readonly id: string;
  readonly name: string;
  /** `L` (load) or `D` (unload). */
  readonly type: 'L' | 'D';
  /** What the rule asks for: the suppliers, the customers or nothing. */
  readonly counterpart: 'suppliers' | 'customers' | null;
  /** How the rule changes the stock: `+`, `-` or `=`. */
  readonly quantity: '+' | '-' | '=';
  /** Whether it is one of the rules every group has. */
  readonly default: boolean;
}

/** A storage of a point of sale. */
export interface SetupStorage {
  readonly id: string;
  readonly name: string;
  /** Whether it is the storage of a cash desk. */
  readonly cash: boolean;
}

/** A point of sale with its company and its storages. */
export interface SetupPlace {
  readonly id: string;
  readonly name: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly storages: SetupStorage[];
}

/** What the backoffice needs to fill a movement of the warehouse. */
export interface WarehouseSetup {
  readonly rules: SetupRule[];
  readonly places: SetupPlace[];
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const isRecord = (value: unknown): value is Document => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The rules of the group the form of a movement can use: a rule with no text id or with a type other than `L` and `D` is left out, every field is read tolerantly and nothing else of the stored rule is kept.
 *
 * @param rules The stored rules of the group.
 * @returns The rules, in stored order.
 */
export function setupRulesOf(rules: readonly Readonly<Record<string, unknown>>[]): SetupRule[] {
  return rules.flatMap((rule) => {
    const id = textOf(rule['id']);
    const type = rule['type'];
    if (id === '' || (type !== 'L' && type !== 'D')) {
      return [];
    }
    const quantity = rule['quantity'];
    const counterpart = rule['counterpart'];
    return [
      {
        id,
        name: textOf(rule['name']),
        type,
        counterpart: counterpart === 'suppliers' || counterpart === 'customers' ? counterpart : null,
        quantity: quantity === '+' || quantity === '-' ? quantity : '=',
        default: rule['default'] === true,
      },
    ];
  });
}

/**
 * A point of sale as the setup shows it, or nothing for a place without a company (no movement can be written there). The storages are read tolerantly and bounded.
 *
 * @param stored The stored place (`_id`, `name`, `companyId`, `storages`).
 * @param companyNames The names of the companies, by hexadecimal id.
 * @returns The place, in an array of at most one element.
 */
export function setupPlaceOf(stored: Document, companyNames: ReadonlyMap<string, string>): SetupPlace[] {
  const companyId = stored['companyId'];
  if (!(companyId instanceof ObjectId)) {
    return [];
  }
  const storages = Array.isArray(stored['storages']) ? (stored['storages'] as unknown[]) : [];
  return [
    {
      id: (stored['_id'] as ObjectId).toHexString(),
      name: textOf(stored['name']),
      companyId: companyId.toHexString(),
      companyName: companyNames.get(companyId.toHexString()) ?? '',
      storages: storages
        .flatMap((storage) => (isRecord(storage) && storage['id'] instanceof ObjectId ? [{ id: storage['id'].toHexString(), name: textOf(storage['name']), cash: storage['cash'] === true }] : []))
        .slice(0, SETUP_MAX_STORAGES),
    },
  ];
}
