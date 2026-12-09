import { ResetJob } from '../app/features/warehouse/reset.types';

/** A reset job of a storage, running the deletion of the movements. */
export function fakeResetJob(overrides: Partial<ResetJob> = {}): ResetJob {
  return {
    id: '665f1c2e9b1d4a0012ab3801',
    placeId: '665f1c2e9b1d4a0012ab34b3',
    storageId: '665f1c2e9b1d4a0012ab3601',
    storageName: 'Cucina',
    state: 'running',
    phase: 'movements',
    cutoff: '2026-12-09T10:00:00.000Z',
    progress: { movementsDeleted: 40, movementsTotal: 100, productsProcessed: 0, productsTotal: null },
    requestedBy: '665f1c2e9b1d4a0012ab34ce',
    requestedByName: 'Mario Rossi',
    createdAt: '2026-12-09T10:00:05.000Z',
    startedAt: '2026-12-09T10:00:06.000Z',
    finishedAt: null,
    error: null,
    ...overrides,
  };
}
