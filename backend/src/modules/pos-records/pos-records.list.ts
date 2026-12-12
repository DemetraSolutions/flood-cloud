import type { ListConfig } from '../../shared/http/list.ts';
import type { PosRecordKind } from './pos-records.kinds.ts';

const date = (field: string) => Object.freeze({ field, kind: 'date' as const });
const amount = (field: string) => Object.freeze({ field, kind: 'number' as const });
const text = (field: string) => Object.freeze({ field, kind: 'string' as const });

/**
 * How the list of the closures is sorted: by `date` (the index of the list, read backwards for the ascending order), by the amounts and counts the table shows (`amount`, `receiptsNumber`, `receiptsTotal`, `refundedReceiptsTotal`, `canceledReceiptsNumber`, `canceledReceiptsTotal`) and by `cashDesk` (the name of
 * the cash register). The company, the place and the operator are shown by name but stored as ids, so they cannot be sorted by without a join. A closure without the value sorts as one without it: first when ascending, last when descending. The default is `-date`.
 */
export const CLOSURES_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    date: date('date'),
    amount: amount('amount'),
    receiptsNumber: amount('receiptsNumber'),
    receiptsTotal: amount('receiptsTotal'),
    refundedReceiptsTotal: amount('refoundedReceiptsTotal'),
    canceledReceiptsNumber: amount('canceledReceiptsNumber'),
    canceledReceiptsTotal: amount('canceledReceiptsTotal'),
    cashDesk: text('settings.name'),
  }),
  defaultSort: '-date',
  searchFields: Object.freeze([]),
});

/**
 * How the list of the cash shifts is sorted: by `start` (the index of the list, read backwards for the ascending order), by `end`, by the three counts of the cash (`startCashFound`, `cashFound`, `endCashFound`) and by `cashDesk`. The operator is shown by name but stored as an id, and the entries and
 * exits are summed from the movements of the shift, so they cannot be sorted by. A shift without the value (an open one has no `end`) sorts as one without it: first when ascending, last when descending. The default is `-start`.
 */
export const SHIFTS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    start: date('start'),
    end: date('end'),
    startCashFound: amount('startCashFound'),
    cashFound: amount('cashFound'),
    endCashFound: amount('endCashFound'),
    cashDesk: text('settings.name'),
  }),
  defaultSort: '-start',
  searchFields: Object.freeze([]),
});

/** How the list of the work shifts is sorted: by `start` (the index of the list, read backwards for the ascending order), by `end` (open ones have none) and by `name`. The default is `-start`. */
export const WORKSHIFTS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({ start: date('start'), end: date('end'), name: text('name') }),
  defaultSort: '-start',
  searchFields: Object.freeze([]),
});

/** The list description of each kind of record. */
export const POS_RECORD_LISTS: Readonly<Record<PosRecordKind, ListConfig>> = Object.freeze({ closure: CLOSURES_LIST, shift: SHIFTS_LIST, workshift: WORKSHIFTS_LIST });

/** The sort the index of the list serves for each kind of record: the date of a closure, the start of a shift. */
export const POS_RECORD_INDEXED_SORTS: Readonly<Record<PosRecordKind, string>> = Object.freeze({ closure: 'date', shift: 'start', workshift: 'start' });
