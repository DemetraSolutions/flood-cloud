import { fakeResetJob } from '../../../testing/warehouse-reset';
import { errorKey, isActive, percentOf, phaseKey, stateKey, stateTone } from './reset.types';

describe('reset types', () => {
  it('tells an active job from a finished one', () => {
    expect(['queued', 'running'].map((state) => isActive({ state } as never))).toEqual([true, true]);
    expect(['completed', 'failed'].map((state) => isActive({ state } as never))).toEqual([false, false]);
  });

  it('names phases and states, an unknown phase reading as queued', () => {
    expect(phaseKey('stock')).toBe('WAREHOUSE.RESET.PHASE.STOCK');
    expect(phaseKey('weird')).toBe('WAREHOUSE.RESET.PHASE.QUEUED');
    expect(stateKey('failed')).toBe('WAREHOUSE.RESET.STATE.FAILED');
  });

  it('gives each state its tone', () => {
    expect(['completed', 'failed', 'running', 'queued'].map((state) => stateTone(state as never))).toEqual(['success', 'danger', 'info', 'neutral']);
  });

  it('explains a failure by its generic code', () => {
    expect(errorKey({ code: 'inventoryOpen' }, 'queued')).toBe('WAREHOUSE.RESET.ERROR_INVENTORY_OPEN');
    expect(errorKey({ code: 'featureDisabled' }, 'movements')).toBe('WAREHOUSE.RESET.ERROR_FEATURE_DISABLED');
    expect(errorKey({ code: 'placeGone' }, 'stock')).toBe('WAREHOUSE.RESET.ERROR_PLACE_GONE');
    expect(errorKey({ code: 'internal' }, 'movements')).toBe('WAREHOUSE.RESET.ERROR_INTERNAL');
    expect(errorKey({ code: 'something-new' }, 'queued')).toBe('WAREHOUSE.RESET.ERROR_INTERNAL');
  });

  it('says that a new reset completes the work when the recalculation of the stock failed', () => {
    expect(errorKey({ code: 'internal' }, 'stock')).toBe('WAREHOUSE.RESET.ERROR_STOCK');
  });

  it('measures the movements as the first half', () => {
    expect(percentOf(fakeResetJob())).toBe(20);
    expect(percentOf(fakeResetJob({ progress: { movementsDeleted: 500, movementsTotal: 100, productsProcessed: 0, productsTotal: null } }))).toBe(50);
    expect(percentOf(fakeResetJob({ progress: { movementsDeleted: -5, movementsTotal: 100, productsProcessed: 0, productsTotal: null } }))).toBe(0);
  });

  it('measures the stock as the second half', () => {
    const progress = { movementsDeleted: 100, movementsTotal: 100, productsProcessed: 30, productsTotal: 60 };
    expect(percentOf(fakeResetJob({ phase: 'stock', progress }))).toBe(75);
  });

  it('is indeterminate without an estimate, or while queued', () => {
    expect(percentOf(fakeResetJob({ progress: { movementsDeleted: 4, movementsTotal: null, productsProcessed: 0, productsTotal: null } }))).toBeNull();
    expect(percentOf(fakeResetJob({ progress: { movementsDeleted: 4, movementsTotal: 0, productsProcessed: 0, productsTotal: null } }))).toBeNull();
    expect(percentOf(fakeResetJob({ phase: 'stock' }))).toBeNull();
    expect(percentOf(fakeResetJob({ state: 'queued', phase: 'queued' }))).toBeNull();
  });

  it('is complete when done', () => {
    expect(percentOf(fakeResetJob({ state: 'completed', phase: 'done' }))).toBe(100);
    expect(percentOf(fakeResetJob({ phase: 'done' }))).toBe(100);
  });
});
