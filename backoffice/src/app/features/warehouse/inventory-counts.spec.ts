import { TestBed } from '@angular/core/testing';
import { CountSaver, COUNT_SAVE_DELAY_MS } from './inventory-counts';
import { CountEntry } from './inventory.types';

const flushPromises = () => vi.advanceTimersByTimeAsync(0);

function make(save: (counts: readonly CountEntry[]) => Promise<unknown>) {
  const saved = vi.fn();
  const describe = vi.fn((error: unknown) => `failed: ${String(error)}`);
  const saver = TestBed.runInInjectionContext(() => new CountSaver({ save, describe, saved }));
  return { saver, saved, describe };
}

describe('CountSaver', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('saves after a pause, only the last value of a product', async () => {
    const save = vi.fn().mockResolvedValue({});
    const { saver, saved } = make(save);
    saver.set('p1', 1);
    saver.set('p1', 2);
    saver.set('p2', null);
    expect(saver.pending()).toBe(2);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(COUNT_SAVE_DELAY_MS);
    expect(save).toHaveBeenCalledWith([
      { productId: 'p1', countedQuantity: 2 },
      { productId: 'p2', countedQuantity: null },
    ]);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saver.pending()).toBe(0);
    expect(saver.saving()).toBe(false);
    expect(saver.error()).toBeNull();
  });

  it('saves at once on a flush, in blocks of 500', async () => {
    const save = vi.fn().mockResolvedValue({});
    const { saver, saved } = make(save);
    for (let i = 0; i < 1001; i++) {
      saver.set(`p${i}`, i);
    }
    expect(await saver.flush()).toBe(true);
    expect(save.mock.calls.map((call) => call[0].length)).toEqual([500, 500, 1]);
    expect(saved).toHaveBeenCalledTimes(3);
  });

  it('does nothing when there is nothing to save, and shares a save that is running', async () => {
    let release: () => void = () => undefined;
    const save = vi.fn().mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));
    const { saver } = make(save);
    expect(await saver.flush()).toBe(true);
    expect(save).not.toHaveBeenCalled();
    saver.set('p1', 1);
    const first = saver.flush();
    const second = saver.flush();
    await flushPromises();
    expect(saver.saving()).toBe(true);
    saver.set('p2', 2);
    release();
    await flushPromises();
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('keeps what a failed block did not save, and the message until a save works', async () => {
    const save = vi.fn().mockRejectedValueOnce('boom').mockResolvedValue({});
    const { saver, describe } = make(save);
    saver.set('p1', 1);
    saver.set('p2', 2);
    expect(await saver.flush()).toBe(false);
    expect(describe).toHaveBeenCalledWith('boom');
    expect(saver.error()).toBe('failed: boom');
    expect(saver.pending()).toBe(2);
    saver.set('p1', 5);
    expect(await saver.flush()).toBe(true);
    expect(save).toHaveBeenLastCalledWith(expect.arrayContaining([{ productId: 'p1', countedQuantity: 5 }, { productId: 'p2', countedQuantity: 2 }]));
    expect(saver.error()).toBeNull();
  });

  it('saves the counts by lot and by serial number whole, and puts them back whole after a failure', async () => {
    const save = vi.fn().mockRejectedValueOnce('boom').mockResolvedValue({});
    const { saver } = make(save);
    const lots: CountEntry = { productId: 'p1', lots: [{ lotId: 'l1', countedQuantity: 2 }, { newLot: { code: 'N', expiry: '2027-01-01' }, countedQuantity: 1 }], unassigned: 3 };
    const serials: CountEntry = { productId: 'p2', countedQuantity: 2, serials: ['a', 'b'] };
    saver.setEntry(lots);
    saver.setEntry(serials);
    expect(saver.pending()).toBe(2);
    expect(await saver.flush()).toBe(false);
    expect(saver.pending()).toBe(2);
    expect(await saver.flush()).toBe(true);
    expect(save).toHaveBeenLastCalledWith([lots, serials]);
  });

  it('does not put back a count the user changed while the save ran', async () => {
    let fail: (reason: string) => void = () => undefined;
    const save = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    const { saver } = make(save);
    saver.set('p1', 1);
    saver.set('p2', 2);
    const done = saver.flush();
    await flushPromises();
    saver.set('p1', 9);
    fail('boom');
    expect(await done).toBe(false);
    save.mockResolvedValue({});
    await saver.flush();
    expect(save).toHaveBeenLastCalledWith([
      { productId: 'p1', countedQuantity: 9 },
      { productId: 'p2', countedQuantity: 2 },
    ]);
  });

  it('puts back the blocks after the one that failed, and not the ones saved', async () => {
    const save = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce('boom');
    const { saver } = make(save);
    for (let i = 0; i < 600; i++) {
      saver.set(`p${i}`, i);
    }
    expect(await saver.flush()).toBe(false);
    expect(saver.pending()).toBe(100);
  });

  it('saves what is pending when the page is destroyed, and drops the timer', async () => {
    const save = vi.fn().mockResolvedValue({});
    const { saver } = make(save);
    saver.set('p1', 1);
    TestBed.resetTestingModule();
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(COUNT_SAVE_DELAY_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.pending()).toBe(0);
  });
});
