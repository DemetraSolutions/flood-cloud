import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';

/** What a read of the fLite accounts is narrowed to by the dealer: every dealer, the accounts with no dealer, or one dealer. */
export type FliteDealerTarget = { readonly kind: 'all' } | { readonly kind: 'none' } | { readonly kind: 'dealer'; readonly id: ObjectId };

/**
 * The text of an id as the legacy may have stored a `dealerId` (the legacy fLite service sometimes saved the hexadecimal text instead of the `ObjectId`): lower case only, the form `ObjectId.toHexString()` gives. SECURITY: the reader
 * ({@link dealerIdOf}) and the filters ({@link dealerFilter}) must agree on what is a dealer, otherwise an account could count for a dealer in the PSA's view and billing while that dealer's own filter misses it (or the reverse). A text
 * in upper case is therefore no dealer anywhere: it is an account with no dealer.
 */
const HEX_ID = '^[0-9a-f]{24}$';

/**
 * The dealer an account belongs to, read tolerantly: an `ObjectId`, or the hexadecimal text of one (the legacy stored both).
 *
 * @param raw The stored `dealerId`, of unknown type.
 * @returns The dealer, or `null` for an account with no dealer (absent, `null` or anything that is not an id).
 */
export function dealerIdOf(raw: unknown): ObjectId | null {
  if (raw instanceof ObjectId) {
    return raw;
  }
  return typeof raw === 'string' && new RegExp(HEX_ID).test(raw) ? ObjectId.createFromHexString(raw) : null;
}

/**
 * The condition on the dealer of an account, built by the server only (never from a client value): the dealer is matched as an `ObjectId` and as its text, and "no dealer" is everything that is neither.
 *
 * @param target Which accounts.
 * @returns A MongoDB filter (`{}` for every account).
 */
export function dealerFilter(target: FliteDealerTarget): Filter<Document> {
  if (target.kind === 'all') {
    return {};
  }
  if (target.kind === 'dealer') {
    return { dealerId: { $in: [target.id, target.id.toHexString()] } };
  }
  return { $nor: [{ dealerId: { $type: 'objectId' } }, { dealerId: { $regex: HEX_ID } }] };
}
