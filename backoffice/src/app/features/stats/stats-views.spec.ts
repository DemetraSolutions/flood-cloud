import { statsAnswer, viewAnswer, viewCompareAnswer } from '../../../testing/stats';
import { isViewResponse, viewAnswerOf, viewRequestOf } from './stats-views';

describe('viewRequestOf', () => {
  const body = {
    period: 'thisMonth',
    fromTime: '08:00',
    places: ['p1'],
    // what the page adds to count: the server fixes the filters of its views
    filters: { freeProduct: 'exclude' },
  } as const;

  it('sends the view, its parameters and the perimeter of the page, never its filters', () => {
    expect(viewRequestOf({ view: 'abc', params: { measure: 'margin' } }, body, null)).toEqual({
      view: 'abc',
      params: { measure: 'margin' },
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
    });
    expect(viewRequestOf({ view: 'margins' }, body, 'previous')).toEqual({
      view: 'margins',
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
    });
  });

  it('asks the growth only against a reference, which goes in the body', () => {
    expect(viewRequestOf({ view: 'growth' }, body, null)).toBeNull();
    expect(viewRequestOf({ view: 'growth' }, body, 'previousYear')).toEqual({
      view: 'growth',
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
      reference: 'previousYear',
    });
  });
});

describe('viewAnswerOf', () => {
  it('reads a view of one period as the plain answer of its only side', () => {
    const response = viewAnswer('abc', { lines: [] });
    expect(isViewResponse(response)).toBe(true);
    expect(viewAnswerOf(response)).toEqual({
      meta: response.meta,
      comparison: null,
      model: { lines: [] },
    });
  });

  it('reads a view of two sides as side B and the comparison of the two, with no queries', () => {
    const response = viewCompareAnswer('growth', null);
    const answer = viewAnswerOf(response);
    const meta = response.meta as { a: unknown; b: unknown };
    expect(answer.meta).toBe(meta.b);
    expect(answer.comparison).toEqual({ a: meta.a, b: meta.b, queries: {} });
    expect(answer.model).toBeNull();
  });

  it('does not take a plain answer for a view', () => {
    expect(isViewResponse(statsAnswer({}))).toBe(false);
  });
});
