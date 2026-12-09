import { batchBody, editorQuery, failureText, needsPlace } from './deferred-invoices-support';
import { CandidateGroup, GroupFailure, groupKey } from './deferred-invoices.types';

function group(over: Partial<CandidateGroup> = {}): CandidateGroup {
  return {
    company: { id: 'c1', name: 'Bar' },
    customer: { id: 'k1', name: 'Acme', type: 'company' },
    count: 2,
    total: 10,
    unpaid: 10,
    placeIds: ['p1'],
    firstDate: '2026-11-01T00:00:00.000Z',
    lastDate: '2026-11-02T00:00:00.000Z',
    ids: ['s1', 's2'],
    truncated: false,
    ...over,
  };
}

const failure = (status: number, details: GroupFailure['details'] = [], code = 'VALIDATION_ERROR'): GroupFailure => ({ code, status, details });

describe('failureText', () => {
  it.each([
    [failure(404), 'NOT_FOUND'],
    [failure(409, [{ field: 'ids.0', issue: 'invalid' }]), 'CONFLICT'],
    [failure(500, [], 'INTERNAL_ERROR'), 'UNEXPECTED'],
    [failure(503, [], 'SERVICE_UNAVAILABLE'), 'UNEXPECTED'],
    [failure(422, [{ field: 'payments', issue: 'required' }]), 'PAYMENTS_REQUIRED'],
    [failure(422, [{ field: 'placeId', issue: 'required' }]), 'PLACE_REQUIRED'],
    [failure(422, [{ field: 'payments.details.0.amount', issue: 'mismatch' }]), 'PAYMENTS_INVALID'],
    [failure(422, [{ field: 'ids.3', issue: 'canceled' }]), 'SOURCE_CANCELED'],
    [failure(422, [{ field: 'ids.0', issue: 'companyMismatch' }]), 'SOURCE_COMPANY_MISMATCH'],
    [failure(422, [{ field: 'ids.0', issue: 'adjustmentMismatch' }]), 'SOURCE_ADJUSTMENT_MISMATCH'],
    [failure(422, [{ field: 'ids.0', issue: 'tooManyLines' }]), 'SOURCE_TOO_MANY_LINES'],
    [failure(422, [{ field: 'ids.12', issue: 'incorrect' }]), 'SOURCE_INCORRECT'],
  ])('explains %j', (input, name) => {
    expect(failureText(input)).toEqual({ key: `DEFERRED_INVOICES.FAILURE.${name}` });
  });

  it('shows the first detail of a refusal it does not know, or the code when there is none', () => {
    expect(failureText(failure(422, [{ field: 'documentType', issue: 'notAllowed' }]))).toEqual({ key: 'DEFERRED_INVOICES.FAILURE.INVALID', params: { detail: 'documentType: notAllowed' } });
    expect(failureText(failure(422, [{ field: 'ids.0', issue: 'weird' }]))).toEqual({ key: 'DEFERRED_INVOICES.FAILURE.INVALID', params: { detail: 'ids.0: weird' } });
    expect(failureText(failure(422))).toEqual({ key: 'DEFERRED_INVOICES.FAILURE.INVALID', params: { detail: 'VALIDATION_ERROR' } });
  });
});

describe('batchBody', () => {
  it('names the company, the customer and the sources of each group', () => {
    expect(batchBody('receipts', [group()], { date: '', prefixSuffix: '', places: {} })).toEqual({ source: 'receipts', groups: [{ companyId: 'c1', contactId: 'k1', ids: ['s1', 's2'] }] });
  });

  it('adds the day (at noon UTC), the sectional and the place chosen', () => {
    const second = group({ company: { id: 'c2', name: null }, customer: { id: 'k2', name: null, type: null }, placeIds: ['p1', 'p2'] });
    const body = batchBody('deliveries', [group(), second], { date: '2026-12-01', prefixSuffix: ' B ', places: { [groupKey(second)]: 'p2' } });
    expect(body.groups[0]).toEqual({ companyId: 'c1', contactId: 'k1', ids: ['s1', 's2'], prefixSuffix: 'B', date: '2026-12-01T12:00:00.000Z' });
    expect(body.groups[1]).toMatchObject({ placeId: 'p2' });
  });

  it('leaves out a place left empty and a day that is not one', () => {
    const body = batchBody('charges', [group()], { date: 'x', prefixSuffix: '  ', places: { [groupKey(group())]: '' } });
    expect(body.groups[0]).not.toHaveProperty('placeId');
    expect(body.groups[0]).not.toHaveProperty('date');
    expect(body.groups[0]).not.toHaveProperty('prefixSuffix');
  });
});

describe('needsPlace', () => {
  it('waits for a point of sale only for the groups that have several', () => {
    const several = group({ placeIds: ['p1', 'p2'] });
    expect(needsPlace([group()], {})).toBe(false);
    expect(needsPlace([several], {})).toBe(true);
    expect(needsPlace([several], { [groupKey(several)]: '' })).toBe(true);
    expect(needsPlace([several], { [groupKey(several)]: 'p2' })).toBe(false);
  });
});

describe('editorQuery', () => {
  it('names the delivery notes or the sales', () => {
    expect(editorQuery('deliveries', ['a', 'b'])).toEqual({ deliveryIds: 'a,b' });
    expect(editorQuery('receipts', ['a'])).toEqual({ saleIds: 'a' });
    expect(editorQuery('charges', ['a'])).toEqual({ saleIds: 'a' });
  });
});
