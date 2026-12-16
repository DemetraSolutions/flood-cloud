import type { ObjectId } from 'mongodb';
import type { SealedTableQrSecret } from './table-qr.cipher.ts';

/** Who made or revoked a key: a backoffice user (`user`) or the server of the point of sale with its store key (`store`, the id of the store key). */
export interface TableQrActor {
  readonly kind: 'user' | 'store';
  readonly id: ObjectId;
}

/** The state of a key: only the active one makes and reads codes; a revoked one stays for the history. */
export type TableQrKeyStatus = 'active' | 'revoked';

/** A key of the QR codes of the tables of a place (`common.tableQrKeys`), as stored. */
export interface TableQrKey {
  readonly id: ObjectId;
  /** The public identifier, 8 random bytes in base64url: it is in every code and finds the key. */
  readonly kid: string;
  readonly groupId: ObjectId;
  readonly placeId: ObjectId;
  /** The secret `K` encrypted under the KEK of the server. */
  readonly secret: SealedTableQrSecret;
  /** The generation of the tables that were regenerated (a table that is not here is at 0); at most `MAX_TABLE_QR_GENERATIONS` of them. An object without prototype: read it only with `genOf`, never with `[]`. */
  readonly gens: Readonly<Record<string, number>>;
  readonly status: TableQrKeyStatus;
  readonly createdAt: Date;
  readonly createdBy: TableQrActor;
  /** When this key was made by a rotation of the previous one of the place, `null` for a key that replaced none. */
  readonly rotatedAt: Date | null;
  /** When the secret of this key was first given to the server of a point of sale (the dynamic mode), `null` while it never left the server: a key whose secret was delivered and is now used in the static mode should be rotated. */
  readonly secretDelivered: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedBy: TableQrActor | null;
}

/** A key to insert: the whole document, built by the service. */
export type NewTableQrKey = Omit<TableQrKey, 'id'>;

/** The mode of the QR codes of a place: `static` (one fixed code per table) or `dynamic` (a new code for every bill). */
export type TableQrMode = 'static' | 'dynamic';

/** A table of the configuration of a place, as the QR codes need it. */
export interface TableQrTable {
  readonly id: string;
  readonly name: string;
}

/** A room of the configuration of a place with its tables. */
export interface TableQrRoom {
  readonly id: string;
  readonly name: string;
  readonly tables: readonly TableQrTable[];
}

/** What the QR codes need to know of a place: where it is, whether the service is on and how, and its rooms. */
export interface TableQrPlace {
  readonly id: ObjectId;
  readonly name: string;
  /** Whether Flood Pay is on (`integrations.floodPay.status`). */
  readonly floodPayEnabled: boolean;
  /** Whether the payment by QR code is on (`integrations.floodPay.qrCodePayment.status`). */
  readonly qrPaymentEnabled: boolean;
  /** The mode of the codes (`integrations.floodPay.qrCodePayment.type`). */
  readonly mode: TableQrMode;
  readonly rooms: readonly TableQrRoom[];
}

/** An open bill of the new store, as the variable codes need it. */
export interface TableQrBill {
  readonly tableId: string;
  readonly billId: string;
}
