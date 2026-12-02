import { parentPort } from 'node:worker_threads';
import { runRenderTask } from './render-task.ts';
import type { RenderTask } from './render-task.ts';

/**
 * Entry of the worker thread that writes an export: it receives one {@link RenderTask}, answers with its outcome (the bytes are
 * transferred, not copied) and has nothing else to do. An error of a writer ends the thread with an `error` event on the main thread.
 */
parentPort?.once('message', (task: RenderTask) => {
  const outcome = runRenderTask(task);
  parentPort?.postMessage(outcome, outcome.kind === 'file' ? [outcome.bytes.buffer as ArrayBuffer] : []);
});
