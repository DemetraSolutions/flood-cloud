import type { StockTrackingGuard } from '../../src/modules/groups/groups.stock-tracking.ts';

/** A guard of the stock tracking for the tests that never switch it: it finds nothing in the way (no place without a key, no tracked product). */
export const idleStockTracking: StockTrackingGuard = {
  placesWithoutKey: () => Promise.resolve({ placeIds: [], tooMany: false }),
  hasTrackedProducts: () => Promise.resolve(false),
  ensureIndexes: () => undefined,
};
