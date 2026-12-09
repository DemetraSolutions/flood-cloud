import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../../core/i18n/dictionary';
import { ABC_CHOICES, CATEGORIES_TABS, CATEGORIES_VIEWS } from './categories-views';

const dictionary = flattenDictionary(
  JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
);

describe('the texts of the categories page', () => {
  it.each(CATEGORIES_TABS)('has the tab %s', (tab) => {
    expect(dictionary.get(`STATS.CATEGORIES.TAB.${tab}`)).toBeTruthy();
  });

  it.each(CATEGORIES_TABS)('has the title of the report and the sections of %s', (tab) => {
    const view = CATEGORIES_VIEWS[tab];
    expect(dictionary.get(view.title)).toBeTruthy();
    for (const section of view.sections) {
      expect(dictionary.get(section.title)).toBeTruthy();
      if ('note' in section && section.note !== undefined) {
        expect(dictionary.get(section.note)).toBeTruthy();
      }
    }
  });

  it.each(ABC_CHOICES)('has the name of the measure %s of the ABC analysis', (measure) => {
    expect(dictionary.get(`STATS.ABC.MEASURE.${measure}`)).toBeTruthy();
  });

  it.each([
    ...[
      'MEASURE_LABEL',
      'CLASS.A',
      'CLASS.B',
      'CLASS.C',
      'PRODUCTS',
      'SHARES',
      'SHARE',
      'CUMULATIVE',
      'CLASS_HEADER',
      'GUIDE',
      'REST',
      'REST_CUT',
      'REST_ONLY',
      'TRUNCATED',
      'EXCLUDED',
      'NEGATIVES',
    ].map((key) => `STATS.ABC.${key}`),
    ...[
      'MARGINALITY',
      'MARGIN',
      'MEDIAN_REVENUE',
      'MEDIAN_MARGINALITY',
      'EXCLUDED',
      'TRUNCATED',
      'REVIEW',
      'REVIEW_NOTE',
      'RANKING',
    ].map((key) => `STATS.MARGINS.${key}`),
    ...[
      'UP',
      'DOWN',
      'UP_TITLE',
      'DOWN_TITLE',
      'REFERENCE',
      'CURRENT',
      'DIFFERENCE',
      'CHANGE',
      'GONE',
      'TRUNCATED',
      'OFF_TITLE',
      'OFF_MESSAGE',
      'TURN_ON',
    ].map((key) => `STATS.GROWTH.${key}`),
    ...['STOPPED_PRODUCTS', 'CATEGORY_ATTACH', 'PRODUCT_PAIRS'].map(
      (key) => `STATS.SECTION.${key}`,
    ),
    ...[
      'NOTE',
      'STOPPED',
      'WAS_SELLING',
      'SOLD_PRODUCTS',
      'TRUNCATED',
      'REVENUE',
      'QUANTITY',
      'SALES',
      'LAST',
      'EMPTY',
      'EMPTY_NO_HISTORY',
    ].map((key) => `STATS.STOPPED_PRODUCTS.${key}`),
    ...[
      'NOTE',
      'TRUNCATED',
      'CORNER',
      'SALES',
      'PAIRS',
      'NO_PAIRS',
      'FROM',
      'TO',
      'TOGETHER',
      'ATTACH',
      'LIFT',
      'EMPTY',
    ].map((key) => `STATS.CATEGORY_ATTACH.${key}`),
    ...[
      'NOTE',
      'TRUNCATED',
      'PRODUCT_A',
      'PRODUCT_B',
      'TOGETHER',
      'SUPPORT',
      'CONFIDENCE_AB',
      'CONFIDENCE_BA',
      'LIFT',
      'EMPTY',
    ].map((key) => `STATS.PRODUCT_PAIRS.${key}`),
    'STATS.CATEGORIES.REPORT_TITLE.ABC',
    'STATS.CATEGORIES.REPORT_TITLE.MARGINS',
    'STATS.CATEGORIES.REPORT_TITLE.GROWTH',
  ])('has the text %s', (key) => {
    expect(dictionary.get(key)).toBeTruthy();
  });
});
