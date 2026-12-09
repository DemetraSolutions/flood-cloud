import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { pairReversals } from '../../src/modules/warehouse/warehouse.service.ts';
import type { OperationMovement } from '../../src/modules/warehouse/warehouse.repository.ts';

/** How the reversals of an operation are matched with the movements they reverse (step MG3): the same storage, the opposite direction, each reversal once. */
const place = new ObjectId();
const storage = new ObjectId();
const other = new ObjectId();
const movement = (type: 'L' | 'D' | null, extra: Partial<OperationMovement> = {}): OperationMovement => ({ id: new ObjectId(), type: 'x', rule: type === null ? null : { type }, placeId: place, storageId: storage, supplierId: null, reversal: false, canceled: false, productIds: [], ...extra });

describe('the pairs of a cancelled operation and its reversals', () => {
  it('match each movement with the reversal of the same storage in the opposite direction, in the order of the movements', () => {
    const unload = movement('D');
    const load = movement('L', { storageId: other });
    const undoUnload = movement('L', { reversal: true });
    const undoLoad = movement('D', { storageId: other, reversal: true });
    assert.deepEqual(pairReversals([unload, load], [unload, load, undoLoad, undoUnload], [undoLoad.id, undoUnload.id]), [[unload.id, undoUnload.id], [load.id, undoLoad.id]]);
  });

  it('pairs a correction that moved one storage both ways, one reversal for each', () => {
    const [plus, minus] = [movement('L'), movement('D')];
    const [undoMinus, undoPlus] = [movement('L', { reversal: true }), movement('D', { reversal: true })];
    assert.deepEqual(pairReversals([plus, minus], [plus, minus, undoMinus, undoPlus], [undoMinus.id, undoPlus.id]), [[plus.id, undoPlus.id], [minus.id, undoMinus.id]]);
  });

  it('is null when a movement has no reversal: another storage, the same direction, a reversal used already, nothing written, a movement that does not say where or which way', () => {
    const unload = movement('D');
    assert.equal(pairReversals([unload], [unload, movement('L', { storageId: other })], []), null);
    const same = movement('D', { reversal: true });
    assert.equal(pairReversals([unload], [unload, same], [same.id]), null);
    const undo = movement('L', { reversal: true });
    assert.equal(pairReversals([unload, movement('D')], [unload, undo], [undo.id]), null);
    assert.equal(pairReversals([unload], [unload, movement('L', { placeId: other, reversal: true })], []), null);
    for (const lost of [{ placeId: null }, { storageId: null }, { rule: null }] as const) {
      const odd = movement('D', lost);
      assert.equal(pairReversals([odd], [odd, undo], [undo.id]), null, JSON.stringify(lost));
    }
    const noPlace = movement('L', { placeId: null, storageId: null, reversal: true });
    assert.equal(pairReversals([unload], [unload, noPlace], [noPlace.id]), null);
  });
});
