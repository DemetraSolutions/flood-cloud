import { crc32, deflateRawSync } from 'node:zlib';

/** One file of an archive: its name (ASCII, no path) and its content. */
export interface ZipEntry {
  readonly name: string;
  readonly data: Buffer;
}

/** The most entries an archive holds (the classic format has no more: there is no ZIP64 here). */
export const ZIP_MAX_ENTRIES = 1000;

/** Signatures of the three records the format is made of. */
const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;

/** Bit 11 of the flags: the names are UTF-8. */
const UTF8_NAMES = 0x0800;

/** The compression methods the writer uses: stored and deflated. */
const STORED = 0;
const DEFLATED = 8;

/** `needed to extract` and `made by` version: 2.0, the one of deflate. */
const VERSION = 20;

/** The date and the time of a file in the MS-DOS format (year from 1980, seconds in steps of two). */
function dosStamp(moment: Date): { readonly time: number; readonly date: number } {
  const year = Math.max(moment.getUTCFullYear(), 1980);
  return {
    time: (moment.getUTCHours() << 11) | (moment.getUTCMinutes() << 5) | (moment.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((moment.getUTCMonth() + 1) << 5) | moment.getUTCDate(),
  };
}

/**
 * Writes an archive in the classic ZIP format with `node:zlib` alone (no library): each file is deflated, or stored when deflating would not make it smaller, with its CRC-32. There is no ZIP64 (no file or archive of 4 GiB or more, no more than
 * {@link ZIP_MAX_ENTRIES} entries: the caller limits its input long before), no encryption and no comment. The names are written in UTF-8 and checked: a name that could escape the folder it is extracted into (a separator, `..`, a control character) is refused.
 *
 * @param entries The files, in the order they are written.
 * @param modified The time every file is stamped with.
 * @returns The archive.
 * @throws {RangeError} On more than {@link ZIP_MAX_ENTRIES} entries, or on a name that is empty, longer than 255 bytes, repeated, or has a path separator, a `..` or a control character.
 */
export function createZip(entries: readonly ZipEntry[], modified: Date): Buffer {
  if (entries.length > ZIP_MAX_ENTRIES) {
    throw new RangeError('Too many entries for a ZIP archive');
  }
  const stamp = dosStamp(modified);
  const seen = new Set<string>();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    if (name.length === 0 || name.length > 255 || seen.has(entry.name) || /[\\/\u0000-\u001F\u007F]/.test(entry.name) || entry.name === '.' || entry.name.startsWith('..')) {
      throw new RangeError('Invalid name for a ZIP entry');
    }
    seen.add(entry.name);
    const deflated = deflateRawSync(entry.data);
    const method = deflated.length < entry.data.length ? DEFLATED : STORED;
    const body = method === DEFLATED ? deflated : entry.data;
    const checksum = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_HEADER, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_HEADER, 0);
    central.writeUInt16LE(VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    // Extra field, comment, disk number, internal and external attributes: none.
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_DIRECTORY, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
