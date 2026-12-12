import { enumOf, integerString, isoDate, object, objectId, optional } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { orderedQueryShape } from '../../shared/http/ordered-list.ts';
import { withPeriodRules } from '../sales/sales.schemas.ts';
import { CLOSURES_LIST, SHIFTS_LIST, WORKSHIFTS_LIST } from './pos-records.list.ts';

/** Largest page of the lists of closures, shifts and work shifts. */
export const POS_RECORDS_MAX_LIMIT = 100;

/** Default page of the lists of closures, shifts and work shifts. */
export const POS_RECORDS_DEFAULT_LIMIT = 20;

/** The filters every list shares: the period is required and at most one year long (the rules of the sales), the company and the place can only narrow the perimeter of the role. */
const common = {
  limit: optional(integerString({ min: 1, max: POS_RECORDS_MAX_LIMIT })),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  from: optional(isoDate()),
  to: optional(isoDate()),
};

/** Query of `GET /v1/groups/{groupId}/closures`: the common filters and the operator who made the closure. Unknown parameters are refused. */
export const closuresQuery = withPeriodRules(object({ ...common, ...orderedQueryShape(CLOSURES_LIST), userId: optional(objectId()) }));

/** Query of `GET /v1/groups/{groupId}/closures.csv` (step DOC10a): the filters of the list with no pagination (the whole result is exported, up to the limit of the export). */
export const closuresCsvQuery = withPeriodRules(object({ companyId: common.companyId, placeId: common.placeId, from: common.from, to: common.to, userId: optional(objectId()) }));

/** Query of `GET /v1/groups/{groupId}/shifts.csv`, `…/shifts/movements.csv` and `…/shifts.xlsx`: the filters of the list of the shifts with no pagination (the whole result is exported, up to the limit of the export). */
export const shiftsExportQuery = withPeriodRules(object({ companyId: common.companyId, placeId: common.placeId, from: common.from, to: common.to, userId: optional(objectId()), closed: optional(enumOf(['true', 'false'] as const)) }));

/** Validated query of the export of the shifts. */
export type ShiftsExportQuery = Infer<typeof shiftsExportQuery>;

/** Validated query of the CSV export of the closures. */
export type ClosuresCsvQuery = Infer<typeof closuresCsvQuery>;

/** Validated query of the closures list. */
export type ClosuresQuery = Infer<typeof closuresQuery>;

/** Query of `GET /v1/groups/{groupId}/shifts`: the common filters, the operator of the shift and whether it is closed. */
export const shiftsQuery = withPeriodRules(object({ ...common, ...orderedQueryShape(SHIFTS_LIST), userId: optional(objectId()), closed: optional(enumOf(['true', 'false'] as const)) }));

/** Validated query of the shifts list. */
export type ShiftsQuery = Infer<typeof shiftsQuery>;

/** Query of `GET /v1/groups/{groupId}/workshifts`: the common filters and whether the work shift is still open. */
export const workshiftsQuery = withPeriodRules(object({ ...common, ...orderedQueryShape(WORKSHIFTS_LIST), open: optional(enumOf(['true', 'false'] as const)) }));

/** Validated query of the work shifts list. */
export type WorkshiftsQuery = Infer<typeof workshiftsQuery>;

/** The filters of a list of any kind, after validation. */
export type PosRecordsQuery = ClosuresQuery | ShiftsQuery | WorkshiftsQuery;

/** Path of the detail of a record; the group was already verified by the route. */
export const recordParams = object({ recordId: objectId() }, { allowUnknown: true });

/** Validated path of the detail of a record. */
export type RecordParams = Infer<typeof recordParams>;
