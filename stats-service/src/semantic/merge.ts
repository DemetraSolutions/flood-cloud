import type { Document } from 'mongodb';
import { HttpError } from '../http/errors.ts';
import { dimensionOf, extraFieldsOf, isDistinct, measureOf } from './catalog.ts';
import type { DimensionName, MeasureName } from './catalog.ts';
import { OTHERS, accumulatorsOf } from './compile.ts';
import type { CompiledQuery, DerivedFrom } from './compile.ts';
import { round2 } from './expressions.ts';
import type { Expr } from './expressions.ts';
import { ZERO, add, compare as compareDecimals, divide, fromValue, roundHalfAwayFromZero, subtract, toNumber } from './decimal.ts';
import type { Decimal } from './decimal.ts';

/** Most distinct group keys all the queries of one request may hold together while the slices of the period are added up. */
export const MAX_GROUPS = 200_000;

/** The message of the refusal when {@link MAX_GROUPS} is passed. */
export const TOO_MANY_GROUPS = 'Too many rows: reduce the period or the filters';

/** Most elements the distinct sets of all the keys of one request may hold together (each key counts its own copy of an element held by another key). */
export const MAX_DISTINCT_ELEMENTS = 500_000;

/** The message of the refusal when {@link MAX_DISTINCT_ELEMENTS} is passed. */
export const TOO_MANY_DISTINCT = 'Too many distinct values: reduce the period or the filters';

/** Units an element of a distinct set costs: a 24-character text and its slot in the set are about 100 bytes, two units of {@link UNIT_BYTES}. */
export const ELEMENT_UNITS = 2;

/** Extra units a key costs for each distinct set it holds (the empty set itself, besides its elements). */
export const SET_UNITS = 3;

/** Memory units of the whole process: one unit is about {@link UNIT_BYTES} bytes of merged groups. */
export const PROCESS_UNITS = 2_000_000;

/** Bytes one memory unit stands for. */
export const UNIT_BYTES = 64;

/** Units a key costs besides one per accumulator (the entry, its key text, its id and label arrays, its map slot): measured at about 360 bytes plus 52 per accumulator (416 bytes for 1, 1756 for 26). */
export const KEY_UNITS = 6;

/** Longest a loop runs before it lets the event loop go (timers, the heartbeat of the streams, other requests). */
export const YIELD_EVERY = 5000;

/** Lets the event loop run: timers and I/O are served before the next group is looked at. */
export function yieldToLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * The memory of the merged groups of ALL the requests a process runs at the same time, in units (a key costs {@link KEY_UNITS} plus one per accumulator,
 * so a query of 30 measures weighs more than one of 1). A request takes units as its merges grow and gives everything back when it ends, however it ends.
 *
 * A request that finds the memory taken by others WAITS for a release (it is not failed). Waiting while holding memory could deadlock two requests
 * that wait for each other, so the rule is: the OLDEST registered request never waits; it takes what it needs even above the capacity (its own limits
 * still apply: it can never hold more than `capacity` units alone). Every other request takes units only while the total stays within the capacity, else waits.
 * Argument: the oldest request is never blocked by memory, so it always finishes (or fails or is aborted) and releases everything; the next oldest then
 * becomes the oldest and is never blocked either. Hence every request is the oldest after finitely many releases: nobody waits forever, whatever the others
 * hold. The memory is bounded: the requests that are not the oldest stay within `capacity` together with what the oldest holds when they take it, and the
 * oldest holds at most `capacity` alone, so the total never passes twice the capacity.
 */
export class ProcessBudget {
  readonly capacity: number;
  #used = 0;
  readonly #registered = new Set<GroupBudget>();
  readonly #waiters = new Set<() => void>();

  /** @param capacity Units the process may hold ({@link PROCESS_UNITS} by default). */
  constructor(capacity: number = PROCESS_UNITS) {
    this.capacity = capacity;
  }

  /** Units taken now. */
  get used(): number {
    return this.#used;
  }

  /** Registers a request: the first one registered is the oldest. */
  register(budget: GroupBudget): void {
    this.#registered.add(budget);
  }

  /** Whether the request is the oldest of those running. */
  isOldest(budget: GroupBudget): boolean {
    return this.#registered.values().next().value === budget;
  }

  /** Whether all the units are taken. */
  get saturated(): boolean {
    return this.#used >= this.capacity;
  }

  /**
   * Takes units for a request: always for the oldest, else only while the total stays within the capacity.
   *
   * @param budget The request.
   * @param units Units wanted.
   * @returns Whether they were taken.
   */
  take(budget: GroupBudget, units: number): boolean {
    if (this.isOldest(budget) || this.#used + units <= this.capacity) {
      this.#used += units;
      return true;
    }
    return false;
  }

  /**
   * Gives units back and wakes the requests that wait (they look again).
   *
   * @param budget The request, which stops being registered when it has nothing to give back any more.
   * @param units Units given back.
   */
  release(budget: GroupBudget, units: number): void {
    this.#used -= units;
    this.#registered.delete(budget);
    for (const wake of [...this.#waiters]) {
      wake();
    }
  }

  /**
   * Waits for the next release.
   *
   * @param signal Stops the wait (the client left or the time of the request ran out): the promise rejects with its reason.
   */
  released(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const wake = (): void => {
        this.#waiters.delete(wake);
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = (): void => {
        this.#waiters.delete(wake);
        reject(signal.reason);
      };
      this.#waiters.add(wake);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

/** The group keys of a request, shared by the merges of its queries, and what it holds of the process budget. */
export interface GroupBudget {
  /** Distinct keys held. */
  count: number;
  /** Most distinct keys the request may hold. */
  readonly max: number;
  /** Elements held by the distinct sets of every key. */
  elements: number;
  /** Most elements the request may hold. */
  readonly maxElements: number;
  /** Units taken in the process budget. */
  units: number;
  readonly pool: ProcessBudget;
  /** Ends the waits of the request. */
  readonly signal: AbortSignal;
}

/**
 * Creates the budget of group keys of one request and registers it in the process budget (the order of the creation is the age of the requests).
 *
 * @param max Most distinct keys over all the queries.
 * @param pool The budget of the process the request takes its units from.
 * @param signal Ends the waits for memory.
 * @param maxElements Most elements of distinct sets over all the queries.
 * @returns A budget with nothing used.
 */
export function createBudget(max: number = MAX_GROUPS, pool: ProcessBudget = new ProcessBudget(), signal: AbortSignal = new AbortController().signal, maxElements: number = MAX_DISTINCT_ELEMENTS): GroupBudget {
  const budget: GroupBudget = { count: 0, max, elements: 0, maxElements, units: 0, pool, signal };
  pool.register(budget);
  return budget;
}

/**
 * Refuses a request that starts when all the memory of the process is taken and an older request is running: nothing was done yet, so it can retry shortly.
 *
 * @param budget The budget of the request.
 * @throws {HttpError} `503 BUSY` with `Retry-After`.
 */
export function admit(budget: GroupBudget): void {
  if (budget.pool.saturated && !budget.pool.isOldest(budget)) {
    throw new HttpError(503, 'BUSY', 'The service is busy, retry shortly', undefined, { 'Retry-After': '1' });
  }
}

/**
 * Takes the units of a charge: at once when the process has them, else it waits for releases until it does.
 *
 * @param budget The budget of the request.
 * @param cost Units wanted.
 * @returns Nothing when the units were taken at once, else a promise that settles when they are (it rejects with the reason of the signal if the request is aborted while waiting).
 */
function takeUnits(budget: GroupBudget, cost: number): Promise<void> | undefined {
  if (budget.pool.take(budget, cost)) {
    budget.units += cost;
    return undefined;
  }
  return (async () => {
    while (!budget.pool.take(budget, cost)) {
      await budget.pool.released(budget.signal);
    }
    budget.units += cost;
  })();
}

/**
 * Accounts for one more distinct key. When the process has no memory left for a request that has already started, it waits for a release instead of failing.
 *
 * @param budget The budget of the request.
 * @param accumulators Accumulators the key holds, counting each distinct set as {@link SET_UNITS} more.
 * @returns Nothing when the units were taken at once, else a promise that settles when they are (it rejects with the reason of the signal if the request is aborted while waiting).
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when the request alone passes its keys or the whole capacity of the process.
 */
export function chargeKey(budget: GroupBudget, accumulators: number): Promise<void> | undefined {
  const cost = KEY_UNITS + accumulators;
  budget.count += 1;
  if (budget.count > budget.max || budget.units + cost > budget.pool.capacity) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', TOO_MANY_GROUPS);
  }
  return takeUnits(budget, cost);
}

/**
 * Accounts for the memory of a union of distinct sets built when a merge finishes ({@link ELEMENT_UNITS} units per element, not counted as elements of the request):
 * the same wait and the same process budget.
 *
 * @param budget The budget of the request.
 * @param elements Elements about to be held by the union (never zero).
 * @returns Nothing when the units were taken at once, else a promise that settles when they are.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when the request alone passes the whole capacity of the process.
 */
export function chargeUnion(budget: GroupBudget, elements: number): Promise<void> | undefined {
  const cost = elements * ELEMENT_UNITS;
  if (budget.units + cost > budget.pool.capacity) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', TOO_MANY_DISTINCT);
  }
  return takeUnits(budget, cost);
}

/**
 * Accounts for new elements of the distinct sets ({@link ELEMENT_UNITS} units each) like {@link chargeKey} does for a key: the same wait, the same process budget.
 *
 * @param budget The budget of the request.
 * @param elements Elements about to be held (never zero).
 * @returns Nothing when the units were taken at once, else a promise that settles when they are.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when the request alone passes its elements or the whole capacity of the process.
 */
export function chargeElements(budget: GroupBudget, elements: number): Promise<void> | undefined {
  const cost = elements * ELEMENT_UNITS;
  budget.elements += elements;
  if (budget.elements > budget.maxElements || budget.units + cost > budget.pool.capacity) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', TOO_MANY_DISTINCT);
  }
  return takeUnits(budget, cost);
}

/**
 * Gives back everything the request took and unregisters it (safe to call again).
 *
 * @param budget The budget of the request.
 */
export function releaseBudget(budget: GroupBudget): void {
  budget.pool.release(budget, budget.units);
  budget.units = 0;
}

/**
 * Evaluates, on exact decimals, the aggregation expressions that the catalog writes for a measure (`finalize` wrapped in `round2`): a closed subset
 * of operators (`$add`, `$subtract`, `$divide`, `$eq`, `$cond`, `$round`), numbers, booleans and `$<accumulator>` references. Anything else
 * is a programming error: a new operator in the catalog must be taught here (a test evaluates every measure of the catalog). The `$round` of the catalog
 * is never run by the database: here it rounds HALF AWAY FROM ZERO (commercial rounding, 2.675 gives 2.68).
 *
 * @param expression The expression.
 * @param read Value of an accumulator by name.
 * @returns The number (or the boolean of an `$eq`).
 * @throws {Error} For an operator or a shape outside the subset.
 */
export function evaluate(expression: Expr, read: (name: string) => Decimal): Decimal | boolean {
  if (typeof expression === 'number') {
    return fromValue(expression);
  }
  if (typeof expression === 'boolean') {
    return expression;
  }
  if (typeof expression === 'string' && expression.startsWith('$')) {
    return read(expression.slice(1));
  }
  const entries = typeof expression === 'object' && expression !== null && !Array.isArray(expression) ? Object.entries(expression as Document) : [];
  const [entry] = entries;
  if (entries.length !== 1 || entry === undefined || !Array.isArray(entry[1])) {
    throw new Error('Unsupported finalize expression');
  }
  const [operator, operands] = entry as [string, Expr[]];
  const number = (position: number): Decimal => evaluate(operands[position] as Expr, read) as Decimal;
  switch (operator) {
    case '$add':
      return operands.reduce<Decimal>((sum, _, position) => add(sum, number(position)), ZERO);
    case '$subtract':
      return subtract(number(0), number(1));
    case '$divide':
      return divide(number(0), number(1));
    case '$eq':
      return compareDecimals(number(0), number(1)) === 0;
    case '$cond':
      return evaluate(operands[0] as Expr, read) ? evaluate(operands[1] as Expr, read) : evaluate(operands[2] as Expr, read);
    case '$round':
      return roundHalfAwayFromZero(number(0), toNumber(number(1)));
    default:
      throw new Error('Unsupported finalize operator');
  }
}

/** Compares two texts as MongoDB does without a collation: by the bytes of their UTF-8, i.e. by code point (UTF-16 surrogates sort after every other unit). */
function compareText(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  for (let position = 0; position < length; position += 1) {
    const x = a.charCodeAt(position);
    const y = b.charCodeAt(position);
    if (x !== y) {
      const surrogateX = x >= 0xd800 && x <= 0xdfff;
      const surrogateY = y >= 0xd800 && y <= 0xdfff;
      if (surrogateX !== surrogateY) {
        return surrogateX ? 1 : -1;
      }
      return x < y ? -1 : 1;
    }
  }
  return Math.sign(a.length - b.length);
}

/** The place of a value in the BSON comparison order of the types a group key holds: null, numbers, texts, booleans. */
function rank(value: unknown): number {
  return value === null ? 1 : typeof value === 'number' ? 2 : typeof value === 'string' ? 3 : typeof value === 'boolean' ? 4 : 5;
}

/**
 * Compares two values of a group key in the order MongoDB sorts them (null, then numbers, then texts, then booleans).
 *
 * @param a A key value.
 * @param b Another key value.
 * @returns A negative, zero or positive number.
 */
export function compareValues(a: unknown, b: unknown): number {
  const ranks = rank(a) - rank(b);
  if (ranks !== 0) {
    return ranks;
  }
  if (typeof a === 'number') {
    return a < (b as number) ? -1 : a > (b as number) ? 1 : 0;
  }
  if (typeof a === 'string') {
    return compareText(a, b as string);
  }
  if (typeof a === 'boolean') {
    return Number(a) - Number(b as boolean);
  }
  return compareText(String(a), String(b));
}

/**
 * The groups of a derived query: the groups of its source with the key changed as the derivation says (the fields dropped, the company of the place added).
 * Groups that end up with the same key are added up by the merge that receives them.
 *
 * @param groups The groups of the source query ({@link QueryMerge.groups}).
 * @param derive How the key changes.
 * @param companyOf The company id of every place (hex text), `null` for a place without company; a place that is not in the map has none.
 * @returns The groups, in the same order.
 */
export function deriveGroups(groups: readonly Document[], derive: DerivedFrom, companyOf: ReadonlyMap<string, string | null>): Document[] {
  return groups.map((group) => {
    const key: Record<string, unknown> = { ...(group['_id'] as Record<string, unknown>) };
    if (derive.company === true) {
      key['company'] = companyOf.get(key['place'] as string) ?? null;
    }
    for (const field of derive.drop) {
      delete key[field];
    }
    return { ...group, _id: key };
  });
}

/** A group of the merge: its key, its labels and the exact sums of its accumulators. */
interface Entry {
  readonly id: readonly unknown[];
  readonly labels: Array<string | null>;
  /** The copied fields beside the key ({@link DimensionDefinition.extras}), the smallest text seen. */
  readonly extras: Array<string | null>;
  /** The sums of the additive accumulators (a distinct accumulator leaves its place at zero: its value is the size of its set). */
  readonly sums: Decimal[];
  /** The distinct sets, one per distinct accumulator of the query (in the order of {@link QueryMerge}'s slots): the union of what every slice saw for the key. */
  readonly sets: Array<Set<string>>;
  /** The value the rows are ordered by (a measure): set when the merge finishes. */
  order: Decimal;
}

/** The answer of one query before the names of the rows are added: the same shape the finalize of the server used to produce. */
export interface Branch {
  readonly rows: Document[];
  readonly totals: Document;
  readonly truncated: boolean;
}

/**
 * The raw groups of ONE query over all the slices of a period, added up exactly, and their finalization: it gives the same answer as the single
 * pass over the whole period. The slices return the additive accumulators of every group key (`$sum` of the catalog); here they are summed per key
 * (the label of a key is the first non-null one, the slices arriving in chronological order), and only when every slice has been added up:
 * the measures are computed from the sums by the `finalize` expressions of the catalog, rounded to two decimals half away from zero, ordered (the requested measure, else the first
 * time dimension ascending, else the first measure descending, the key breaking ties), cut to the limit, with the rest summed in the `__others__`
 * row and the totals taken over every group (the categories overlap: the totals count only their roots, the `__others__` row the rows themselves).
 *
 * At most one entry per distinct key is kept, and all the merges of a request together hold at most {@link MAX_GROUPS} of them.
 */
export class QueryMerge {
  readonly #query: CompiledQuery;
  readonly #budget: GroupBudget;
  readonly #accumulators: readonly string[];
  /** For each accumulator, the slot of its set in {@link Entry.sets}, `-1` for a sum. */
  readonly #slots: readonly number[];
  /** How many distinct sets a key holds. */
  readonly #sets: number;
  readonly #fields: readonly string[];
  /** For each field of the key, the position of the field inside its own dimension (0 is the value of the dimension). */
  readonly #fieldPositions: readonly number[];
  readonly #labeled: ReadonlyArray<{ readonly name: DimensionName; readonly field: string }>;
  /** The copied fields of the dimensions of the query. */
  readonly #extras: readonly string[];
  readonly #measureExpressions: ReadonlyArray<readonly [MeasureName, Expr]>;
  readonly #temporalField: number;
  readonly #categoryLevelField: number;
  readonly #entries = new Map<string, Entry>();

  /**
   * @param query The validated query.
   * @param budget The group keys the whole request may hold.
   */
  constructor(query: CompiledQuery, budget: GroupBudget) {
    this.#query = query;
    this.#budget = budget;
    this.#accumulators = accumulatorsOf(query);
    let sets = 0;
    this.#slots = this.#accumulators.map((name) => (isDistinct(name) ? sets++ : -1));
    this.#sets = sets;
    const fields: string[] = [];
    const positions: number[] = [];
    const labeled: Array<{ name: DimensionName; field: string }> = [];
    const extras: string[] = [];
    let temporalField = -1;
    for (const name of query.dimensions) {
      const definition = dimensionOf(name);
      if (definition.temporal === true && temporalField === -1) {
        temporalField = fields.length;
      }
      if (definition.label !== undefined) {
        labeled.push({ name, field: `l_${name}` });
      }
      extras.push(...extraFieldsOf(name));
      // the field names do not depend on the context of the dimensions
      Object.keys(definition.fields({ lang: '', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } })).forEach((field, position) => {
        fields.push(field);
        positions.push(position);
      });
    }
    this.#fields = fields;
    this.#fieldPositions = positions;
    this.#labeled = labeled;
    this.#extras = extras;
    this.#temporalField = temporalField;
    this.#categoryLevelField = fields.indexOf('categoryLevel');
    this.#measureExpressions = query.measures.map((measure) => [measure, round2(measureOf(measure).finalize((name) => `$${name}`))]);
  }

  /** The number of distinct keys held. */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * Adds the raw groups of one slice.
   *
   * @param groups The documents of the branch of the query: `{ _id, l_<dimension>?, a_<accumulator> }`.
   * @throws {HttpError} `503 STATS_TOO_HEAVY` when the request would hold more than its budget of keys, never BUSY: a request that has started waits for memory.
   */
  async add(groups: readonly Document[]): Promise<void> {
    let seen = 0;
    for (const group of groups) {
      seen += 1;
      if (seen % YIELD_EVERY === 0) {
        await yieldToLoop();
      }
      const key = group['_id'] as Record<string, unknown>;
      const id = this.#fields.map((field) => key[field]);
      const text = JSON.stringify(id);
      let entry = this.#entries.get(text);
      if (entry === undefined) {
        const waiting = chargeKey(this.#budget, this.#accumulators.length + SET_UNITS * this.#sets);
        if (waiting !== undefined) {
          await waiting;
        }
        entry = { id, labels: this.#labeled.map(() => null), extras: this.#extras.map(() => null), sums: this.#accumulators.map(() => ZERO), sets: Array.from({ length: this.#sets }, () => new Set<string>()), order: ZERO };
        this.#entries.set(text, entry);
      }
      this.#labeled.forEach(({ field }, position) => {
        const label = group[field];
        if (entry.labels[position] === null && typeof label === 'string') {
          entry.labels[position] = label;
        }
      });
      this.#extras.forEach((field, position) => {
        const value = group[`x_${field}`];
        const current = entry.extras[position] as string | null;
        if (typeof value === 'string' && (current === null || compareText(value, current) < 0)) {
          entry.extras[position] = value;
        }
      });
      // The elements this slice brings that the key does not hold yet are paid for first (a request that waits for memory has not grown), then added.
      const fresh = this.#accumulators.map((name, position) => {
        const slot = this.#slots[position] as number;
        if (slot === -1) {
          entry.sums[position] = add(entry.sums[position] as Decimal, fromValue(group[`a_${name}`]));
          return [];
        }
        const held = entry.sets[slot] as Set<string>;
        return [...new Set((group[`a_${name}`] as unknown[]).filter((element): element is string => typeof element === 'string' && !held.has(element)))];
      });
      const count = fresh.reduce((sum, elements) => sum + elements.length, 0);
      if (count > 0) {
        const waiting = chargeElements(this.#budget, count);
        if (waiting !== undefined) {
          await waiting;
        }
        fresh.forEach((elements, position) => {
          const slot = this.#slots[position] as number;
          for (const element of elements) {
            (entry.sets[slot] as Set<string>).add(element);
          }
        });
      }
    }
  }

  /**
   * The merged groups in the shape the slices bring them (`{ _id, l_<dimension>?, x_<field>?, a_<accumulator> }`), with every sum written as the exact decimal text it holds
   * (`-1234E-2`) and every distinct set as a list. Another merge can {@link QueryMerge.add} them (after changing their keys): this is how a query is derived from another one.
   *
   * @returns One document per distinct key held.
   */
  groups(): Document[] {
    return [...this.#entries.values()].map((entry) => ({
      _id: Object.fromEntries(this.#fields.map((field, position) => [field, entry.id[position]])),
      ...Object.fromEntries(this.#labeled.map(({ field }, position) => [field, entry.labels[position]])),
      ...Object.fromEntries(this.#extras.map((field, position) => [`x_${field}`, entry.extras[position]])),
      ...Object.fromEntries(
        this.#accumulators.map((name, position) => {
          const slot = this.#slots[position] as number;
          const sum = entry.sums[position] as Decimal;
          return [`a_${name}`, slot === -1 ? `${String(sum.m)}E${String(sum.e)}` : [...(entry.sets[slot] as Set<string>)]];
        }),
      ),
    }));
  }

  /** The measures of a query from a way to read the accumulators, rounded as the catalog says. */
  #measures(read: (name: string) => Decimal): Document {
    return Object.fromEntries(this.#measureExpressions.map(([measure, expression]) => [measure, toNumber(evaluate(expression, read) as Decimal)]));
  }

  /**
   * Finalizes the merged groups.
   *
   * Yields to the event loop every {@link YIELD_EVERY} groups, so a large merge never stops the timers (the heartbeat of a stream) of the process.
   *
   * @returns The rows (at most `limit`, then the `__others__` row when more groups existed), the totals and whether the rows were cut; `null` when no group
   * was ever added (no sale matched).
   */
  async finish(): Promise<Branch | null> {
    if (this.#entries.size === 0) {
      return null;
    }
    const { limit, sort } = this.#query;
    const names = this.#accumulators;
    const entries = [...this.#entries.values()];
    // The value of an accumulator: its sum, or the number of elements of its set.
    const readOf = (sums: readonly Decimal[], sets: readonly Set<string>[]): ((name: string) => Decimal) => (name) => {
      const position = names.indexOf(name);
      const slot = this.#slots[position] as number;
      return slot === -1 ? (sums[position] as Decimal) : fromValue((sets[slot] as Set<string>).size);
    };
    const valueOf = (entry: Entry): ((name: string) => Decimal) => readOf(entry.sums, entry.sets);
    const ids = (a: Entry, b: Entry): number => a.id.reduce<number>((result, value, position) => result || compareValues(value, b.id[position]), 0);
    // The order: the requested measure, else the first time dimension ascending, else the first measure descending; the key breaks ties.
    let compare: (a: Entry, b: Entry) => number;
    if (this.#temporalField !== -1 && sort === undefined) {
      const field = this.#temporalField;
      compare = (a, b) => compareValues(a.id[field], b.id[field]) || ids(a, b);
    } else {
      const measure = sort?.measure ?? (this.#query.measures[0] as MeasureName);
      const expression = measureOf(measure).finalize((name) => `$${name}`);
      const direction = sort === undefined ? -1 : sort.direction === 'asc' ? 1 : -1;
      compare = (a, b) => direction * compareDecimals(a.order, b.order) || ids(a, b);
      for (const [position, entry] of entries.entries()) {
        entry.order = evaluate(expression, valueOf(entry)) as Decimal;
        if (position % YIELD_EVERY === YIELD_EVERY - 1) {
          await yieldToLoop();
        }
      }
    }
    // The first `limit` rows by insertion into a short sorted list (no sort of every group, so the loop can yield).
    const top: Entry[] = [];
    for (const [position, entry] of entries.entries()) {
      if (top.length < limit || compare(entry, top[top.length - 1] as Entry) < 0) {
        let low = 0;
        let high = top.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (compare(entry, top[middle] as Entry) < 0) {
            high = middle;
          } else {
            low = middle + 1;
          }
        }
        top.splice(low, 0, entry);
        if (top.length > limit) {
          top.pop();
        }
      }
      if (position % YIELD_EVERY === YIELD_EVERY - 1) {
        await yieldToLoop();
      }
    }

    const rows: Document[] = top.map((entry) => ({
      ...Object.fromEntries(this.#fields.map((field, position) => [field, entry.id[position]])),
      ...Object.fromEntries(this.#labeled.map(({ name }, position) => [`${name}Label`, entry.labels[position]])),
      ...Object.fromEntries(this.#extras.map((field, position) => [field, entry.extras[position]])),
      ...this.#measures(valueOf(entry)),
    }));

    // Totals count the roots only when the categories overlap; the `__others__` row subtracts from the sum of every row.
    const overlapping = this.#categoryLevelField !== -1;
    // One pass over the groups: the sum of every accumulator over the roots (the totals) and over all of them (for the `__others__` row).
    // The distinct sets are not added: the totals are the UNION of the sets of the roots, the `__others__` row the union of the sets of the keys beyond the limit.
    const truncated = entries.length > limit;
    const inTop = new Set(top);
    const totalSums = names.map(() => ZERO);
    const everySums = names.map(() => ZERO);
    const roots: Entry[] = [];
    for (const [position, entry] of entries.entries()) {
      const level = entry.id[this.#categoryLevelField];
      const root = !overlapping || level === 0 || level === null;
      names.forEach((_, index) => {
        everySums[index] = add(everySums[index] as Decimal, entry.sums[index] as Decimal);
        if (root) {
          totalSums[index] = add(totalSums[index] as Decimal, entry.sums[index] as Decimal);
        }
      });
      if (root) {
        roots.push(entry);
      }
      if (position % YIELD_EVERY === YIELD_EVERY - 1) {
        await yieldToLoop();
      }
    }
    // The union of the sets of some entries. A single entry is its own union (no copy); a bigger one is charged to the budget and yields to the event loop as it grows.
    let work = 0;
    const unite = async (list: readonly Entry[]): Promise<Set<string>[]> => {
      if (list.length === 1) {
        return (list[0] as Entry).sets;
      }
      const united = Array.from({ length: this.#sets }, () => new Set<string>());
      for (const entry of list) {
        for (const [slot, set] of entry.sets.entries()) {
          const target = united[slot] as Set<string>;
          const fresh: string[] = [];
          for (const element of set) {
            if (!target.has(element)) {
              fresh.push(element);
            }
            work += 1;
            if (work % YIELD_EVERY === 0) {
              await yieldToLoop();
            }
          }
          if (fresh.length > 0) {
            const waiting = chargeUnion(this.#budget, fresh.length);
            if (waiting !== undefined) {
              await waiting;
            }
            for (const element of fresh) {
              target.add(element);
            }
          }
        }
      }
      return united;
    };
    const totalSets = this.#sets === 0 ? [] : await unite(roots);
    // the keys beyond the limit: only a truncated answer has them
    const restSets = this.#sets === 0 || !truncated ? [] : await unite(entries.filter((entry) => !inTop.has(entry)));
    const sumOf = (list: readonly Entry[], position: number): Decimal => list.reduce((sum, entry) => add(sum, entry.sums[position] as Decimal), ZERO);
    const totals = this.#measures(readOf(totalSums, totalSets));
    if (truncated) {
      const rest = names.map((_, position) => subtract(everySums[position] as Decimal, sumOf(top, position)));
      rows.push({
        ...Object.fromEntries(this.#fields.map((field, position) => [field, this.#fieldPositions[position] === 0 ? OTHERS : null])),
        ...this.#measures(readOf(rest, restSets)),
      });
    }
    return { rows, totals, truncated };
  }
}
