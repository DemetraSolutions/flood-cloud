import {
  categoryText,
  deviceText,
  planText,
  roleText,
  shareText,
  shortMonth,
  singleSeries,
  statKeyText,
  sum,
} from './activations-stats.types';

const t = (key: string, params?: Record<string, string | number>) =>
  params === undefined ? key : `${key} ${JSON.stringify(params)}`;
const NBSP = /\s/g;

describe('statKeyText', () => {
  it.each([
    ['plan:enterprice', 'ACTIVATIONS.ITEM.PLAN {"plan":"enterprice"}'],
    ['plan:', 'ACTIVATIONS.ITEM.NO_PLAN'],
    ['extraDesk', 'PRICE_SERVICE.EXTRA_DESK'],
    ['kiosk', 'PRICE_SERVICE.KIOSK'],
    ['fliteAccount', 'PRICE_SERVICE.FLITE_ACCOUNT'],
    ['floodPay', 'PRICE_SERVICE.FLOOD_PAY'],
    ['qodeup', 'ACTIVATIONS.PROVIDER.QODEUP'],
    ['statmanager', 'ACTIVATIONS.PROVIDER.STATMANAGER'],
    ['somethingNew', 'somethingNew'],
  ])('writes %s', (key, text) => {
    expect(statKeyText(t, key)).toBe(text);
  });
});

describe('planText', () => {
  it('names a plan and a place with no plan', () => {
    expect(planText(t, 'basic')).toBe('ACTIVATIONS.ITEM.PLAN {"plan":"basic"}');
    expect(planText(t, null)).toBe('ACTIVATIONS.ITEM.NO_PLAN');
  });
});

describe('roleText', () => {
  it('translates a known role and shows an unknown one as it is', () => {
    expect(roleText(t, 'CA')).toBe('ROLE.CA');
    expect(roleText(t, 'X')).toBe('X');
    expect(roleText(t, 'toString')).toBe('toString');
  });
});

describe('deviceText', () => {
  it('translates a known type, `unknown`, and shows any other as it is', () => {
    expect(deviceText(t, 'room-handheld')).toBe('DIAGNOSTICS.TYPE.ROOM_HANDHELD');
    expect(deviceText(t, 'unknown')).toBe('ACTIVATIONS.STATS.DEVICE_UNKNOWN');
    expect(deviceText(t, 'printer')).toBe('printer');
  });
});

describe('categoryText', () => {
  it('translates the five categories and shows an unknown one as it is', () => {
    expect(categoryText(t, 'plans')).toBe('ACTIVATIONS.STATS.CATEGORY.PLANS');
    expect(categoryText(t, 'modules')).toBe('ACTIVATIONS.STATS.CATEGORY.MODULES');
    expect(categoryText(t, 'flite')).toBe('ACTIVATIONS.STATS.CATEGORY.FLITE');
    expect(categoryText(t, 'other')).toBe('other');
  });
});

describe('shareText', () => {
  it('writes a share with one decimal and 0% when there is nothing to share', () => {
    expect(shareText(1, 8, 'it').replace(NBSP, ' ')).toBe('12,5%');
    expect(shareText(1, 1, 'it')).toBe('100%');
    expect(shareText(0, 0, 'it')).toBe('0%');
  });
});

describe('shortMonth, sum, singleSeries', () => {
  it('writes a month in short form', () => {
    expect(shortMonth('2026-12', 'it')).toMatch(/dic/);
    expect(shortMonth('2026-12', 'it')).toMatch(/26/);
  });

  it('adds up numbers', () => {
    expect(sum([])).toBe(0);
    expect(sum([1, 2, 3])).toBe(6);
  });

  it('builds a chart with one series, with labels only when given', () => {
    expect(singleSeries(['a'], 'n', [1])).toEqual({
      categories: ['a'],
      series: [{ name: 'n', values: [1] }],
    });
    expect(singleSeries(['a'], 'n', [1], ['5%']).series[0].labels).toEqual(['5%']);
  });
});
