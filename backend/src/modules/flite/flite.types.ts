import type { ObjectId } from 'mongodb';

/** The sectors an fLite store may be in, exactly as the legacy saves them. */
export const FLITE_SECTORS = Object.freeze(['Retail', 'Beauty & Wellness', 'Food & Beverage', 'Servizi', 'Altro'] as const);

/** A sector of an fLite store. */
export type FliteSector = (typeof FLITE_SECTORS)[number];

/** The company of an fLite account (the first of its `companies`, the only one the fLite app uses). A text the stored document lacks is `null`. */
export interface FliteCompany {
  readonly id: string | null;
  readonly companyName: string | null;
  readonly vatNumber: string | null;
  readonly fiscalCode: string | null;
  readonly address: string | null;
  readonly zipCode: string | null;
  readonly city: string | null;
  /** The province code (the legacy `provinceId`). */
  readonly province: string | null;
}

/** The store of an fLite account (the first store of its first company). */
export interface FliteStore {
  readonly id: string | null;
  readonly name: string | null;
  readonly address: string | null;
  readonly zipCode: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly sectors: readonly string[];
}

/** An fLite account read from the shared legacy collection, tolerantly: the password and the sessions of the app are never part of it. */
export interface FliteAccount {
  /** The `_id` of the document. */
  readonly id: ObjectId;
  /** The dealer the account is assigned to, `null` for none. */
  readonly dealerId: ObjectId | null;
  readonly email: string;
  readonly name: string | null;
  readonly surname: string | null;
  readonly status: boolean;
  readonly demo: boolean;
  readonly subscriptionExpiration: Date | null;
  readonly createdAt: Date | null;
  /** The date of the last change made through the backoffice (`updateDate`), `null` when there was none. */
  readonly updatedAt: Date | null;
  /** `null` when the document has no company. */
  readonly company: FliteCompany | null;
  /** `null` when the document has no store. */
  readonly store: FliteStore | null;
}
