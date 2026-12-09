import { API, backend, errorBody } from '../../../../testing/api';
import {
  cardCsvButton,
  categoryAttachResult,
  csvSaver,
  openStats,
  productPairsResult,
  productPriceTrendResult,
  productsByPlaceResult,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  stoppedProductsResult,
  viewAnswer,
} from '../../../../testing/stats';
import { StatsRow } from '../stats.types';

const BASE = `/groups/${STATS_GROUP}/stats/categories`;
const TREE_URL = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
const GROUP_URL = `${API}/v1/groups/${STATS_GROUP}`;
const BOM = '﻿';
const PERIOD = '2026-11-01_2026-11-30';
const RANGE =
  '"STATS.CARD.CSV_PERIOD";"STATS.COMPARISON.RANGE {""from"":""01/11"",""to"":""30/11""}"';

async function open(url: string) {
  const saver = csvSaver();
  const page = await openStats(url, { providers: [saver.provider] });
  backend().expectOne(TREE_URL).flush({ data: [] });
  backend()
    .expectOne(GROUP_URL)
    .flush({ data: { statsSettings: { compressProductsCategories: false } } });
  await page.settle();
  const sent = (view: string) =>
    backend()
      .match(
        (request) =>
          request.url === STATS_VIEW_URL && (request.body as { view: string }).view === view,
      )
      .filter((request) => !request.cancelled);
  return {
    ...page,
    saver,
    sent,
    button: (tag: string) => cardCsvButton(page.root.querySelector(tag)!),
    async answerCard(view: string, result: unknown) {
      sent(view)[0]!.flush(statsStreamText(viewAnswer(view, result, {}, {})));
      await page.settle();
    },
    /** Answers the query of the page, which also publishes the days of the period the files say. */
    async answerPage(results: Parameters<typeof statsAnswer>[0]) {
      backend()
        .expectOne(STATS_QUERY_URL)
        .flush(statsStreamText(statsAnswer(results)));
      await page.settle();
    },
    /** Saves the CSV of the card with its button. */
    async save(tag: string) {
      cardCsvButton(page.root.querySelector(tag)!)!.click();
      await page.settle();
      return saver.saved();
    },
  };
}

describe('the CSV of the sold by category and time slot', () => {
  const ROWS: StatsRow[] = [
    {
      rootCategory: 'c1',
      rootCategoryLabel: 'Bibite',
      timeSlot: 'Cena',
      lineRevenue: 20,
      quantity: 5,
    },
    {
      rootCategory: 'c1',
      rootCategoryLabel: 'Bibite',
      timeSlot: 'Pranzo',
      lineRevenue: 100,
      quantity: 40,
    },
    { rootCategory: 'c2', rootCategoryLabel: 'Cibo', timeSlot: null, lineRevenue: 10, quantity: 1 },
    {
      rootCategory: 'c2',
      rootCategoryLabel: 'Cibo',
      timeSlot: 'Pranzo',
      lineRevenue: 300,
      quantity: 30,
    },
  ];

  it('saves the sold and the quantity of each cell, with the totals', async () => {
    const { answerPage, button, save } = await open(BASE);
    expect(button('fc-stats-category-slots')).toBeNull();
    await answerPage({ categorySlot: statsResult(ROWS) });
    const file = await save('fc-stats-category-slots');
    expect(file.name).toBe(`stats-section-category-slots-${PERIOD}.csv`);
    expect(file.lines).toEqual([
      `${BOM}"STATS.SECTION.CATEGORY_SLOTS"`,
      RANGE,
      '',
      '"STATS.COLUMN.revenue"',
      '"STATS.COLUMN.rootCategory";"Pranzo";"Cena";"STATS.TIME_SLOT.OUTSIDE";"STATS.TOTAL"',
      '"Cibo";300,00;;10,00;310,00',
      '"Bibite";100,00;20,00;;120,00',
      '"STATS.TOTAL";400,00;20,00;10,00;430,00',
      '',
      '"STATS.COLUMN.quantity"',
      '"STATS.COLUMN.rootCategory";"Pranzo";"Cena";"STATS.TIME_SLOT.OUTSIDE";"STATS.TOTAL"',
      '"Cibo";30;;1;31',
      '"Bibite";40;5;;45',
      '"STATS.TOTAL";70;5;1;76',
      '',
    ]);
  });

  it('has no button without rows', async () => {
    const { answerPage, button } = await open(BASE);
    await answerPage({ categorySlot: statsResult([]) });
    expect(button('fc-stats-category-slots')).toBeNull();
  });
});

describe('the CSV of the cards of the products', () => {
  const url = `${BASE}?tab=products`;

  it('saves the products by store: the sold with the totals and the shares', async () => {
    const { answerCard, answerPage, save, button } = await open(url);
    expect(button('fc-stats-products-by-place')).toBeNull();
    await answerCard('productsByPlace', productsByPlaceResult());
    await answerPage({});
    const file = await save('fc-stats-products-by-place');
    expect(file.name).toBe(`stats-section-products-by-place-${PERIOD}.csv`);
    expect(file.lines.slice(3)).toEqual([
      '"STATS.COLUMN.lineRevenue"',
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"Bar Roma";"Bar Milano";"STATS.TOTAL"',
      '"C1";"Caffè";60,00;20,00;80,00',
      '"";"Cornetto";;30,00;30,00',
      '"STATS.TOTAL";"";60,00;50,00;110,00',
      '',
      '"STATS.PRODUCTS_BY_PLACE.CSV_SHARE"',
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"Bar Roma";"Bar Milano"',
      '"C1";"Caffè";75,00;25,00',
      '"";"Cornetto";;100,00',
      '',
    ]);
  });

  it('saves the price trend: the prices and the price in each period', async () => {
    const { answerCard, answerPage, save } = await open(url);
    await answerCard('productPriceTrend', productPriceTrendResult());
    await answerPage({});
    const file = await save('fc-stats-price-trend');
    expect(file.lines.slice(3)).toEqual([
      '"STATS.PRICE_TREND.AVERAGE"',
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"STATS.PRICE_TREND.AVERAGE";"STATS.PRICE_TREND.FIRST";"STATS.PRICE_TREND.LAST";"STATS.PRICE_TREND.CHANGE"',
      '"C1";"Caffè";1,10;1,00;1,20;20,00',
      '"";"Cornetto";1,50;1,50;1,50;',
      '',
      '"STATS.PRICE_TREND.CSV_PRICES"',
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"1 nov 2026";"2 nov 2026"',
      '"C1";"Caffè";1,00;1,20',
      '"";"Cornetto";;1,50',
      '',
    ]);
  });

  it.each([
    ['productsByPlace', 'fc-stats-products-by-place'],
    ['productPriceTrend', 'fc-stats-price-trend'],
  ])('has no button for %s with nothing to show, or on a failure', async (view, tag) => {
    const empty = await open(url);
    await empty.answerCard(view, null);
    expect(empty.button(tag)).toBeNull();
  });

  it('has no button on a failure', async () => {
    const { settle, button, sent } = await open(url);
    for (const view of ['productsByPlace', 'productPriceTrend']) {
      sent(view)[0]!.flush(JSON.stringify(errorBody('VALIDATION_ERROR')), {
        status: 422,
        statusText: 'VALIDATION_ERROR',
      });
    }
    await settle();
    expect(button('fc-stats-products-by-place')).toBeNull();
    expect(button('fc-stats-price-trend')).toBeNull();
  });
});

describe('the CSV of the cards of the baskets', () => {
  const url = `${BASE}?tab=baskets`;

  it('saves the stopped products with the figures and the days of the previous period', async () => {
    const { answerCard, save, button } = await open(url);
    expect(button('fc-stats-stopped-products')).toBeNull();
    await answerCard('stoppedProducts', stoppedProductsResult());
    const file = await save('fc-stats-stopped-products');
    expect(file.name).toBe(`stats-section-stopped-products-${PERIOD}.csv`);
    expect(file.lines.slice(0, 4)).toEqual([
      `${BOM}"STATS.SECTION.STOPPED_PRODUCTS"`,
      RANGE,
      '"STATS.CARD.CSV_PREVIOUS_PERIOD";"STATS.COMPARISON.RANGE {""from"":""01/10"",""to"":""30/10""}"',
      '',
    ]);
    expect(file.lines.slice(4)).toEqual([
      '"STATS.CARD.CSV_FIGURES"',
      '"STATS.SUMMARY.ITEM";"STATS.CARD.CSV_VALUE"',
      '"STATS.STOPPED_PRODUCTS.STOPPED";2',
      '"STATS.STOPPED_PRODUCTS.WAS_SELLING";70,00',
      '"STATS.STOPPED_PRODUCTS.SOLD_PRODUCTS";5',
      '',
      '"STATS.COLUMN.product"',
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"STATS.STOPPED_PRODUCTS.REVENUE";"STATS.STOPPED_PRODUCTS.QUANTITY";"STATS.STOPPED_PRODUCTS.SALES";"STATS.STOPPED_PRODUCTS.LAST"',
      '"C2";"Cornetto";60,00;40,5;12;"2026-10-28"',
      '"";"p9";10,00;2;1;""',
      '',
    ]);
  });

  it('saves the pairs of categories: the matrix of the shares and the strongest pairs', async () => {
    const { answerCard, save } = await open(url);
    await answerCard('categoryAttach', categoryAttachResult());
    const file = await save('fc-stats-category-attach');
    expect(file.lines.slice(3)).toEqual([
      '"STATS.SECTION.CATEGORY_ATTACH"',
      '"STATS.CATEGORY_ATTACH.CORNER";"Bibite";"Cibo";"STATS.CATEGORY.NONE";"STATS.CATEGORY_ATTACH.SALES";"STATS.CATEGORY_ATTACH.CSV_SHARE"',
      '"Bibite";;50,00;0,00;60;60,00',
      '"Cibo";60,00;;20,00;50;50,00',
      '"STATS.CATEGORY.NONE";0,00;100,00;;10;10,00',
      '',
      '"STATS.CATEGORY_ATTACH.PAIRS"',
      '"STATS.CATEGORY_ATTACH.FROM";"STATS.CATEGORY_ATTACH.TO";"STATS.CATEGORY_ATTACH.TOGETHER";"STATS.CATEGORY_ATTACH.ATTACH";"STATS.CATEGORY_ATTACH.LIFT"',
      '"STATS.CATEGORY.NONE";"Cibo";10;100,00;2',
      '"Cibo";"Bibite";30;60,00;1',
      '"Cibo";"STATS.CATEGORY.NONE";10;20,00;',
      '',
    ]);
  });

  it('saves the products sold together', async () => {
    const { answerCard, save } = await open(url);
    await answerCard('productPairs', productPairsResult());
    const file = await save('fc-stats-product-pairs');
    expect(file.lines.slice(3)).toEqual([
      '"STATS.SECTION.PRODUCT_PAIRS"',
      '"STATS.COLUMN.productCode";"STATS.PRODUCT_PAIRS.PRODUCT_A";"STATS.COLUMN.productCode";"STATS.PRODUCT_PAIRS.PRODUCT_B";"STATS.PRODUCT_PAIRS.TOGETHER";"STATS.PRODUCT_PAIRS.SUPPORT";"STATS.PRODUCT_PAIRS.CONFIDENCE_AB";"STATS.PRODUCT_PAIRS.CONFIDENCE_BA";"STATS.PRODUCT_PAIRS.LIFT"',
      '"C1";"Caffè";"";"Cornetto";30;15,00;37,50;50,00;1,25',
      '"C1";"Caffè";"X9";"p7";6;3,00;7,50;30,00;0,75',
      '',
    ]);
  });

  it('has no button with nothing to list: no stopped product, one category, no pair', async () => {
    const { answerCard, button } = await open(url);
    await answerCard('stoppedProducts', stoppedProductsResult({ products: [] }));
    await answerCard(
      'categoryAttach',
      categoryAttachResult({
        categories: [categoryAttachResult().categories[0]!],
        cells: [[null]],
        pairs: [],
      }),
    );
    await answerCard('productPairs', productPairsResult({ pairs: [] }));
    expect(button('fc-stats-stopped-products')).toBeNull();
    expect(button('fc-stats-category-attach')).toBeNull();
    expect(button('fc-stats-product-pairs')).toBeNull();
  });

  it('has no button when the server has no answer, or on a failure', async () => {
    const empty = await open(url);
    await empty.answerCard('stoppedProducts', null);
    await empty.answerCard('categoryAttach', null);
    await empty.answerCard('productPairs', null);
    expect(empty.button('fc-stats-stopped-products')).toBeNull();
    expect(empty.button('fc-stats-category-attach')).toBeNull();
    expect(empty.button('fc-stats-product-pairs')).toBeNull();
  });

  it('has no button while the extraction runs', async () => {
    const { button } = await open(url);
    expect(button('fc-stats-stopped-products')).toBeNull();
    expect(button('fc-stats-category-attach')).toBeNull();
    expect(button('fc-stats-product-pairs')).toBeNull();
  });
});
