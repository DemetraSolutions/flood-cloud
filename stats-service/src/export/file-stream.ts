import { ExportTooLargeError } from './model.ts';
import type { StreamEmit } from '../http/router.ts';

/** Most raw bytes of one `fileChunk` line (the line carries them in base64). */
export const FILE_CHUNK_BYTES = 1024 * 1024;

/** Largest file a stream sends, in bytes: the file is produced piece by piece, so it is far beyond the 15 MB of a file answered whole. */
export const MAX_STREAM_FILE_BYTES = 200 * 1024 * 1024;

/**
 * Sends a file as lines of a stream while it is produced: `{"type":"fileStart","contentType"}`, then `{"type":"fileChunk","base64"}` lines of at most
 * {@link FILE_CHUNK_BYTES} raw bytes each, then `{"type":"fileEnd","bytes":<total>}`. The start line goes out with the first bytes (or at the end, for an empty file). When a
 * failure ends the stream before `fileEnd`, the last line is the usual `error` line and whatever was received is to be discarded.
 */
export class FileSender {
  readonly #emit: StreamEmit;
  readonly #contentType: string;
  readonly #maxBytes: number;
  readonly #chunkBytes: number;
  readonly #signal: AbortSignal;
  #pending: Buffer[] = [];
  #pendingBytes = 0;
  #total = 0;
  #started = false;

  /**
   * @param emit Writes a line of the stream (awaited: a slow client slows the writing of the file down).
   * @param signal Aborted when the client leaves: the writing stops.
   * @param contentType Media type of the file.
   * @param maxBytes Largest file allowed ({@link MAX_STREAM_FILE_BYTES} by default).
   * @param chunkBytes Raw bytes of a chunk ({@link FILE_CHUNK_BYTES} by default).
   */
  constructor(emit: StreamEmit, signal: AbortSignal, contentType: string, maxBytes: number = MAX_STREAM_FILE_BYTES, chunkBytes: number = FILE_CHUNK_BYTES) {
    this.#emit = emit;
    this.#signal = signal;
    this.#contentType = contentType;
    this.#maxBytes = maxBytes;
    this.#chunkBytes = chunkBytes;
  }

  async #start(): Promise<void> {
    if (!this.#started) {
      this.#started = true;
      await this.#emit({ type: 'fileStart', contentType: this.#contentType });
    }
  }

  /**
   * Adds bytes to the file; whole chunks go out at once, the rest waits for more.
   *
   * @param bytes The next bytes of the file.
   * @throws {ExportTooLargeError} When the file passes its cap (nothing more is sent).
   * @throws The reason of the signal when the client has left.
   */
  async write(bytes: Buffer): Promise<void> {
    this.#signal.throwIfAborted();
    this.#total += bytes.length;
    if (this.#total > this.#maxBytes) {
      throw new ExportTooLargeError();
    }
    this.#pending.push(bytes);
    this.#pendingBytes += bytes.length;
    if (this.#pendingBytes >= this.#chunkBytes) {
      await this.#start();
      let rest = Buffer.concat(this.#pending);
      while (rest.length >= this.#chunkBytes) {
        await this.#emit({ type: 'fileChunk', base64: rest.subarray(0, this.#chunkBytes).toString('base64') });
        rest = rest.subarray(this.#chunkBytes);
      }
      this.#pending = [Buffer.from(rest)];
      this.#pendingBytes = rest.length;
    }
  }

  /**
   * Sends what is left and the end line.
   *
   * @param extra More fields of the end line (the CRM exports tell the `rows` written).
   */
  async end(extra: Readonly<Record<string, unknown>> = {}): Promise<void> {
    await this.#start();
    if (this.#pendingBytes > 0) {
      await this.#emit({ type: 'fileChunk', base64: Buffer.concat(this.#pending).toString('base64') });
    }
    await this.#emit({ type: 'fileEnd', bytes: this.#total, ...extra });
  }
}

/**
 * Sends a file that is already whole as `fileStart`, `fileChunk` lines and `fileEnd`.
 *
 * @param emit Writes a line of the stream.
 * @param signal Aborted when the client leaves.
 * @param contentType Media type of the file.
 * @param file The file.
 * @param maxBytes Largest file allowed ({@link MAX_STREAM_FILE_BYTES} by default).
 * @param extra More fields of the `fileEnd` line.
 * @throws {ExportTooLargeError} When the file passes its cap.
 */
export async function sendFile(emit: StreamEmit, signal: AbortSignal, contentType: string, file: Buffer, maxBytes: number = MAX_STREAM_FILE_BYTES, extra: Readonly<Record<string, unknown>> = {}): Promise<void> {
  const sender = new FileSender(emit, signal, contentType, maxBytes);
  await sender.write(file);
  await sender.end(extra);
}
