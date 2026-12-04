import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ReadOnlyDb } from '../db/clusters.ts';
import type { ReadOptions } from '../semantic/scope.ts';

/** Contacts read per request to the database: the ids of a chunk go in one `$in`. */
export const CONTACT_CHUNK = 1000;

/** What the CRM may know of a contact the caller can see: never a name, an address, an email, a phone number or the year of birth. */
export interface ContactFacts {
  /** Whether the contact is a minor at the instant the protected aggregates ask about (see {@link contactProjection}); always `false` without it. Known even without contact data: it is a flag, never a date or an age. */
  readonly minor: boolean;
  /** Month of the birthday (1 to 12), `null` when the contact has no birth date. Only with contact data. */
  readonly birthMonth: number | null;
  /** Day of the birthday (1 to 31), `null` when the contact has no birth date. Only with contact data. */
  readonly birthDay: number | null;
  /** Whether the contact has an email (of the person, of the company or of the account): the address itself never leaves the database. Only with contact data. */
  readonly hasEmail: boolean;
  /** Whether the contact has a phone number: the number itself never leaves the database. Only with contact data. */
  readonly hasPhone: boolean;
  /** Points held on the simple loyalty cards of the contact. Only with contact data. */
  readonly points: number;
  /** Loyalty cards of the contact (simple or advanced: every code of `fidelities`). Only with contact data. */
  readonly cards: number;
}

/** A text (or a list with one) that is not empty once trimmed. */
const hasText = (path: string): Document => ({
  $cond: [
    { $isArray: path },
    { $anyElementTrue: [{ $map: { input: path, as: 'v', in: { $and: [{ $eq: [{ $type: '$$v' }, 'string'] }, { $ne: [{ $trim: { input: { $cond: [{ $eq: [{ $type: '$$v' }, 'string'] }, '$$v', ''] } } }, ''] }] } } }] },
    { $and: [{ $eq: [{ $type: path }, 'string'] }, { $ne: [{ $trim: { input: { $cond: [{ $eq: [{ $type: path }, 'string'] }, path, ''] } } }, ''] }] },
  ],
});

/** The cards of a contact that are objects. */
const CARDS: Document = { $filter: { input: { $cond: [{ $isArray: '$fidelities' }, '$fidelities', []] }, as: 'f', cond: { $eq: [{ $type: '$$f' }, 'object'] } } };

/**
 * The stage that reads a contact: the flags that exclude it from the CRM (`trash`, `deleted`, `profilingOptOut`) and, only when `data` is true, the facts computed INSIDE the database from
 * the contact fields, so that an email address, a phone number or the year of birth never reach this process.
 *
 * @param data Whether the contact facts are wanted (the caller also has `contacts:read`).
 * @param adultsOn When given (the protected aggregates of the CRM), the month of birth is worked out only for a contact born ON OR BEFORE this instant (an adult at the end of the period): for a minor, a birth date in the future or one that is
 *   not a date it is `null`, so the age and the exact date never leave the database, and the day of birth is not read at all. The flag `minor` (born after this instant, future dates included) is worked out in the database too, with or without contact data.
 * @returns The `$project` stage.
 */
export function contactProjection(data: boolean, adultsOn?: Date): Document {
  const isDate: Document = { $eq: [{ $type: '$birthDate' }, 'date'] };
  return {
    $project: {
      _id: 1,
      ...(adultsOn === undefined ? {} : { mi: { $and: [isDate, { $gt: ['$birthDate', adultsOn] }] } }),
      out: { $or: [{ $eq: ['$trash', true] }, { $eq: ['$deleted', true] }, { $eq: ['$profilingOptOut', true] }] },
      ...(data
        ? {
            bm: { $cond: [adultsOn === undefined ? isDate : { $and: [isDate, { $lte: ['$birthDate', adultsOn] }] }, { $month: '$birthDate' }, null] },
            ...(adultsOn === undefined ? { bd: { $cond: [isDate, { $dayOfMonth: '$birthDate' }, null] } } : {}),
            he: { $or: [hasText('$email'), hasText('$companyEmail'), hasText('$account.email')] },
            hp: { $or: [hasText('$telephone'), hasText('$companyTelephone'), hasText('$account.telephone')] },
            pt: { $sum: { $map: { input: CARDS, as: 'f', in: { $cond: [{ $isNumber: '$$f.points' }, '$$f.points', 0] } } } },
            nc: { $size: CARDS },
          }
        : {}),
    },
  };
}

/** What a contact document read by {@link contactProjection} looks like. */
function factsOf(document: Document, data: boolean): ContactFacts {
  return data
    ? { minor: document['mi'] === true, birthMonth: (document['bm'] as number | null) ?? null, birthDay: (document['bd'] as number | null) ?? null, hasEmail: document['he'] === true, hasPhone: document['hp'] === true, points: document['pt'] as number, cards: document['nc'] as number }
    : { minor: document['mi'] === true, birthMonth: null, birthDay: null, hasEmail: false, hasPhone: false, points: 0, cards: 0 };
}

/**
 * The contacts the CRM may profile among the customers copied in the sales: the ones that exist, are not in the trash, are not deleted and have not opted out of profiling. A customer whose
 * contact is missing, trashed, deleted or opted out is simply not in the answer (and so is excluded from every list, card and count).
 *
 * @param db The database of the group.
 * @param ids The customer ids (24 lowercase hex characters).
 * @param data Whether the contact facts are wanted (birthday, presence of email and phone, points, cards).
 * @param options Time limit and cancellation of every read.
 * @param adultsOn See {@link contactProjection}.
 * @returns The facts of each eligible customer by id.
 */
export async function loadEligibleContacts(db: ReadOnlyDb, ids: readonly string[], data: boolean, options: ReadOptions, adultsOn?: Date): Promise<Map<string, ContactFacts>> {
  const eligible = new Map<string, ContactFacts>();
  for (let start = 0; start < ids.length; start += CONTACT_CHUNK) {
    const chunk = ids.slice(start, start + CONTACT_CHUNK).map((id) => ObjectId.createFromHexString(id));
    const documents = await db.collection('contacts').aggregate([{ $match: { _id: { $in: chunk } } }, contactProjection(data, adultsOn)], { maxTimeMS: options.maxTimeMs, signal: options.signal }).toArray();
    for (const document of documents) {
      if (document['out'] !== true) {
        eligible.set((document['_id'] as ObjectId).toHexString(), factsOf(document, data));
      }
    }
  }
  return eligible;
}
