/**
 * Entry point of the manual build: the only module that touches the real `process`.
 * Run with `node scripts/manual/build-manual.ts`.
 * @module
 */
import { fileURLToPath } from 'node:url';
import { run } from './build.ts';

await run(process, fileURLToPath(new URL('../../', import.meta.url)));
