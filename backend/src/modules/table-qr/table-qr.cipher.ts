import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import type { TableQrConfig } from '../../config.ts';
import { TABLE_QR_KEY_BYTES } from './table-qr.rule.ts';

/** Length in bytes of the random IV of AES-GCM (96 bits). */
const IV_BYTES = 12;

/** Length in bytes of the authentication tag of AES-GCM. */
const TAG_BYTES = 16;

/**
 * The secret `K` of a table QR key encrypted at rest with AES-256-GCM under the key-encryption key (KEK) of the server, every binary field base64url. The server must be able to decrypt it (it computes the tags), so unlike the credentials of
 * the providers the scheme is symmetric; the AAD binds the ciphertext to the key it belongs to, so a copy moved to another document no longer decrypts.
 */
export interface SealedTableQrSecret {
  /** Format version. */
  readonly v: 1;
  /** Id of the KEK that encrypted it (`TABLE_QR_KEK_ID`, or the previous one), so a rotation of the KEK can tell which key to use. */
  readonly kekId: string;
  /** The random 12-byte IV. */
  readonly iv: string;
  /** The 16-byte authentication tag. */
  readonly tag: string;
  /** The ciphertext (32 bytes). */
  readonly data: string;
}

/** The AAD of a sealed secret: `flood-table-qr-key:v1|<kid>|<groupId>|<placeId>`, with the kid in base64url and the ids in hexadecimal. */
export function tableQrKeyAad(kid: string, groupId: ObjectId, placeId: ObjectId): Buffer {
  return Buffer.from(`flood-table-qr-key:v1|${kid}|${groupId.toHexString()}|${placeId.toHexString()}`, 'utf8');
}

/** The raw bytes of a KEK of the configuration. */
const kekBytes = (kek: { readonly key: { reveal(): string } }): Buffer => Buffer.from(kek.key.reveal(), 'base64url');

/**
 * Encrypts the secret `K` of a key for one place under the current KEK.
 *
 * @param config The QR configuration (the current KEK is used).
 * @param secret The 32 bytes of `K`.
 * @param kid The identifier of the key, base64url.
 * @param groupId The group of the place.
 * @param placeId The place.
 * @returns The stored form.
 */
export function sealTableQrSecret(config: TableQrConfig, secret: Buffer, kid: string, groupId: ObjectId, placeId: ObjectId): SealedTableQrSecret {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', kekBytes(config.kek), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(tableQrKeyAad(kid, groupId, placeId));
  const data = Buffer.concat([cipher.update(secret), cipher.final()]);
  return { v: 1, kekId: config.kek.id, iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), data: data.toString('base64url') };
}

/**
 * Decrypts the secret `K` of a key. The KEK is picked by the id written in the stored form: the current one or the previous one.
 *
 * @param config The QR configuration.
 * @param sealed The stored form.
 * @param kid The identifier of the key, base64url.
 * @param groupId The group of the place.
 * @param placeId The place.
 * @returns The 32 bytes of `K`.
 * @throws {Error} When the stored form is of another version, was encrypted under a KEK the server no longer has, or does not authenticate (wrong key, wrong place or tampered data); the message never holds a value.
 */
export function openTableQrSecret(config: TableQrConfig, sealed: SealedTableQrSecret, kid: string, groupId: ObjectId, placeId: ObjectId): Buffer {
  const kek = [config.kek, config.previousKek].find((candidate) => candidate !== null && candidate.id === sealed.kekId);
  if (sealed.v !== 1 || kek === undefined || kek === null) {
    throw new Error('The secret of a table QR key cannot be opened with the keys of this server');
  }
  const decipher = createDecipheriv('aes-256-gcm', kekBytes(kek), Buffer.from(sealed.iv, 'base64url'), { authTagLength: TAG_BYTES });
  decipher.setAAD(tableQrKeyAad(kid, groupId, placeId));
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64url'));
  const secret = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64url')), decipher.final()]);
  if (secret.length !== TABLE_QR_KEY_BYTES) {
    throw new Error('The secret of a table QR key has an unexpected length');
  }
  return secret;
}
