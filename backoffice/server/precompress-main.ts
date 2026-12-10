/**
 * Entry point of the precompression build step.
 * Run after `ng build` with `node server/precompress-main.ts`.
 * @module
 */
import { fileURLToPath } from 'node:url';
import { precompress } from './precompress.ts';

const report = await precompress(fileURLToPath(new URL('../dist/backoffice/browser', import.meta.url)));
process.stdout.write(`${JSON.stringify({ level: 'info', message: 'precompressed the build', ...report })}\n`);
