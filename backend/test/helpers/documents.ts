import { inflateRawSync } from 'node:zlib';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';

/**
 * Clones a document and sets values by dotted path (`undefined` removes the key), so a test states only what differs from the base.
 *
 * @param base The document to start from (not modified).
 * @param values Dotted path to value.
 */
export function withValues(base: Document, values: Readonly<Record<string, unknown>>): Document {
  const copy = structuredClone(base);
  for (const [path, value] of Object.entries(values)) {
    const keys = path.split('.');
    const last = keys.pop() as string;
    let target: Document = copy;
    for (const key of keys) {
      const next: unknown = target[key];
      target = (typeof next === 'object' && next !== null ? next : (target[key] = {})) as Document;
    }
    if (value === undefined) {
      delete target[last];
    } else {
      target[last] = value;
    }
  }
  return copy;
}

/** The id of the n-th product of the lines of an invoice of the tests. */
export const productId = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);

const taxData22 = { id: 'tax-22', value: 22, description: '', natura: '' };
const taxData10 = { id: 'tax-10', value: 10, description: '', natura: '' };

/**
 * An invoice of the legacy, whole and valid for the electronic invoice (a private customer with a tax code, two lines at 22% and 10%): every name and code is invented.
 *
 * @param values Dotted paths to change.
 */
export function invoiceDocument(values: Readonly<Record<string, unknown>> = {}): Document {
  const document = withValues(
    {
      type: 'invoice',
      date: new Date('2026-11-27T10:15:00.000Z'),
      number: 42,
      prefixSuffix: '',
      note: '',
      customerType: 1,
      discountPercentage: 0,
      discountValue: 0,
      totalTaxableWithoutDiscount: 2.54,
      totalTaxable: 2.54,
      totalTax: 0.46,
      total: 3,
      sendStatus: 'queued',
      records: [
        { name: { it: 'Caffè espresso', en: 'Espresso' }, qt: 2, categories: [], price: { price: 0.81967213, taxed: 1, tax: 22, taxData: taxData22, discount: 0 } },
        { name: { it: 'Cornetto' }, qt: 1, categories: [], price: { price: 0.90909091, taxed: 1, tax: 10, taxData: taxData10, discount: 0 } },
      ],
      fattura_elettronica: { tipo: 'TD01', progressivo_invio: 7 },
      company: {
        code: 'IT01879020517',
        code2: '01879020517',
        name: 'Bar Esempio S.r.l.',
        address: 'Via Roma 1',
        postcode: '00100',
        city: 'Roma',
        countryAreaCode: 'RM',
        currencyCode: 'EUR',
        invoicesPS: null,
        settings: { global: { discountLines: false } },
        fattura_elettronica: { hub: 'aruba', IdTrasmittente_paese: '', IdTrasmittente_codice: '', regime_fiscale: 'RF01', rea_ufficio: '', rea_numero: '', rea_capitale_sociale: '', rea_soci: '', rea_liquidazione: '' },
      },
      counterpart: {
        name: 'Mario',
        surname: 'Rossi',
        code: 'RSSMRA80A01H501U',
        address: 'Via Milano 10',
        postcode: '20100',
        city: 'Milano',
        countryCode: 'IT',
        countryAreaCode: 'MI',
        fattura_elettronica: { formato_trasmissione: 'FPR12', identificativo: 'CD', codice_destinatario: 'abcdefg', pec: '', riferimento_amministrazione: '' },
      },
    },
    values,
  );
  // Ids are made after the copy, which would turn an `ObjectId` into a plain object: the first lines are products `0e…01`, `0e…02`.
  if (Array.isArray(document['records'])) {
    document['records'] = document['records'].map((line: unknown, index: number) => (typeof line === 'object' && line !== null && (line as Document)['_id'] === undefined ? { ...line, _id: productId(index + 1) } : line));
  }
  return document;
}

/** One entry of a ZIP archive as {@link readZip} reads it. */
export interface ReadEntry {
  readonly name: string;
  readonly method: number;
  readonly data: Buffer;
  readonly checksum: number;
}

/**
 * A minimal ZIP reader for the tests: finds the end of the central directory, walks the central entries, reads each local entry and inflates it. It checks what the standard needs for every reader (the signatures, the sizes, the offsets), so a malformed archive throws.
 *
 * @param zip The archive.
 */
export function readZip(zip: Buffer): ReadEntry[] {
  const end = zip.length - 22;
  if (zip.readUInt32LE(end) !== 0x06054b50) {
    throw new Error('no end of central directory');
  }
  const count = zip.readUInt16LE(end + 10);
  let position = zip.readUInt32LE(end + 16);
  if (position + zip.readUInt32LE(end + 12) !== end) {
    throw new Error('the directory does not end where the end record starts');
  }
  const entries: ReadEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(position) !== 0x02014b50) {
      throw new Error('bad central header');
    }
    const method = zip.readUInt16LE(position + 10);
    const checksum = zip.readUInt32LE(position + 16);
    const compressed = zip.readUInt32LE(position + 20);
    const size = zip.readUInt32LE(position + 24);
    const nameLength = zip.readUInt16LE(position + 28);
    const offset = zip.readUInt32LE(position + 42);
    const name = zip.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    if (zip.readUInt32LE(offset) !== 0x04034b50 || zip.readUInt16LE(offset + 26) !== nameLength) {
      throw new Error('bad local header');
    }
    const start = offset + 30 + nameLength;
    const body = zip.subarray(start, start + compressed);
    const data = method === 8 ? inflateRawSync(body) : body;
    if (data.length !== size) {
      throw new Error('bad size');
    }
    entries.push({ name, method, data: Buffer.from(data), checksum });
    position += 46 + nameLength;
  }
  return entries;
}
