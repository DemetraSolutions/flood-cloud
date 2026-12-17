import type { TableQrConfig } from '../../config.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { openTableQrSecret, sealTableQrSecret } from './table-qr.cipher.ts';
import type { TableQrKeysRepository } from './table-qr.keys.repository.ts';
import type { TableQrKey } from './table-qr.types.ts';

/** A key with its secret in the clear, for the time of one request. */
export interface OpenKey {
  readonly key: TableQrKey;
  /** The identifier, the 8 bytes. */
  readonly kid: Buffer;
  /** The secret `K`, 32 bytes. */
  readonly secret: Buffer;
}

/** Opens the secret of a stored key. */
export type KeyOpener = (key: TableQrKey) => Promise<OpenKey>;

/**
 * Builds the opener of the keys, the one every use of a secret goes through. A key this server cannot open (a KEK that was removed, a document that was changed) is a failure of the server, never of the request: `503`, the log says which KEK and nothing else.
 * A key that was opened with the **previous** KEK is encrypted again under the current one (a conditional update on the `kekId` that was read, so two requests at once do no harm), which is how a rotation of the KEK finishes by itself; a failure of that
 * update is logged and does not fail the request.
 *
 * @param deps The configuration, the repository of the keys and the logger.
 * @returns The opener.
 */
export function createKeyOpener(deps: { readonly config: TableQrConfig; readonly keys: Pick<TableQrKeysRepository, 'resealSecret'>; readonly logger: Logger }): KeyOpener {
  const { config, keys, logger } = deps;
  const fields = (key: TableQrKey, error: unknown) => ({ groupId: key.groupId.toHexString(), placeId: key.placeId.toHexString(), kekId: key.secret.kekId, errorName: String((error as { readonly name?: unknown } | null)?.name) });
  return async (key) => {
    let secret: Buffer;
    try {
      secret = openTableQrSecret(config, key.secret, key.kid, key.groupId, key.placeId);
    } catch (error) {
      logger.error('the secret of a table QR key could not be opened', fields(key, error));
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    if (key.secret.kekId !== config.kek.id) {
      try {
        await keys.resealSecret(key.kid, key.secret.kekId, sealTableQrSecret(config, secret, key.kid, key.groupId, key.placeId));
      } catch (error) {
        logger.warn('the secret of a table QR key could not be encrypted again under the current KEK', fields(key, error));
      }
    }
    return { key, kid: Buffer.from(key.kid, 'base64url'), secret };
  };
}
