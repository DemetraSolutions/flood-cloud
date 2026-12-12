/** One element of a bulk call: what the server answered for an id (`{ id, outcome, issue? }`). */
export interface BulkResult {
  readonly id: string;
  /** What was done (`trashed`, `deleted`, `canceled`, `reset`…) or `skipped`. */
  readonly outcome: string;
  /** Why an element was `skipped`. */
  readonly issue?: string;
}

/** An element the user selected: its id and the name shown in the confirmation and the summary. */
export interface BulkItem {
  readonly id: string;
  readonly label: string;
}

/**
 * The reasons the backend gives for a skipped element, in the order the summary lists them.
 * Every one has its text in `BULK.ISSUE.<NAME>` (`alreadyTrashed` is `ALREADY_TRASHED`).
 */
export const BULK_ISSUES = [
  'notFound',
  'forbidden',
  'alreadyTrashed',
  'conflict',
  'fiscal',
  'passive',
  'invoiced',
  'loaded',
  'notManual',
  'alreadyCanceled',
  'impossible',
  'referenced',
  'notAllowed',
  'notInvoiced',
  'notInvoiceable',
  'canceled',
  'alreadyInvoiced',
  'collected',
  'noCustomer',
  'failed',
] as const;

/** A reason the backend gives for a skipped element. */
export type BulkIssue = (typeof BULK_ISSUES)[number];

/**
 * Describes one bulk action: where it goes, in how many ids a call, and the texts of the page.
 * The texts live in the dictionary under `text`: `TITLE`, `CONFIRM` (with `{count}`), `LABEL`
 * (the confirm button), `DONE` (with `{count}`) and, when `note` is set, `NOTE`.
 */
export interface BulkActionConfig {
  /** URL of the bulk route. */
  readonly url: string;
  /** Most ids the server takes in one call: more are sent in several calls, in blocks. */
  readonly limit: number;
  /** Dictionary prefix of the texts of the action. */
  readonly text: string;
  /** The outcome of an element that was done (`trashed`, `deleted`, `canceled`, `reset`). */
  readonly okOutcome: string;
  /** The confirmation has a note under the question (what is left out, what happens). */
  readonly note?: boolean;
}
