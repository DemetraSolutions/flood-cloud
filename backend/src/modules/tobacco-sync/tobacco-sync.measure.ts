import type { ContainerChange } from '../groups/catalogs/catalog.ts';
import { isRecord } from '../groups/catalogs/kit.ts';
import { MAX_MEASURE_UNITS, measureUnits } from '../groups/catalogs/measure-units.ts';
import type { MeasureUnit } from '../groups/catalogs/measure-units.ts';
import type { MeasurePlan } from './tobacco-sync.plan.ts';

/** The value of the unit the tobaccos are loaded in (kilograms). */
export const LOAD_UNIT = 'kg';

/** The value of the unit the tobaccos are sold in (pieces). */
export const DOWNLOAD_UNIT = 'pz';

/** What the synchronization does with the measure units of a group. */
export interface MeasureUnitsPlan {
  /** The units the products are given. */
  readonly measure: MeasurePlan;
  /** The units to add to the group, as the catalog creates them (empty when the group has both). */
  readonly created: readonly MeasureUnit[];
  /** The write of the container (empty when nothing is added). */
  readonly changes: readonly ContainerChange[];
  /** `true` when adding the missing units would exceed {@link MAX_MEASURE_UNITS}: nothing can be planned. */
  readonly full: boolean;
}

/**
 * Works out which measure units the products of a synchronization are given and which ones the group has to be given, without writing. A unit is the one of the group whose value equals the wanted one
 * ({@link LOAD_UNIT}, {@link DOWNLOAD_UNIT}) ignoring case and surrounding blanks, and the products take its value as stored; a missing one is created with the rules of the measure units catalog, as a manual
 * creation does (the same generated id and the same container written).
 *
 * @param stored The stored `measureUnits` container of the group (`undefined` when it has none).
 * @param newId Generator of the ids of new units.
 * @returns The plan; when the group is already at the limit and a unit is missing, `full` and no change.
 */
export function planMeasureUnits(stored: unknown, newId: () => string): MeasureUnitsPlan {
  const state = { raw: (): unknown => stored, newId };
  const existing = measureUnits.list(state, []);
  const wanted = (value: string): MeasureUnit | undefined => existing.find((unit) => unit.value.trim().toLowerCase() === value);
  const load = wanted(LOAD_UNIT);
  const download = wanted(DOWNLOAD_UNIT);
  const missing = [...(load === undefined ? [LOAD_UNIT] : []), ...(download === undefined ? [DOWNLOAD_UNIT] : [])];
  const count = isRecord(stored) ? Object.keys(stored).length : 0;
  if (count + missing.length > MAX_MEASURE_UNITS) {
    return { measure: { load: LOAD_UNIT, download: DOWNLOAD_UNIT, inserted: 0 }, created: [], changes: [], full: true };
  }
  let container: unknown = stored;
  const created: MeasureUnit[] = [];
  for (const value of missing) {
    const outcome = measureUnits.create({ value }, { raw: () => container, newId });
    container = outcome.changes[0]!.next;
    created.push(outcome.after!);
  }
  return {
    measure: { load: load?.value ?? LOAD_UNIT, download: download?.value ?? DOWNLOAD_UNIT, inserted: created.length },
    created,
    changes: created.length === 0 ? [] : [{ path: measureUnits.path, kind: 'map', old: stored, next: container }],
    full: false,
  };
}
