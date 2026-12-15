import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACK_DELAY_BUCKETS_MS, createStoreEventsMetrics, createStoreEventsMetricsReporter } from '../../src/modules/store-events/store-events.metrics.ts';
import { memoryLogger } from '../helpers/app.ts';

describe('the metrics of the store streams', () => {
  it('counts the window, reports and resets it, with the time of the window from the clock', () => {
    let now = 1_000_000;
    const metrics = createStoreEventsMetrics({ now: () => now });
    metrics.streamOpened();
    metrics.streamOpened();
    metrics.streamClosed('renew');
    metrics.streamClosed('client');
    metrics.streamClosed('client');
    for (const reason of ['shutdown', 'replaced', 'unauthorized'] as const) {
      metrics.streamClosed(reason);
    }
    metrics.busyRefused();
    metrics.changeStreamReopened();
    metrics.changeStreamReopened();
    now += 60_400;
    assert.deepEqual(metrics.snapshot(7), {
      windowSeconds: 60,
      connections: 7,
      opened: 2,
      closed: { shutdown: 1, renew: 1, replaced: 1, unauthorized: 1, client: 2 },
      busy: 1,
      changeStreamReopens: 2,
      ack: { count: 0, p50Ms: null, p95Ms: null, maxMs: null },
    });
    now += 5000;
    assert.deepEqual(metrics.snapshot(0), {
      windowSeconds: 5,
      connections: 0,
      opened: 0,
      closed: { shutdown: 0, renew: 0, replaced: 0, unauthorized: 0, client: 0 },
      busy: 0,
      changeStreamReopens: 0,
      ack: { count: 0, p50Ms: null, p95Ms: null, maxMs: null },
    });
  });

  it('reports the percentiles of the delay as the upper bound of the bucket, the exact maximum, and zero for a negative delay', () => {
    const metrics = createStoreEventsMetrics({ now: () => 0 });
    for (let index = 0; index < 90; index += 1) {
      metrics.ackDelay(80);
    }
    for (let index = 0; index < 9; index += 1) {
      metrics.ackDelay(1500);
    }
    metrics.ackDelay(-5);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      metrics.ackDelay(bad);
    }
    assert.deepEqual(metrics.snapshot(0).ack, { count: 100, p50Ms: 100, p95Ms: 2000, maxMs: 1500 });
    metrics.ackDelay(100);
    metrics.ackDelay(100);
    metrics.ackDelay(400_000);
    assert.deepEqual(metrics.snapshot(0).ack, { count: 3, p50Ms: 100, p95Ms: 400_000, maxMs: 400_000 });
    assert.equal(ACK_DELAY_BUCKETS_MS.at(-1), 300_000);
    metrics.ackDelay(300_000);
    assert.equal(metrics.snapshot(0).ack.p50Ms, 300_000);
  });
});

describe('the reporter of the metrics of the store streams', () => {
  it('logs one line per window without identifiers, starts once, and flushes the last window when it stops, once', (context) => {
    context.mock.timers.enable({ apis: ['setInterval'] });
    const logs = memoryLogger();
    const metrics = createStoreEventsMetrics({ now: () => 0 });
    const reporter = createStoreEventsMetricsReporter({ metrics, connections: () => 3, logger: logs.logger, intervalMs: 1000 });
    reporter.stop();
    assert.equal(logs.events.length, 0, 'stopping what never started logs nothing');
    reporter.start();
    reporter.start();
    metrics.streamOpened();
    context.mock.timers.tick(1000);
    assert.equal(logs.events.length, 1);
    assert.equal(logs.events[0]!['msg'], 'store events metrics');
    assert.equal(logs.events[0]!['connections'], 3);
    assert.equal(logs.events[0]!['opened'], 1);
    context.mock.timers.tick(1000);
    metrics.busyRefused();
    reporter.stop();
    reporter.stop();
    context.mock.timers.tick(5000);
    assert.deepEqual(logs.events.map((event) => event['busy']), [0, 0, 1]);
  });
});
