import { API, backend, failStream } from '../../../../testing/api';
import {
  cardCsvButton,
  compareResult,
  csvSaver,
  dailyExtras,
  openStats,
  placePoint,
  placesProfileResult,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsStreamText,
  viewAnswer,
  viewCompareAnswer,
  yearSeasonalityResult,
} from '../../../../testing/stats';
import { DailyResult } from '../stats-views';

const BASE = `/groups/${STATS_GROUP}/stats/sales`;
const PERIOD = '2026-11-01_2026-11-30';
const BOM = '\uFEFF';
const RANGE =
  '"STATS.CARD.CSV_PERIOD";"STATS.COMPARISON.RANGE {""from"":""01/11"",""to"":""30/11""}"';

/** The result of the view `salesByDay` with what the cards of the days read. */
function daily(): DailyResult {
  return {
    measure: 'revenue',
    window: 7,
    period: { from: '2026-11-01', to: '2026-11-30' },
    days: [],
    calendar: { weeks: ['2026-10-26'], rows: Array.from({ length: 7 }, () => [null]) },
    ...dailyExtras(),
  };
}

async function open(url: string) {
  const saver = csvSaver();
  const page = await openStats(url, { providers: [saver.provider] });
  const card = (tag: string) => page.root.querySelector(tag)!;
  return {
    ...page,
    saver,
    /** The "Esporta CSV" button of the card, `null` when it has none. */
    button: (tag: string) => cardCsvButton(card(tag)),
    async answer(view: string, model: unknown, request = backend().expectOne(STATS_VIEW_URL)) {
      request.flush(statsStreamText(viewAnswer(view, model, {}, {})));
      await page.settle();
    },
    /** Saves the CSV of the card with its button. */
    async save(tag: string) {
      cardCsvButton(card(tag))!.click();
      await page.settle();
      return saver.saved();
    },
  };
}

describe('the CSV of the cards of the days', () => {
  it('saves the average weekday with the raw values and no button before there is data', async () => {
    const { answer, button, save, saver } = await open(`${BASE}?tab=daily`);
    // The extraction runs: nothing to export yet.
    expect(button('fc-stats-weekday-profile')).toBeNull();
    await answer('salesByDay', daily());
    expect(button('fc-stats-weekday-profile')!.textContent).toContain(
      'SHARED.WIDGET_CARD.EXPORT_CSV',
    );
    const file = await save('fc-stats-weekday-profile');
    expect(file.type).toBe('text/csv;charset=utf-8');
    expect(file.name).toBe(`stats-section-weekday-profile-${PERIOD}.csv`);
    expect(file.lines).toEqual([
      `${BOM}"STATS.SECTION.WEEKDAY_PROFILE"`,
      RANGE,
      '',
      '"STATS.SECTION.WEEKDAY_PROFILE"',
      '"STATS.COLUMN.weekday";"STATS.WEEKDAY_PROFILE.DAYS";"STATS.WEEKDAY_PROFILE.AVERAGE_REVENUE";"STATS.WEEKDAY_PROFILE.AVERAGE_SALES";"STATS.COLUMN.averageTicket"',
      '"STATS.CODE.weekday.1";4;100,00;10;10,00',
      '"STATS.CODE.weekday.2";0;;;',
      '"STATS.CODE.weekday.3";4;100,00;10;10,00',
      '"STATS.CODE.weekday.4";4;100,00;10;10,00',
      '"STATS.CODE.weekday.5";4;100,00;10;10,00',
      '"STATS.CODE.weekday.6";4;100,00;10;10,00',
      '"STATS.CODE.weekday.7";4;100,00;10;10,00',
      '',
    ]);
    expect(saver.count()).toBe(1);
  });

  it('saves the anomalous days with the deviation in percent, and has no button when there is none', async () => {
    const { answer, save, button } = await open(`${BASE}?tab=daily`);
    await answer('salesByDay', daily());
    const file = await save('fc-stats-anomalies');
    expect(file.name).toBe(`stats-section-anomalies-${PERIOD}.csv`);
    expect(file.lines.slice(4)).toEqual([
      '"STATS.COLUMN.day";"STATS.COLUMN.weekday";"STATS.COLUMN.revenue";"STATS.ANOMALIES.EXPECTED";"STATS.ANOMALIES.DEVIATION"',
      '"7 nov 2026";"STATS.CODE.weekday.6";150,00;100,00;50,00',
      '"9 nov 2026";"STATS.CODE.weekday.1";60,00;100,00;-40,00',
      '',
    ]);
    expect(button('fc-stats-anomalies')).not.toBeNull();
  });

  it('has no button for a period without an anomalous day', async () => {
    const { answer, button, root } = await open(`${BASE}?tab=daily`);
    await answer('salesByDay', { ...daily(), anomalies: [] });
    expect(root.querySelector('fc-stats-anomalies fc-empty-state')).not.toBeNull();
    expect(button('fc-stats-anomalies')).toBeNull();
    expect(button('fc-stats-weekday-profile')).not.toBeNull();
  });

  it('has no button on a failure', async () => {
    const { button, settle } = await open(`${BASE}?tab=daily`);
    failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR');
    await settle();
    expect(button('fc-stats-weekday-profile')).toBeNull();
    expect(button('fc-stats-anomalies')).toBeNull();
  });
});

describe('the CSV of the cards of the stores', () => {
  it('saves the scatter with the sales, the ticket and the sold of each store', async () => {
    const { answer, save, button } = await open(`${BASE}?tab=places`);
    expect(button('fc-stats-places-scatter')).toBeNull();
    await answer('placesProfile', placesProfileResult());
    const file = await save('fc-stats-places-scatter');
    expect(file.name).toBe(`stats-section-places-scatter-${PERIOD}.csv`);
    expect(file.lines.slice(4)).toEqual([
      '"STATS.COLUMN.place";"STATS.COLUMN.salesCount";"STATS.COLUMN.averageTicket";"STATS.COLUMN.revenue"',
      '"Bar Roma";10;5,00;50,00',
      '"Bar Milano";30;8,00;240,00',
      '',
    ]);
  });

  it('saves the articles per sale of each store, without a comparison', async () => {
    const { answer, save } = await open(`${BASE}?tab=places`);
    await answer('placesProfile', placesProfileResult());
    const file = await save('fc-stats-items-per-sale');
    expect(file.name).toBe(`stats-section-items-per-sale-${PERIOD}.csv`);
    expect(file.lines.slice(4)).toEqual([
      '"STATS.COLUMN.place";"STATS.COLUMN.itemsPerSale"',
      '"Bar Roma";2,5',
      '"Bar Milano";2',
      '',
    ]);
  });

  it('saves the reference and the change of each store when comparing', async () => {
    const saver = csvSaver();
    const page = await openStats(`${BASE}?tab=places&vs=year`, { providers: [saver.provider] });
    const reference = placesProfileResult({
      points: [placePoint({ itemsPerSale: 2 })],
    });
    backend()
      .expectOne(STATS_VIEW_URL)
      .flush(
        statsStreamText(
          viewCompareAnswer(
            'placesProfile',
            placesProfileResult(),
            { places: compareResult([]), creditNotes: compareResult([]) },
            reference,
          ),
        ),
      );
    await page.settle();
    cardCsvButton(page.root.querySelector('fc-stats-items-per-sale')!)!.click();
    expect(saver.saved().lines.slice(4)).toEqual([
      '"STATS.COLUMN.place";"STATS.COLUMN.itemsPerSale";"STATS.ITEMS_PER_SALE.REFERENCE";"STATS.ITEMS_PER_SALE.CHANGE"',
      '"Bar Roma";2,5;2;25,00',
      '"Bar Milano";2;;',
      '',
    ]);
  });

  it('has no button with a single store, which has nothing to compare', async () => {
    const { answer, button } = await open(`${BASE}?tab=places`);
    await answer('placesProfile', placesProfileResult({ points: [placePoint()] }));
    expect(button('fc-stats-places-scatter')).toBeNull();
    expect(button('fc-stats-items-per-sale')).not.toBeNull();
  });
});

describe('the CSV of the seasonality', () => {
  async function seasonal(url = `${BASE}?tab=seasonality`) {
    const page = await open(url);
    return {
      ...page,
      async answerSeason(result: unknown) {
        await page.answer('yearSeasonality', result);
      },
    };
  }

  it('saves the twelve months with the stores of the card in the file and no period', async () => {
    const { answerSeason, save, button } = await seasonal();
    expect(button('fc-stats-seasonality')).toBeNull();
    await answerSeason(yearSeasonalityResult());
    const file = await save('fc-stats-seasonality');
    // The period of the filters does not apply to the card: the name and the file do not have it.
    expect(file.name).toBe('stats-section-seasonality.csv');
    expect(file.lines.slice(0, 3)).toEqual([
      `${BOM}"STATS.SECTION.SEASONALITY"`,
      '"STATS.FILTER.PLACES";"STATS.CARD.ALL_PLACES"',
      '',
    ]);
    expect(file.lines.slice(4, 7)).toEqual([
      '"STATS.COLUMN.month";"STATS.COLUMN.revenue";"STATS.SEASONALITY.PREVIOUS";"STATS.SEASONALITY.CHANGE"',
      '"Dic 2025";100,00;;',
      '"Gen 2026";100,00;80,00;25,00',
    ]);
    expect(file.lines.at(-3)).toBe(
      '"STATS.SEASONALITY.IN_PROGRESS {""month"":""Nov 2026""}";100,00;80,00;25,00',
    );
    expect(file.lines.at(-2)).toBe('"STATS.TOTAL";1200,00;880,00;36,36');
  });

  it('has no button when there is nothing to show', async () => {
    const { answerSeason, button } = await seasonal();
    await answerSeason(null);
    expect(button('fc-stats-seasonality')).toBeNull();
  });

  it('has no button on a failure', async () => {
    const { button, settle } = await seasonal();
    failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR');
    await settle();
    expect(button('fc-stats-seasonality')).toBeNull();
  });
});

describe('the CSV of the mix of the document types over time', () => {
  const SERIES = {
    series: {
      documentType: {
        times: ['2026-11-01', '2026-11-02'],
        lines: [
          { key: { documentType: 'receipt' }, amounts: [8, 0], shares: [0.8, null] },
          { key: { documentType: 'invoice' }, amounts: [2, 0], shares: [0.2, null] },
        ],
        cut: false,
      },
    },
  };

  it('saves a row per period and type, with the amount and its share', async () => {
    const page = await open(`${BASE}?tab=types`);
    expect(page.button('fc-stats-types-over-time')).toBeNull();
    backend().expectOne(STATS_QUERY_URL);
    const [request] = backend()
      .match(STATS_VIEW_URL)
      .filter((one) => !one.cancelled);
    request!.flush(statsStreamText(viewAnswer('shareSeries', SERIES, {}, {})));
    await page.settle();
    const file = await page.save('fc-stats-types-over-time');
    // The card reads its own view: the period is the one of its answer.
    expect(file.name).toBe(`stats-section-type-share-time-${PERIOD}.csv`);
    expect(file.lines.slice(4)).toEqual([
      '"STATS.COLUMN.day";"STATS.COLUMN.documentType";"STATS.COLUMN.revenue";"STATS.ABC.SHARE"',
      '"1 nov 2026";"STATS.CODE.documentType.receipt";8,00;80,00',
      '"1 nov 2026";"STATS.CODE.documentType.invoice";2,00;20,00',
      '"2 nov 2026";"STATS.CODE.documentType.receipt";0,00;',
      '"2 nov 2026";"STATS.CODE.documentType.invoice";0,00;',
      '',
    ]);
  });

  it('has no button without sales to share', async () => {
    const page = await open(`${BASE}?tab=types`);
    backend().expectOne(STATS_QUERY_URL);
    const [request] = backend()
      .match(STATS_VIEW_URL)
      .filter((one) => !one.cancelled);
    request!.flush(
      statsStreamText(viewAnswer('shareSeries', { series: { documentType: null } }, {}, {})),
    );
    await page.settle();
    expect(page.button('fc-stats-types-over-time')).toBeNull();
  });
});
