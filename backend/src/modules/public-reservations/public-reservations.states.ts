/**
 * The states of a table reservation as the public API names them (`doc/Tasks.md` §9-duovicies.8): the ones the document of the legacy has, with `deleted` shown as `canceled`. The stored text is the legacy's: `deleted` and, for what a provider wrote,
 * `refused` (shown as `rejected`). Nothing else decides what an integrator may do with a reservation.
 */

/** The states of a reservation as the public API shows them and as a list filters them. */
export const PUBLIC_RESERVATION_STATUSES = Object.freeze(['unconfirmed', 'confirmed', 'rejected', 'arrived', 'notArrived', 'canceled', 'ended', 'waitingCard', 'tableReady', 'onQueue', 'waitingList'] as const);

/** A state of a reservation as the public API names it. */
export type PublicReservationStatus = (typeof PUBLIC_RESERVATION_STATUSES)[number];

/** The state a reservation of the public API is created in: the store decides. */
export const CREATED_STATUS = 'unconfirmed';

/** The stored state of a reservation the integrator canceled (the legacy's word for it). */
export const CANCELED_STORED_STATUS = 'deleted';

/** The stored states no integrator moves a reservation from: the guest arrived or did not, the reservation ended, was refused or was canceled. */
export const TERMINAL_STORED_STATUSES: readonly string[] = Object.freeze(['arrived', 'ended', 'rejected', 'refused', 'deleted', 'notArrived']);

/**
 * The state of a stored reservation as the public API names it: `deleted` is `canceled`, `refused` is `rejected`, the states of the list are themselves, and anything else (a text the legacy or a provider wrote that is not known) is `null`.
 *
 * @param stored The stored `status`.
 */
export function publicStatusOf(stored: unknown): PublicReservationStatus | null {
  if (stored === CANCELED_STORED_STATUS) {
    return 'canceled';
  }
  if (stored === 'refused') {
    return 'rejected';
  }
  return PUBLIC_RESERVATION_STATUSES.find((status) => status === stored && status !== 'canceled') ?? null;
}

/**
 * The stored texts a state of the public API stands for, so a filter finds them all: `canceled` is `deleted`, `rejected` is both `rejected` and `refused`.
 *
 * @param status The state a list is filtered by.
 */
export function storedStatusesOf(status: PublicReservationStatus): string[] {
  if (status === 'canceled') {
    return [CANCELED_STORED_STATUS];
  }
  return status === 'rejected' ? ['rejected', 'refused'] : [status];
}

/**
 * Whether an integrator may no longer change a stored reservation (it is in a state that ends its life).
 *
 * @param stored The stored `status`.
 */
export const isTerminalStatus = (stored: unknown): boolean => typeof stored === 'string' && TERMINAL_STORED_STATUSES.includes(stored);
