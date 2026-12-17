import { resolutionBody } from '../table-qr/table-qr.schemas.ts';
import type { ResolutionBody } from '../table-qr/table-qr.schemas.ts';

/** Body of the read of a bill: the code of the table, exactly as the resolution takes it (any text up to 256 characters: a code that is not one is the same `404`). */
export const billBody = resolutionBody;

/** Validated body of the read of a bill. */
export type BillBody = ResolutionBody;
