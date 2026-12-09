import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sha256Of } from '../../src/modules/documents/documents.passive.file.ts';
import { createGate } from '../../src/modules/media/gate.ts';
import { acceptPassive, passiveUpload } from '../../src/modules/documents/documents.passive.upload.ts';

const KEY = '3f2b8a52-6c1d-4b53-9d7e-0a1b2c3d4e5f'; // gitleaks:allow (fake test value)

describe('passiveUpload', () => {
  it('asks the creation for the idempotency key before it reads a byte, and every upload for multipart', async () => {
    const creation = passiveUpload({ withData: true, gate: createGate(1, 1) });
    await assert.rejects(async () => creation({ get: () => undefined } as never, {} as never, () => undefined), { code: 'VALIDATION_ERROR', details: [{ field: 'Idempotency-Key', issue: 'required' }] });
    await assert.rejects(async () => creation({ get: () => KEY, is: () => false } as never, {} as never, () => undefined), { code: 'UNSUPPORTED_MEDIA_TYPE' });
    // The preview needs no key.
    const preview = passiveUpload({ withData: false, gate: createGate(1, 1) });
    await assert.rejects(async () => preview({ get: () => undefined, is: () => false } as never, {} as never, () => undefined), { code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('gives the slot back at once, and reads nothing, when the response closed while the request waited', async () => {
    const gate = createGate(1, 0);
    const handler = passiveUpload({ withData: false, gate });
    let nexted = false;
    await handler({ is: () => 'multipart/form-data' } as never, { closed: true, once: () => assert.fail('no listener for a response that is over') } as never, () => void (nexted = true));
    assert.equal(nexted, false);
    (await gate.enter())();
  });

  it('uses the gate of the process when none is given', () => {
    assert.equal(typeof passiveUpload({ withData: true }), 'function');
  });
});

describe('acceptPassive', () => {
  const run = (withData: boolean, file: unknown, body?: unknown) => {
    const req = { file, body } as { file: unknown; body?: unknown };
    let nexted = false;
    acceptPassive(withData)(req as never, {} as never, () => void (nexted = true));
    return { req, nexted };
  };
  const buffer = Buffer.from('<a/>');
  const data = (value: unknown): { data: string } => ({ data: JSON.stringify(value) });

  it('refuses a request without a file', () => {
    assert.throws(() => run(false, undefined), { code: 'VALIDATION_ERROR', details: [{ field: 'file', issue: 'required' }] });
    assert.throws(() => run(true, undefined, data({})), { code: 'VALIDATION_ERROR', details: [{ field: 'file', issue: 'required' }] });
  });

  it('gives the preview an empty body', () => {
    const { req, nexted } = run(false, { buffer });
    assert.deepEqual([req.body, nexted], [{}, true]);
  });

  it('gives the creation the data and the hash of the file as the body the idempotency fingerprints', () => {
    const { req, nexted } = run(true, { buffer }, data({ placeId: 'x' }));
    assert.deepEqual([req.body, nexted], [{ data: { placeId: 'x' }, fileSha256: sha256Of(buffer) }, true]);
  });

  it('refuses a creation whose data are missing, not text, not JSON, or accompanied by another field', () => {
    assert.throws(() => run(true, { buffer }, undefined), { code: 'VALIDATION_ERROR', details: [{ field: 'data', issue: 'required' }] });
    assert.throws(() => run(true, { buffer }, {}), { code: 'VALIDATION_ERROR', details: [{ field: 'data', issue: 'required' }] });
    assert.throws(() => run(true, { buffer }, { data: ['a'] }), { code: 'VALIDATION_ERROR', details: [{ field: 'data', issue: 'required' }] });
    assert.throws(() => run(true, { buffer }, { data: '{oops' }), { code: 'VALIDATION_ERROR', details: [{ field: 'data', issue: 'format' }] });
    assert.throws(() => run(true, { buffer }, { ...data({}), other: 'x' }), { code: 'VALIDATION_ERROR', details: [{ field: 'other', issue: 'unknown' }] });
    assert.throws(() => run(true, { buffer }, { [`${'n'.repeat(150)}`]: 'x' }), { code: 'VALIDATION_ERROR', details: [{ field: 'n'.repeat(100), issue: 'unknown' }] });
  });
});
