import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw, deflateRawSync } from 'node:zlib';
import { ExportTooLargeError } from '../model.ts';

/** One file of the archive. */
export interface ZipEntry {
  /** Path inside the archive (ASCII, no leading slash). */
  readonly name: string;
  readonly data: Buffer;
}

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
/** Bit 11: names are UTF-8. */
const ZIP_FLAGS = 0x0800;
const ZIP_VERSION = 20;
const DEFLATED = 8;
/** 1980-01-01 00:00: the archive does not depend on the clock. */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;
/** Without ZIP64 a size or an offset is 32 bits, a count 16 bits. */
const ZIP_MAX_BYTES = 0xffff_ffff;

const u16 = (value: number): Buffer => {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16LE(value);
  return buffer;
};
const u32 = (value: number): Buffer => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
};

/**
 * Writes a ZIP archive (deflate, no ZIP64, UTF-8 names, no clock) in memory. The sizes and the CRC are in the local headers, so no data
 * descriptor is needed.
 *
 * @param entries The files, in order.
 * @param maxBytes The largest archive allowed, in bytes (never more than what ZIP holds without ZIP64).
 * @returns The archive.
 * @throws {ExportTooLargeError} If the archive would pass `maxBytes`.
 */
export function zipEntries(entries: readonly ZipEntry[], maxBytes: number): Buffer {
  const limit = Math.min(maxBytes, ZIP_MAX_BYTES);
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const fields = [u16(ZIP_VERSION), u16(ZIP_FLAGS), u16(DEFLATED), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(compressed.length), u32(entry.data.length), u16(name.length), u16(0)];
    const header = Buffer.concat([u32(LOCAL_SIGNATURE), ...fields, name]);
    directory.push(Buffer.concat([u32(CENTRAL_SIGNATURE), u16(ZIP_VERSION), ...fields, u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    parts.push(header, compressed);
    offset += header.length + compressed.length;
    if (offset > limit) {
      throw new ExportTooLargeError();
    }
  }
  const central = Buffer.concat(directory);
  const end = Buffer.concat([u32(END_SIGNATURE), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(central.length), u32(offset), u16(0)]);
  if (offset + central.length + end.length > limit) {
    throw new ExportTooLargeError();
  }
  return Buffer.concat([...parts, central, end]);
}

/** Bit 3: the CRC-32 and the sizes follow the data (in a data descriptor), so the data can be written before they are known. */
const FLAG_DESCRIPTOR = 0x0008;
const DESCRIPTOR_SIGNATURE = 0x08074b50;

/** What the central directory remembers of an entry. */
interface Written {
  readonly name: Buffer;
  readonly flags: number;
  readonly crc: number;
  readonly compressed: number;
  readonly size: number;
  readonly offset: number;
}

/**
 * Writes a ZIP archive (deflate, no ZIP64, UTF-8 names, no clock) to a sink piece by piece. A small entry is written whole, like {@link zipEntries}. A LARGE entry is
 * streamed: its local header carries no CRC or size (bit 3), the data goes through deflate as it is pushed, and a data descriptor with the CRC-32 and the sizes follows it, so
 * the entry is never held in memory. The compressed bytes reach the sink through a pipeline, so a slow sink (a slow client) slows the compressor and the producer down: `push` waits
 * for the compressor to drain. The sink is asynchronous; if it throws (the file passed its cap), the writer stops and the same error comes out of the next call.
 */
export class ZipStreamWriter {
  readonly #sink: (chunk: Buffer) => Promise<void> | void;
  readonly #maxEntryBytes: number;
  readonly #written: Written[] = [];
  #offset = 0;
  #failure: unknown = null;

  /**
   * @param sink Receives the bytes of the archive in order; it may throw {@link ExportTooLargeError}.
   * @param maxEntryBytes Largest uncompressed streamed entry (what ZIP holds without ZIP64 by default).
   */
  constructor(sink: (chunk: Buffer) => Promise<void> | void, maxEntryBytes: number = ZIP_MAX_BYTES) {
    this.#sink = sink;
    this.#maxEntryBytes = maxEntryBytes;
  }

  /** Gives bytes to the sink; a failure is kept (and thrown by the next call) because it can happen inside the pipeline of the compressor. */
  async #emit(chunk: Buffer): Promise<void> {
    if (this.#failure === null) {
      try {
        await this.#sink(chunk);
        this.#offset += chunk.length;
      } catch (error) {
        this.#failure = error;
      }
    }
  }

  #check(): void {
    if (this.#failure !== null) {
      throw this.#failure;
    }
  }

  /**
   * Writes a whole entry.
   *
   * @param entry The file.
   * @throws Whatever the sink threw.
   */
  async addEntry(entry: ZipEntry): Promise<void> {
    this.#check();
    const name = Buffer.from(entry.name, 'utf8');
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const fields = [u16(ZIP_VERSION), u16(ZIP_FLAGS), u16(DEFLATED), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(compressed.length), u32(entry.data.length), u16(name.length), u16(0)];
    this.#written.push({ name, flags: ZIP_FLAGS, crc, compressed: compressed.length, size: entry.data.length, offset: this.#offset });
    await this.#emit(Buffer.concat([u32(LOCAL_SIGNATURE), ...fields, name]));
    await this.#emit(compressed);
    this.#check();
  }

  /**
   * Writes an entry whose data is produced piece by piece.
   *
   * @param name Path inside the archive.
   * @param produce Pushes the data of the entry through the function it is given (each call waits until the compressor can take more).
   * @throws {ExportTooLargeError} When the entry passes what ZIP holds without ZIP64 (or the sink refuses).
   * @throws Whatever the sink or the producer threw.
   */
  async addStreamed(name: string, produce: (push: (data: Buffer) => Promise<void>) => Promise<void>): Promise<void> {
    this.#check();
    const path = Buffer.from(name, 'utf8');
    const flags = ZIP_FLAGS | FLAG_DESCRIPTOR;
    const offset = this.#offset;
    await this.#emit(Buffer.concat([u32(LOCAL_SIGNATURE), u16(ZIP_VERSION), u16(flags), u16(DEFLATED), u16(DOS_TIME), u16(DOS_DATE), u32(0), u32(0), u32(0), u16(path.length), u16(0), path]));
    this.#check();
    const deflate = createDeflateRaw();
    let compressed = 0;
    let size = 0;
    let crc = 0;
    const out = new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        compressed += chunk.length;
        void this.#emit(chunk).then(() => callback(this.#failure as Error | null));
      },
    });
    // the pipeline ends (never with an error here: a failure is kept in `#failure`) when the compressor has been ended and everything it produced is written
    const finished = pipeline(deflate, out).catch(() => undefined);
    const drained = (): Promise<void> =>
      new Promise<void>((resolve) => {
        deflate.once('drain', resolve);
        void finished.then(resolve);
      });
    try {
      await produce(async (data) => {
        this.#check();
        size += data.length;
        if (size > this.#maxEntryBytes) {
          throw new ExportTooLargeError();
        }
        crc = crc32(data, crc);
        if (!deflate.write(data)) {
          await drained();
        }
        this.#check();
      });
    } catch (error) {
      deflate.destroy();
      throw error;
    }
    deflate.end();
    await finished;
    this.#check();
    await this.#emit(Buffer.concat([u32(DESCRIPTOR_SIGNATURE), u32(crc), u32(compressed), u32(size)]));
    this.#written.push({ name: path, flags, crc, compressed, size, offset });
    this.#check();
  }

  /**
   * Writes the central directory and the end of the archive.
   *
   * @throws Whatever the sink threw.
   */
  async finish(): Promise<void> {
    this.#check();
    const directory = this.#written.map(({ name, flags, crc, compressed, size, offset }) =>
      Buffer.concat([u32(CENTRAL_SIGNATURE), u16(ZIP_VERSION), u16(ZIP_VERSION), u16(flags), u16(DEFLATED), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(compressed), u32(size), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]),
    );
    const central = Buffer.concat(directory);
    await this.#emit(central);
    await this.#emit(Buffer.concat([u32(END_SIGNATURE), u16(0), u16(0), u16(this.#written.length), u16(this.#written.length), u32(central.length), u32(this.#offset - central.length), u16(0)]));
    this.#check();
  }
}
