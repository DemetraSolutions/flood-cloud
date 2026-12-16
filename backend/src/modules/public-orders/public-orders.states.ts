/**
 * The life of an order that came from the public API (`doc/Tasks.md` §9-duovicies.7): the kinds of order, the states, who may move an order from one state to another, and the one table every part of the backend reads (the store, the
 * integrator, the filters of the lists). Nothing else decides a transition.
 */

/** The kinds of order the public API receives: a delivery, a take-away and an order from a table of the place. */
export const PUBLIC_ORDER_TYPES = Object.freeze(['delivery', 'pickup', 'table'] as const);

/** A kind of order. */
export type PublicOrderType = (typeof PUBLIC_ORDER_TYPES)[number];

/** The states of an order, in the order of its life. */
export const PUBLIC_ORDER_STATUSES = Object.freeze(['pending', 'accepted', 'rejected', 'preparing', 'ready', 'outForDelivery', 'completed', 'canceled'] as const);

/** A state of an order. */
export type PublicOrderStatus = (typeof PUBLIC_ORDER_STATUSES)[number];

/** The states no order leaves: its life is over. */
export const FINAL_STATUSES: readonly PublicOrderStatus[] = Object.freeze(['rejected', 'completed', 'canceled'] as const);

/** The states an order is still in the hands of the store or of the integrator (every one that is not final). */
export const OPEN_STATUSES: readonly PublicOrderStatus[] = Object.freeze(PUBLIC_ORDER_STATUSES.filter((status) => !FINAL_STATUSES.includes(status)));

/** The states the store may put an order in (`pending` is where an order starts, never a target). */
export const STORE_TARGET_STATUSES = Object.freeze(['accepted', 'rejected', 'preparing', 'ready', 'outForDelivery', 'completed', 'canceled'] as const);

/** Who moves an order: the integrator that created it (through the public API) or the store (through its own server). */
export type PublicOrderActor = 'integrator' | 'store';

/** How an order moves forward, never to `canceled` (that is judged apart): from a state, the states the store may go to. */
const FORWARD: Readonly<Record<PublicOrderStatus, readonly PublicOrderStatus[]>> = Object.freeze({
  pending: Object.freeze(['accepted', 'rejected'] as const),
  accepted: Object.freeze(['preparing', 'ready', 'completed'] as const),
  preparing: Object.freeze(['ready', 'completed'] as const),
  ready: Object.freeze(['outForDelivery', 'completed'] as const),
  outForDelivery: Object.freeze(['completed'] as const),
  rejected: Object.freeze([] as const),
  completed: Object.freeze([] as const),
  canceled: Object.freeze([] as const),
});

/** The states from which the integrator may cancel: it has no say once the store started to prepare. */
const INTEGRATOR_CANCELS_FROM: readonly PublicOrderStatus[] = Object.freeze(['pending', 'accepted'] as const);

/**
 * Whether an order of a kind may move from a state to another by an actor. The store goes forward along the table of the states (a delivery only goes out for delivery) and may cancel every state that is not final; the integrator may only cancel an order that
 * is `pending` or `accepted`. A move to the same state is not a transition (the callers treat it apart).
 *
 * @param from The state the order is in.
 * @param to The state it should go to.
 * @param by Who asks.
 * @param type The kind of the order.
 * @returns `true` when the move is allowed.
 */
export function canTransition(from: PublicOrderStatus, to: PublicOrderStatus, by: PublicOrderActor, type: PublicOrderType): boolean {
  if (to === 'canceled') {
    return by === 'store' ? OPEN_STATUSES.includes(from) : INTEGRATOR_CANCELS_FROM.includes(from);
  }
  if (by === 'integrator') {
    return false;
  }
  return FORWARD[from].includes(to) && (to !== 'outForDelivery' || type === 'delivery');
}

/**
 * The states an order may be in for an actor to move it to a state: the starting states of the conditional write that makes the move (a write that finds the order in another state changes nothing).
 *
 * @param to The state the order should go to.
 * @param by Who asks.
 * @param type The kind of the order.
 * @returns Every state `from` for which {@link canTransition} is `true`.
 */
export const startStatesOf = (to: PublicOrderStatus, by: PublicOrderActor, type: PublicOrderType): readonly PublicOrderStatus[] => PUBLIC_ORDER_STATUSES.filter((from) => canTransition(from, to, by, type));

/** The most entries the history of the states keeps: the last ones. */
export const STATUS_HISTORY_MAX = 20;

/** The state of an order as a text of the closed list, `null` for anything else. */
export const statusOf = (raw: unknown): PublicOrderStatus | null => PUBLIC_ORDER_STATUSES.find((status) => status === raw) ?? null;

/** The kind of an order as a text of the closed list, `null` for anything else. */
export const typeOf = (raw: unknown): PublicOrderType | null => PUBLIC_ORDER_TYPES.find((type) => type === raw) ?? null;
