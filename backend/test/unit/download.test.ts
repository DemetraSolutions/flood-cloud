import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import type { Response } from 'express';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { CSV_CONTENT_TYPE, createOnePerUser, sendAttachment } from '../../src/shared/http/download.ts';
import { principalOf } from '../helpers/principal.ts';

/** A response that collects what it is sent. */
function sinkResponse(): { res: Response; status: number[]; headers: Record<string, string>; chunks: string[] } {
  const sink = new PassThrough();
  const status: number[] = [];
  const headers: Record<string, string> = {};
  const chunks: string[] = [];
  sink.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  return { res: Object.assign(sink, { status: (code: number) => (status.push(code), sink), setHeader: (name: string, value: string) => (headers[name] = value) }) as unknown as Response, status, headers, chunks };
}

/** A response that goes away after its first chunk, as a client that closes the connection. */
function leavingResponse(): Response {
  const out = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
      this.destroy();
    },
  });
  return Object.assign(out, { status: () => out, setHeader: () => out }) as unknown as Response;
}

describe('the download of a file', () => {
  const file = { contentType: CSV_CONTENT_TYPE, fileName: 'things.csv' };

  it('sends 200, the headers of a download that is never stored and the chunks in order, from a list or from a generator', async () => {
    const listed = sinkResponse();
    await sendAttachment(listed.res, file, ['a', 'b'], 1_000);
    assert.deepEqual([listed.status, listed.headers, listed.chunks.join('')], [[200], { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="things.csv"', 'Cache-Control': 'no-store' }, 'ab']);
    const generated = sinkResponse();
    await sendAttachment(generated.res, { contentType: 'application/zip', fileName: 'x.zip' }, (async function* () { yield Buffer.from('c'); yield Buffer.from('d'); })(), 1_000);
    assert.deepEqual([generated.headers['Content-Type'], generated.chunks.join('')], ['application/zip', 'cd']);
  });

  it('stops quietly when the client goes away while the file is written, and stops reading the source', async () => {
    let read = 0;
    await sendAttachment(leavingResponse(), file, (async function* () { for (;;) { read += 1; yield 'x'.repeat(100_000); } })(), 1_000);
    assert.ok(read < 10, 'the source is not read to its end');
  });

  it('lets every other failure through: the source that fails, the time limit, and a response that cannot be piped to', async () => {
    await assert.rejects(sendAttachment(sinkResponse().res, file, (async function* () { throw new Error('database down'); })(), 1_000), /database down/);
    await assert.rejects(sendAttachment(sinkResponse().res, file, (async function* () { yield 'a'; await new Promise((resolve) => setTimeout(resolve, 200)); yield 'b'; })(), 20), { name: 'AbortError' });
    // Only the client that leaves while the file is written is absorbed: this code is not (the controller of the rooms log treats it on its own).
    await assert.rejects(sendAttachment(sinkResponse().res, file, (async function* () { throw Object.assign(new Error('Cannot pipe'), { code: 'ERR_STREAM_UNABLE_TO_PIPE' }); })(), 1_000), { code: 'ERR_STREAM_UNABLE_TO_PIPE' });
  });
});

describe('one export at a time for a user', () => {
  const responseOf = (principal = principalOf('SA', { userId: new ObjectId() })) => ({ locals: { auth: principal } }) as unknown as Response;

  it('refuses with 429 a second one of the same user while the first runs, lets another user in, and frees the place when the work ends or fails', async () => {
    const gate = createOnePerUser();
    const res = responseOf(principalOf('SA'));
    let release!: () => void;
    const first = gate(res, () => new Promise<void>((resolve) => (release = resolve)));
    await assert.rejects(gate(res, async () => assert.fail('never run')), (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    let other = false;
    await gate(responseOf(), async () => void (other = true));
    assert.equal(other, true);
    // Another gate has a memory of its own.
    let elsewhere = false;
    await createOnePerUser()(res, async () => void (elsewhere = true));
    assert.equal(elsewhere, true);
    release();
    await first;
    await assert.rejects(gate(res, () => Promise.reject(new Error('failed'))), /failed/);
    let again = false;
    await gate(res, async () => void (again = true));
    assert.equal(again, true);
  });
});
