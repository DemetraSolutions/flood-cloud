import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import type { AddressInfo, Server } from 'node:net';
import { describe, it } from 'node:test';
import { startMongoWatchdog, watchdogTarget } from '../helpers/mongo-watchdog.ts';
import { freePort } from '../helpers/app.ts';

const listen = async (port = 0): Promise<Server> => {
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', () => resolve()));
  return server;
};
const close = (server: Server): Promise<void> => new Promise((resolve) => server.close(() => resolve()));
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('watchdogTarget', () => {
  it('reads host and port of a plain local URI, with 27017 as the default port', () => {
    assert.deepEqual(watchdogTarget('mongodb://127.0.0.1:27027/?directConnection=true'), { host: '127.0.0.1', port: 27027 });
    assert.deepEqual(watchdogTarget('mongodb://localhost/?directConnection=true'), { host: 'localhost', port: 27017 });
    assert.deepEqual(watchdogTarget('mongodb://localhost'), { host: 'localhost', port: 27017 });
    assert.deepEqual(watchdogTarget('mongodb://[::1]:27027/'), { host: '::1', port: 27027 });
  });

  it('gives nothing without a URI or with one it cannot probe', () => {
    for (const uri of [undefined, '', 'mongodb+srv://cluster.example/', 'mongodb://user:pw@localhost:27017/', 'mongodb://a:1,b:2/', 'http://localhost:27017/']) {
      assert.equal(watchdogTarget(uri), null);
    }
  });
});

describe('startMongoWatchdog', () => {
  it('stays quiet while the port accepts connections', async () => {
    const server = await listen();
    let down = 0;
    const watchdog = startMongoWatchdog({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, intervalMs: 10, failures: 2, onDown: () => void (down += 1) });
    await pause(120);
    watchdog.stop();
    await close(server);
    assert.equal(down, 0);
  });

  it('reports once, after the given number of refused probes in a row, and then stops', async () => {
    const port = await freePort();
    let down = 0;
    const started = Date.now();
    const gone = Promise.withResolvers<void>();
    startMongoWatchdog({
      host: '127.0.0.1',
      port,
      intervalMs: 20,
      failures: 3,
      onDown: () => {
        down += 1;
        gone.resolve();
      },
    });
    await gone.promise;
    assert.ok(Date.now() - started >= 55, 'three probes, 20 ms apart, were needed');
    await pause(100);
    assert.equal(down, 1);
  });

  it('starts counting again when the port answers in between', async () => {
    const port = await freePort();
    let down = 0;
    const watchdog = startMongoWatchdog({ host: '127.0.0.1', port, intervalMs: 25, failures: 1000, onDown: () => void (down += 1) });
    await pause(80);
    const server = await listen(port);
    await pause(80);
    await close(server);
    watchdog.stop();
    assert.equal(down, 0);
  });

  it('keeps nothing alive: a process that only started it ends by itself', async () => {
    const { spawnSync } = await import('node:child_process');
    const server = await listen();
    const script = `import { startMongoWatchdog } from ${JSON.stringify(new URL('../helpers/mongo-watchdog.ts', import.meta.url).href)}; startMongoWatchdog({ host: '127.0.0.1', port: ${String((server.address() as AddressInfo).port)}, intervalMs: 5 }); setTimeout(() => {}, 50);`;
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, timeout: 20_000 });
    await close(server);
    assert.equal(result.status, 0, String(result.stderr));
  });

  it('by default ends the process with code 1 and says why', async () => {
    const { spawnSync } = await import('node:child_process');
    const port = await freePort();
    const script = `import { startMongoWatchdog } from ${JSON.stringify(new URL('../helpers/mongo-watchdog.ts', import.meta.url).href)}; startMongoWatchdog({ host: '127.0.0.1', port: ${String(port)}, intervalMs: 5, failures: 2 }); setInterval(() => {}, 1000);`;
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, timeout: 20_000 });
    assert.equal(result.status, 1);
    assert.match(String(result.stderr), /mongo-watchdog: the test MongoDB at 127\.0\.0\.1:\d+ refuses connections/);
  });
});
