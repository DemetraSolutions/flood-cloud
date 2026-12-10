import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPendingWork } from '../../src/shared/jobs/pending-work.ts';

describe('createPendingWork', () => {
  it('is idle at once when nothing was tracked', async () => {
    await createPendingWork().idle();
  });

  it('gives back the tracked promise itself and waits for it', async () => {
    const pending = createPendingWork();
    const gate = Promise.withResolvers<string>();
    const tracked = pending.track(gate.promise);
    assert.equal(tracked, gate.promise);
    let idle = false;
    const waiting = pending.idle().then(() => {
      idle = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(idle, false);
    gate.resolve('done');
    await waiting;
    assert.equal(idle, true);
    assert.equal(await tracked, 'done');
  });

  it('counts a rejected piece of work as settled and leaves the rejection to the caller', async () => {
    const pending = createPendingWork();
    const tracked = pending.track(Promise.reject(new Error('index build failed')));
    await pending.idle();
    await assert.rejects(tracked, /index build failed/);
  });

  it('also waits for the work tracked while it was waiting', async () => {
    const pending = createPendingWork();
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    let secondDone = false;
    void pending.track(
      first.promise.then(() => {
        void pending.track(
          second.promise.then(() => {
            secondDone = true;
          }),
        );
      }),
    );
    const waiting = pending.idle();
    first.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    second.resolve();
    await waiting;
    assert.equal(secondDone, true);
  });
});
