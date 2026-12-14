import { integer, integerString, object, optional } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { STORE_EVENTS_MAX_LIMIT } from './store-events.document.ts';

/** Largest body of the confirmation of the position (`413` above it): one small number. */
export const STORE_EVENTS_POSITION_BODY_LIMIT = '1kb';

/** The query of the list of the events: the last number the store has (required, `0` for none) and the page size. */
export const storeEventsQuery = object({
  after: integerString({ min: 0 }),
  limit: optional(integerString({ min: 1, max: STORE_EVENTS_MAX_LIMIT })),
});

/** The validated query of the list of the events. */
export type StoreEventsQuery = Infer<typeof storeEventsQuery>;

/** The body of the confirmation of the position: the last number the store has saved. Any other key is refused. */
export const putPositionBody = object({ acknowledged: integer({ min: 0 }) });

/** The validated body of the confirmation of the position. */
export type PutPositionBody = Infer<typeof putPositionBody>;
