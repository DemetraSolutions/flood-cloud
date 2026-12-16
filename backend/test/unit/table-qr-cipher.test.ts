import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { TableQrConfig } from '../../src/config.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { openTableQrSecret, sealTableQrSecret, tableQrKeyAad } from '../../src/modules/table-qr/table-qr.cipher.ts';

const kek = (id: string) => ({ id, key: new Secret(randomBytes(32).toString('base64url')) });
const config = (current = kek('kek-2'), previous: ReturnType<typeof kek> | null = null): TableQrConfig => ({ kek: current, previousKek: previous, baseUrl: 'https://pay.example.test/t' });
const [groupId, placeId] = [new ObjectId(), new ObjectId()];
const kid = randomBytes(8).toString('base64url');

describe('the encryption of the secret of a table QR key', () => {
  it('seals and opens a secret, with a new IV every time and the id of the KEK it used', () => {
    const settings = config();
    const secret = randomBytes(32);
    const first = sealTableQrSecret(settings, secret, kid, groupId, placeId);
    const second = sealTableQrSecret(settings, secret, kid, groupId, placeId);
    assert.deepEqual([first.v, first.kekId], [1, 'kek-2']);
    assert.notEqual(first.iv, second.iv);
    assert.notEqual(first.data, second.data);
    assert.equal(first.data.includes(secret.toString('base64url')), false);
    assert.ok(openTableQrSecret(settings, first, kid, groupId, placeId).equals(secret));
    assert.equal(tableQrKeyAad(kid, groupId, placeId).toString(), `flood-table-qr-key:v1|${kid}|${groupId.toHexString()}|${placeId.toHexString()}`);
  });

  it('opens what the previous KEK sealed, once the current one has changed', () => {
    const old = kek('kek-1');
    const secret = randomBytes(32);
    const sealed = sealTableQrSecret(config(old), secret, kid, groupId, placeId);
    assert.ok(openTableQrSecret(config(kek('kek-2'), old), sealed, kid, groupId, placeId).equals(secret));
    assert.throws(() => openTableQrSecret(config(kek('kek-2')), sealed, kid, groupId, placeId), /cannot be opened/);
    assert.throws(() => openTableQrSecret(config(kek('kek-2'), kek('kek-3')), sealed, kid, groupId, placeId), /cannot be opened/);
  });

  it('refuses a copy moved to another key, group or place, a tampered form, a wrong KEK and another version', () => {
    const settings = config();
    const sealed = sealTableQrSecret(settings, randomBytes(32), kid, groupId, placeId);
    const open = (candidate = sealed, name = kid, group = groupId, place = placeId) => openTableQrSecret(settings, candidate, name, group, place);
    assert.throws(() => open(sealed, randomBytes(8).toString('base64url')));
    assert.throws(() => open(sealed, kid, new ObjectId()));
    assert.throws(() => open(sealed, kid, groupId, new ObjectId()));
    assert.throws(() => open({ ...sealed, data: randomBytes(32).toString('base64url') }));
    assert.throws(() => open({ ...sealed, tag: randomBytes(16).toString('base64url') }));
    assert.throws(() => open({ ...sealed, iv: randomBytes(12).toString('base64url') }));
    assert.throws(() => openTableQrSecret(config(kek('kek-2')), sealed, kid, groupId, placeId));
    assert.throws(() => open({ ...sealed, v: 2 as 1 }), /cannot be opened/);
  });

  it('refuses a secret that does not have the length of a key', () => {
    const settings = config();
    const sealed = sealTableQrSecret(settings, randomBytes(31), kid, groupId, placeId);
    assert.throws(() => openTableQrSecret(settings, sealed, kid, groupId, placeId), /unexpected length/);
  });
});
