import { TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';
import { STATS_MAX_PARALLEL_READS, StatsRequestGate } from './stats-request-gate';

/** A cold read that says when it was started and stopped. */
function readOf() {
  const source = new Subject<string>();
  const state = { started: 0, stopped: 0 };
  const read = new Observable<string>((subscriber) => {
    state.started += 1;
    const subscription = source.subscribe(subscriber);
    return () => {
      state.stopped += 1;
      subscription.unsubscribe();
    };
  });
  return { source, state, read };
}

describe('StatsRequestGate', () => {
  let gate: StatsRequestGate;

  beforeEach(() => {
    gate = TestBed.inject(StatsRequestGate);
  });

  it('allows two reads at the same time', () => {
    expect(STATS_MAX_PARALLEL_READS).toBe(2);
  });

  it('starts the reads within the limit at once and passes their values, errors and end', () => {
    const first = readOf();
    const second = readOf();
    const values: string[] = [];
    let ended = false;
    let failed: unknown = null;
    gate
      .queued(first.read)
      .subscribe({ next: (value) => values.push(value), complete: () => (ended = true) });
    gate.queued(second.read).subscribe({ error: (error: unknown) => (failed = error) });

    expect(first.state.started).toBe(1);
    expect(second.state.started).toBe(1);
    first.source.next('a');
    first.source.complete();
    second.source.error('boom');
    expect(values).toEqual(['a']);
    expect(ended).toBe(true);
    expect(failed).toBe('boom');
  });

  it('makes the third read wait until one ends, in the order they were asked', () => {
    const reads = [readOf(), readOf(), readOf(), readOf()];
    const values: string[] = [];
    for (const one of reads) {
      gate
        .queued(one.read)
        .subscribe({ next: (value) => values.push(value), error: () => undefined });
    }
    expect(reads.map((one) => one.state.started)).toEqual([1, 1, 0, 0]);

    reads[0].source.complete();
    expect(reads.map((one) => one.state.started)).toEqual([1, 1, 1, 0]);

    reads[1].source.error('boom');
    expect(reads.map((one) => one.state.started)).toEqual([1, 1, 1, 1]);
    reads[3].source.next('d');
    expect(values).toEqual(['d']);
  });

  it('frees the slot of a read that is cancelled while it runs', () => {
    const first = readOf();
    const second = readOf();
    const third = readOf();
    const running = gate.queued(first.read).subscribe();
    gate.queued(second.read).subscribe();
    gate.queued(third.read).subscribe();

    running.unsubscribe();

    expect(first.state.stopped).toBe(1);
    expect(third.state.started).toBe(1);
  });

  it('never starts a read that is cancelled while it waits, and keeps the others in order', () => {
    const reads = [readOf(), readOf(), readOf(), readOf()];
    const subscriptions = reads.map((one) => gate.queued(one.read).subscribe());

    subscriptions[2].unsubscribe();
    reads[0].source.complete();

    expect(reads[2].state.started).toBe(0);
    expect(reads[3].state.started).toBe(1);
    // Nothing is left waiting: the next read starts as soon as a slot is free.
    reads[1].source.complete();
    const last = readOf();
    gate.queued(last.read).subscribe();
    expect(last.state.started).toBe(1);
  });
});
