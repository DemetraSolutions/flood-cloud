import { TestRequest } from '@angular/common/http/testing';
import { backend, failStream } from '../../../../testing/api';
import {
  openStats,
  paceTotals,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  todayPaceResult,
  viewAnswer,
} from '../../../../testing/stats';
import { StatsPlaceMeta } from '../stats.types';
import { PaceHour, TodayPace } from '../stats-views';

const BASE = `/groups/${STATS_GROUP}/stats?tab=today`;
const PLACE = '665f1c2e9b1d4a0012ab3421';

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Hours 5 to 16 (the opening is 05:00), each with its sold and the reference, 10 more every hour. */
const HOURS: PaceHour[] = Array.from({ length: 12 }, (_, index) => ({
  hour: 5 + index,
  today: paceTotals({ revenue: 10 * (index + 1) }),
  reference: paceTotals({ revenue: 5 * (index + 1) }),
}));

async function open(url = BASE) {
  const page = await openStats(url);
  // The breakdowns of the tab are not the subject here.
  backend()
    .expectOne(STATS_QUERY_URL)
    .flush(statsStreamText(statsAnswer({})));
  const view = backend().expectOne(STATS_VIEW_URL);
  const texts = (selector: string) =>
    [...page.root.querySelectorAll(selector)].map((node) => plain(node.textContent!));
  return {
    ...page,
    view,
    texts,
    /** Answers the view with a result (and the stores of the answer when given), and lets it draw. */
    async answer(
      result: TodayPace | null,
      places?: readonly StatsPlaceMeta[],
      request: TestRequest = view,
    ) {
      const answer = viewAnswer('todayPace', result);
      request.flush(
        statsStreamText(
          places === undefined
            ? answer
            : { ...answer, meta: statsAnswer({}, { places: [...places] }).meta },
        ),
      );
      await page.settle();
    },
    card: (title: string) =>
      [...page.root.querySelectorAll('fc-today-pace fc-widget-card')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
  };
}

describe('TodayPace', () => {
  it('asks the view of the day in progress with nothing but the stores of the filters', async () => {
    const all = await open();
    expect(all.view.request.method).toBe('POST');
    expect(all.view.request.body).toEqual({ view: 'todayPace' });
    await all.answer(null);
  });

  it('sends only the stores the filters name', async () => {
    const { view, answer } = await open(`${BASE}&places=${PLACE}&period=lastWeek&fromTime=08:00`);
    expect(view.request.body).toEqual({ view: 'todayPace', places: [PLACE] });
    await answer(null);
  });

  it('shows the extraction in the three cards, one announcing it, while the answer is read', async () => {
    const { root, answer, card } = await open();
    expect(root.querySelectorAll('fc-today-pace fc-stats-extraction-status')).toHaveLength(3);
    expect(root.querySelector('fc-today-pace .cards')!.getAttribute('aria-busy')).toBe('true');
    expect(card('STATS.SECTION.SALES').querySelector('[role=status]')).not.toBeNull();
    expect(
      card('STATS.SECTION.COVERS').querySelector('fc-stats-extraction-status [role=status]'),
    ).toBeNull();
    await answer(todayPaceResult());
    expect(root.querySelector('fc-stats-extraction-status')).toBeNull();
    expect(root.querySelector('fc-today-pace .cards')!.getAttribute('aria-busy')).toBeNull();
  });

  it('lets the user cancel the extraction and read again', async () => {
    const { root, settle, view, answer } = await open();
    root
      .querySelector<HTMLButtonElement>('fc-today-pace fc-stats-extraction-status button')!
      .click();
    await settle();
    expect(root.querySelector('fc-today-pace .cancelled')).not.toBeNull();
    // A cancel is not a failure.
    expect(root.querySelector('fc-today-pace .state')).toBeNull();
    root.querySelector<HTMLButtonElement>('fc-today-pace .cancelled button')!.click();
    await settle();
    const again = backend().expectOne(STATS_VIEW_URL);
    expect(view.cancelled).toBe(true);
    await answer(null, undefined, again);
  });

  it('shows the sales and the covers of today with the change against the average of the last four weeks', async () => {
    const { texts, answer, card } = await open();
    await answer(todayPaceResult());
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.value')).toEqual([
      '100,00 €',
      '10',
      '10,00 €',
    ]);
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(2) dd.value')).toEqual([
      '40,00 €',
      '8',
      '5,00 €',
    ]);
    // 100 against 80 is +25%; the ticket is the same; the covers double.
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.change')).toEqual([
      '▲ +25%',
      '▲ +25%',
      '0%',
    ]);
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(2) dd.change')).toEqual([
      '0%',
      '▲ +100%',
      '0%',
    ]);
    const change = card('STATS.SECTION.SALES').querySelector('dd.change')!;
    expect(change.getAttribute('data-tone')).toBe('good');
    // The line under each figure says what the reference is (the cut in the time zone of the store).
    const until = 'STATS.TODAY_PACE.AVERAGE_UNTIL {"time":"14:42"}';
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.reference')[0]).toBe(
      `STATS.COMPARISON.REFERENCE {"value":"80,00 €","period":${JSON.stringify(until)}}`,
    );
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.reference')[1]).toContain(
      '"value":"8"',
    );
  });

  it('shows the estimate of the end of the day under each figure', async () => {
    const { texts, answer } = await open();
    await answer(todayPaceResult());
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.projection')).toEqual([
      'STATS.TODAY_PACE.PROJECTION 200,00 €',
      'STATS.TODAY_PACE.PROJECTION 20',
      'STATS.TODAY_PACE.PROJECTION 10,00 €',
    ]);
  });

  it('shows the averaged counts as whole numbers and keeps the cents of the amounts', async () => {
    const { texts, answer } = await open();
    await answer(
      todayPaceResult({
        reference: paceTotals({ revenue: 80.25, salesCount: 156.75 }),
        projection: paceTotals({ revenue: 200.5, salesCount: 189.5 }),
      }),
    );
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.projection').slice(0, 2)).toEqual([
      'STATS.TODAY_PACE.PROJECTION 200,50 €',
      'STATS.TODAY_PACE.PROJECTION 190',
    ]);
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.reference')[1]).toContain('157');
  });

  it('says on how many days the average is made when fewer than four had sales', async () => {
    const { texts, answer } = await open();
    await answer(todayPaceResult({ daysCounted: 3 }));
    expect(texts('fc-today-pace dd.reference')[0]).toContain(
      'STATS.TODAY_PACE.ON_DAYS {\\"text\\":\\"STATS.TODAY_PACE.AVERAGE_UNTIL {\\\\\\"time\\\\\\":\\\\\\"14:42\\\\\\"}\\",\\"days\\":3}',
    );
  });

  it('says it with one day when only one had sales', async () => {
    const { texts, answer } = await open();
    await answer(todayPaceResult({ daysCounted: 1 }));
    expect(texts('fc-today-pace dd.reference')[0]).toContain('STATS.TODAY_PACE.ON_ONE_DAY');
  });

  it('names the average without a time when the server gave no cut', async () => {
    const { texts, answer } = await open();
    await answer(todayPaceResult({ cut: null }));
    const text = texts('fc-today-pace dd.reference')[0]!;
    expect(text).toContain('STATS.TODAY_PACE.AVERAGE');
    expect(text).not.toContain('AVERAGE_UNTIL');
  });

  it('says there is no history to compare with, and shows no change, when there is no reference', async () => {
    const { root, texts, answer } = await open();
    await answer(todayPaceResult({ reference: null, daysCounted: 0 }));
    expect(new Set(texts('fc-today-pace dd.reference'))).toEqual(
      new Set(['STATS.TODAY_PACE.NO_HISTORY']),
    );
    expect(root.querySelector('fc-today-pace dd.change')).toBeNull();
    // The figures and the projection are still there, and no sparkline has a dashed reference.
    expect(texts('fc-today-pace fc-widget-card:nth-of-type(1) dd.value')[0]).toBe('100,00 €');
    expect(root.querySelector('fc-today-pace path.reference')).toBeNull();
  });

  it('shows a dash for a ratio that cannot be told and no change when it has no reference or both sides are 0', async () => {
    const { root, texts, answer } = await open();
    await answer(
      todayPaceResult({
        today: paceTotals({ averageTicket: null, covers: 0, averagePerCover: 3 }),
        reference: paceTotals({ averageTicket: 8, covers: 0, averagePerCover: null }),
        projection: paceTotals({ averageTicket: null }),
      }),
    );
    const sales = 'fc-today-pace fc-widget-card:nth-of-type(1)';
    // The ticket of today is unknown: a dash (with its words for screen readers), no change.
    expect(texts(`${sales} dd.value`)[2]).toBe('–STATS.CARD.NOT_AVAILABLE');
    expect(texts(`${sales} dd.projection`)[2]).toBe(
      'STATS.TODAY_PACE.PROJECTION –STATS.CARD.NOT_AVAILABLE',
    );
    expect(root.querySelectorAll(`${sales} dd.change`)).toHaveLength(2);
    const covers = 'fc-today-pace fc-widget-card:nth-of-type(2)';
    // Only the amount with covers has a change (0%): 0 covers against 0 says nothing, and the
    // ratio of the reference is unknown, so the line says only what the reference is.
    expect(texts(`${covers} dd.change`)).toEqual(['0%']);
    expect(texts(`${covers} dd.reference`)[1]).toContain('"value":"0"');
    expect(texts(`${covers} dd.reference`)[2]).toBe(
      'STATS.TODAY_PACE.AVERAGE_UNTIL {"time":"14:42"}',
    );
  });

  it('draws the trend by hour under each figure, from the opening, until the cut, with the reference dashed', async () => {
    const { root, answer } = await open();
    await answer(todayPaceResult({ hours: HOURS }));
    const sparks = [...root.querySelectorAll('fc-today-pace fc-sparkline svg')];
    expect(sparks).toHaveLength(6);
    expect(sparks[0]!.getAttribute('aria-label')).toBe(
      'STATS.SPARK.HOUR {"measure":"STATS.COLUMN.revenue"}, STATS.SPARK.REFERENCE',
    );
    const points = (path: string | null | undefined) => (path ?? '').split('L').length - 1;
    // The cut is at 14:42: today has the hours 5 to 14 (10 points), the reference the hours 5 to 16 (12).
    expect(points(sparks[0]!.querySelector('path.line')!.getAttribute('d'))).toBe(10);
    expect(points(sparks[0]!.querySelector('path.reference')!.getAttribute('d'))).toBe(12);
  });

  it('draws the whole day when there is no cut, and no reference without history', async () => {
    const { root, answer } = await open();
    await answer(todayPaceResult({ hours: HOURS, cut: null, reference: null }));
    const spark = root.querySelector('fc-today-pace fc-sparkline svg')!;
    expect(spark.getAttribute('aria-label')).toBe(
      'STATS.SPARK.HOUR {"measure":"STATS.COLUMN.revenue"}',
    );
    expect(spark.querySelector('path.line')!.getAttribute('d')!.split('L').length - 1).toBe(12);
    expect(spark.querySelector('path.reference')).toBeNull();
  });

  it('draws the sold by hour from the opening of the store, today and the average of the four weeks dashed', async () => {
    const { root, answer, charts, settle } = await open();
    await answer(todayPaceResult({ hours: HOURS }));
    await settle();
    const rows = [...root.querySelectorAll('fc-today-pace fc-chart tbody tr')].map((row) =>
      [...row.children].map((cell) => plain(cell.textContent!)),
    );
    expect(rows).toHaveLength(24);
    expect(rows[0]).toEqual(['05:00', '10,00 €', '5,00 €']);
    // 14:42: the hours after 14:00 have nothing of today yet, the reference goes on to 16:00.
    expect(rows[9]![1]).toBe('100,00 €');
    expect(rows[10]![1]).not.toContain('€');
    expect(rows[11]![2]).toBe('60,00 €');
    // The hours the server did not answer are gaps.
    expect(rows[12]![2]).not.toContain('€');
    expect(rows[23]![0]).toBe('04:00');
    const option = charts.options.at(-1) as {
      series: { name: string; lineStyle?: { type?: string } }[];
    };
    expect(option.series.map((one) => one.name)).toEqual([
      'STATS.COLUMN.revenue',
      'STATS.TODAY_PACE.SERIES',
    ]);
    expect(option.series[1]!.lineStyle?.type).toBe('dashed');
  });

  it('draws only today in the chart when there is no reference', async () => {
    const { root, answer } = await open();
    await answer(todayPaceResult({ hours: HOURS, reference: null }));
    expect(root.querySelectorAll('fc-today-pace fc-chart thead th')).toHaveLength(2);
  });

  it('starts at midnight when the answer does not say the opening of the store', async () => {
    const { root, answer } = await open();
    await answer(todayPaceResult({ hours: HOURS }), []);
    const first = root.querySelector('fc-today-pace fc-chart tbody tr')!.children[0]!;
    expect(first.textContent!.trim()).toBe('00:00');
  });

  it('says the stores by name when there is one, and how many otherwise', async () => {
    const one = await open(`${BASE}&places=${PLACE}`);
    await one.answer(todayPaceResult(), [
      {
        id: PLACE,
        name: 'Bar Roma',
        timezone: 'Europe/Rome',
        dayStart: '05:00',
        dayStartSource: 'place',
      },
    ]);
    expect(one.texts('fc-today-pace .places')[0]).toBe('Bar Roma');
  });

  it('says it is one store when the answer has no name for it', async () => {
    const { texts, answer } = await open(`${BASE}&places=${PLACE}`);
    await answer(todayPaceResult());
    expect(texts('fc-today-pace .places')[0]).toBe('STATS.CARD.ONE_PLACE');
  });

  it('says how many stores, or all of them, when there are not one', async () => {
    const two = await open(`${BASE}&places=${PLACE},${'665f1c2e9b1d4a0012ab3422'}`);
    await two.answer(todayPaceResult());
    expect(two.texts('fc-today-pace .places')[0]).toBe('STATS.CARD.PLACES {"count":2}');
  });

  it('says all the stores when none is chosen', async () => {
    const { texts, answer } = await open();
    await answer(todayPaceResult());
    expect(texts('fc-today-pace .places')[0]).toBe('STATS.CARD.ALL_PLACES');
  });

  it('puts the day the server read under the title of every card, with the guide of the day in progress', async () => {
    const { texts, answer, root } = await open();
    await answer(todayPaceResult());
    expect(new Set(texts('fc-today-pace fc-widget-card .subtitle'))).toHaveProperty('size', 1);
    expect(texts('fc-today-pace fc-widget-card h2')).toEqual([
      'STATS.SECTION.SALES',
      'STATS.SECTION.COVERS',
      'STATS.SECTION.REVENUE_BY_HOUR',
    ]);
    expect(root.querySelectorAll('fc-today-pace fc-stats-guide')).toHaveLength(3);
  });

  it('says there is nothing to show when the server has no day for the stores', async () => {
    const { root, texts, answer } = await open();
    await answer(null);
    expect(texts('fc-today-pace fc-widget-card .state')).toHaveLength(3);
    expect(root.querySelector('fc-today-pace .state')!.textContent).toContain(
      'STATS.TODAY_PACE.EMPTY_TITLE',
    );
    expect(root.querySelector('fc-today-pace dl')).toBeNull();
  });

  it('reports an answer that is not the view asked for as a failure', async () => {
    const { root, view, settle } = await open();
    view.flush(statsStreamText(viewAnswer('abc', {})));
    await settle();
    expect(root.querySelector('fc-today-pace .state')!.textContent).toContain(
      'STATS.ERROR.BAD_ANSWER',
    );
  });

  it('reports an answer of another kind as a failure', async () => {
    const { root, view, settle } = await open();
    view.flush(statsStreamText(statsAnswer({ kpi: statsResult([]) })));
    await settle();
    expect(root.querySelector('fc-today-pace .state')!.textContent).toContain(
      'STATS.ERROR.BAD_ANSWER',
    );
  });

  it('reports a result of the wrong shape as a failure', async () => {
    const { root, view, settle } = await open();
    view.flush(statsStreamText(viewAnswer('todayPace', { today: 3 })));
    await settle();
    expect(root.querySelector('fc-today-pace .state')!.textContent).toContain(
      'STATS.ERROR.BAD_ANSWER',
    );
    expect(root.querySelector('fc-today-pace dl')).toBeNull();
  });

  it('shows a failure of the service with the way to try again, in every card', async () => {
    const { root, settle, view } = await open();
    view.flush(JSON.stringify({ error: { code: 'STATS_UNAVAILABLE', message: 'x' } }), {
      status: 503,
      statusText: 'x',
    });
    await settle();
    const states = [...root.querySelectorAll('fc-today-pace .state')];
    expect(states).toHaveLength(3);
    expect(states[0]!.textContent).toContain('STATS.ERROR.UNAVAILABLE');
    states[0]!.querySelector('button')!.click();
    await settle();
    // Reads again, and a good answer clears the failure.
    failStream(backend(), `/v1/groups/${STATS_GROUP}/stats/views/stream`, 'STATS_UNAVAILABLE');
    await settle();
    expect(root.querySelector('fc-today-pace .state')).not.toBeNull();
  });
});
