import { TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { backend, failStream } from '../../../../testing/api';
import {
  openStats,
  STATS_GROUP,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  viewAnswer,
  yearSeasonalityResult,
} from '../../../../testing/stats';
import { StatsPlaceMeta } from '../stats.types';
import { YearSeasonality } from '../stats-views';

const BASE = `/groups/${STATS_GROUP}/stats/sales?tab=seasonality`;
const PLACE = '665f1c2e9b1d4a0012ab3421';

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

async function open(url = BASE) {
  const page = await openStats(url);
  const view = backend().expectOne(STATS_VIEW_URL);
  const texts = (selector: string) =>
    [...page.root.querySelectorAll(selector)].map((node) => plain(node.textContent!));
  return {
    ...page,
    view,
    texts,
    /** Answers the view with a result (and the stores of the answer when given), and lets it draw. */
    async answer(
      result: YearSeasonality | null,
      places?: readonly StatsPlaceMeta[],
      request: TestRequest = view,
    ) {
      const answer = viewAnswer('yearSeasonality', result);
      request.flush(
        statsStreamText(
          places === undefined
            ? answer
            : { ...answer, meta: statsAnswer({}, { places: [...places] }).meta },
        ),
      );
      await page.settle();
    },
  };
}

describe('StatsSeasonality', () => {
  it('asks the view with nothing but the stores of the filters, whatever the period', async () => {
    const all = await open(`${BASE}&period=lastWeek&fromTime=08:00&vs=year`);
    expect(all.view.request.body).toEqual({ view: 'yearSeasonality' });
    await all.answer(null);
    TestBed.resetTestingModule();
    const one = await open(`${BASE}&places=${PLACE}&from=2026-10-10&to=2026-10-01`);
    expect(one.view.request.body).toEqual({ view: 'yearSeasonality', places: [PLACE] });
    await one.answer(null);
  });

  it('has no tab of the view, and the filter bar keeps only the stores', async () => {
    const { root, answer } = await open();
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.SALES.TAB.seasonality',
    );
    expect(root.querySelector('fc-stats-view')).toBeNull();
    // The period and the hours do not apply: the bar has no period, only the stores.
    expect(root.querySelector('fc-stats-filter-bar fc-select.period')).toBeNull();
    expect(root.querySelector('fc-stats-filter-bar input[type=time]')).toBeNull();
    await answer(null);
  });

  it('shows the extraction while the answer is read, and lets the user cancel and read again', async () => {
    const { root, settle, view, answer } = await open();
    expect(root.querySelector('fc-stats-seasonality .cards')!.getAttribute('aria-busy')).toBe(
      'true',
    );
    expect(root.querySelector('fc-stats-seasonality fc-stats-extraction-status')).not.toBeNull();
    root
      .querySelector<HTMLButtonElement>('fc-stats-seasonality fc-stats-extraction-status button')!
      .click();
    await settle();
    expect(root.querySelector('fc-stats-seasonality .cancelled')).not.toBeNull();
    // A cancel is not a failure.
    expect(root.querySelector('fc-stats-seasonality .state')).toBeNull();
    root.querySelector<HTMLButtonElement>('fc-stats-seasonality .cancelled button')!.click();
    await settle();
    const again = backend().expectOne(STATS_VIEW_URL);
    expect(view.cancelled).toBe(true);
    await answer(yearSeasonalityResult(), undefined, again);
    expect(root.querySelector('fc-stats-seasonality fc-stats-extraction-status')).toBeNull();
    expect(root.querySelector('fc-stats-seasonality .cards')!.getAttribute('aria-busy')).toBeNull();
  });

  it('draws the twelve months with the year before: a bar chart of both and a table with the change', async () => {
    const { texts, answer, root, charts, settle } = await open();
    const months = yearSeasonalityResult().months.map((month, index) =>
      index === 2 ? { ...month, previous: 0, change: null } : month,
    );
    await answer(yearSeasonalityResult({ months }));
    expect(texts('fc-stats-seasonality h2')).toEqual(['STATS.SECTION.SEASONALITY']);
    expect(texts('fc-stats-seasonality .subtitle')).toEqual(['STATS.SEASONALITY.SUBTITLE']);
    expect(root.querySelectorAll('fc-stats-seasonality fc-stats-guide')).toHaveLength(1);
    const headers = texts('fc-stats-seasonality fc-stats-table thead th');
    expect(headers).toEqual([
      'STATS.COLUMN.month',
      'STATS.COLUMN.revenue',
      'STATS.SEASONALITY.PREVIOUS',
      'STATS.SEASONALITY.CHANGE',
    ]);
    const rows = [...root.querySelectorAll('fc-stats-seasonality fc-stats-table tbody tr')].map(
      (row) => [...row.children].map((cell) => plain(cell.textContent!)),
    );
    expect(rows).toHaveLength(12);
    // The first month has no year before; the others rose by 25% against it.
    expect(rows[0]).toEqual(['Dic 2025', '100,00 €', '–', '–']);
    expect(rows[1]).toEqual(['Gen 2026', '100,00 €', '80,00 €', '▲ +25%']);
    // A month the year before sold nothing in has no change to tell.
    expect(rows[2]).toEqual(['Feb 2026', '100,00 €', '0,00 €', '–']);
    // The month in progress is marked.
    expect(rows[11]![0]).toBe('STATS.SEASONALITY.IN_PROGRESS {"month":"Nov 2026"}');
    expect(texts('fc-stats-seasonality fc-stats-table tfoot td')).toEqual([
      '1200,00 €',
      '880,00 €',
      '▲ +36,4%',
    ]);
    expect(texts('fc-stats-seasonality fc-stats-table tfoot th')).toEqual(['STATS.TOTAL']);
    await settle();
    const chart = charts.options.at(-1) as { series: { name: string }[] };
    expect(chart.series.map((series) => series.name)).toEqual([
      'STATS.SEASONALITY.CURRENT',
      'STATS.SEASONALITY.PREVIOUS',
    ]);
  });

  it('says that the filters do not apply and until when the month in progress is read, in the time zone of the stores', async () => {
    const { texts, answer } = await open();
    await answer(yearSeasonalityResult());
    expect(texts('fc-stats-seasonality .note')).toEqual([
      'STATS.SEASONALITY.NOTE',
      'STATS.SEASONALITY.PARTIAL {"time":"14:42"}',
    ]);
  });

  it('has no note of the month in progress without one in progress or without a cut', async () => {
    const closed = await open();
    await closed.answer(
      yearSeasonalityResult({
        months: yearSeasonalityResult().months.map((month) => ({ ...month, partial: false })),
      }),
    );
    expect(closed.texts('fc-stats-seasonality .note')).toEqual(['STATS.SEASONALITY.NOTE']);
    TestBed.resetTestingModule();
    const uncut = await open();
    await uncut.answer(yearSeasonalityResult({ cut: null }));
    expect(uncut.texts('fc-stats-seasonality .note')).toEqual(['STATS.SEASONALITY.NOTE']);
  });

  it('draws only this year, with dashes, when the year before has no data at all, and a dash for a change it cannot tell', async () => {
    const { root, texts, answer, charts, settle } = await open();
    const months = yearSeasonalityResult().months.map((month) => ({
      ...month,
      previous: null,
      change: null,
    }));
    await answer(
      yearSeasonalityResult({ months, totals: { value: 1200, previous: null, change: null } }),
    );
    await settle();
    const chart = charts.options.at(-1) as { series: { name: string }[] };
    expect(chart.series.map((series) => series.name)).toEqual(['STATS.SEASONALITY.CURRENT']);
    const rows = [...root.querySelectorAll('fc-stats-seasonality fc-stats-table tbody tr')].map(
      (row) => [...row.children].map((cell) => plain(cell.textContent!)),
    );
    expect(rows[2]).toEqual(['Feb 2026', '100,00 €', '–', '–']);
    expect(texts('fc-stats-seasonality fc-stats-table tfoot td')).toEqual(['1200,00 €', '–', '–']);
  });

  it('names a month of the server by its short name and year', async () => {
    const { root, answer } = await open();
    await answer(yearSeasonalityResult());
    expect(
      root.querySelector('fc-stats-seasonality fc-stats-table tbody th')!.textContent!.trim(),
    ).toBe('Dic 2025');
  });

  it('says the stores by name when there is one, how many otherwise, and all of them without a choice', async () => {
    const one = await open(`${BASE}&places=${PLACE}`);
    await one.answer(yearSeasonalityResult(), [
      {
        id: PLACE,
        name: 'Bar Roma',
        timezone: 'Europe/Rome',
        dayStart: '05:00',
        dayStartSource: 'place',
      },
    ]);
    expect(one.texts('fc-stats-seasonality .places')).toEqual(['Bar Roma']);
    TestBed.resetTestingModule();
    const unnamed = await open(`${BASE}&places=${PLACE}`);
    await unnamed.answer(yearSeasonalityResult());
    expect(unnamed.texts('fc-stats-seasonality .places')).toEqual(['STATS.CARD.ONE_PLACE']);
    TestBed.resetTestingModule();
    const two = await open(`${BASE}&places=${PLACE},665f1c2e9b1d4a0012ab3422`);
    await two.answer(yearSeasonalityResult());
    expect(two.texts('fc-stats-seasonality .places')).toEqual(['STATS.CARD.PLACES {"count":2}']);
    TestBed.resetTestingModule();
    const all = await open();
    await all.answer(yearSeasonalityResult());
    expect(all.texts('fc-stats-seasonality .places')).toEqual(['STATS.CARD.ALL_PLACES']);
  });

  it('says there is nothing to show when neither year has sales', async () => {
    const { root, answer } = await open();
    await answer(null);
    expect(root.querySelector('fc-stats-seasonality .state')!.textContent).toContain(
      'STATS.SEASONALITY.EMPTY_TITLE',
    );
    expect(root.querySelector('fc-stats-seasonality fc-stats-table')).toBeNull();
  });

  it('reports an answer that is not the view asked for, of another kind or of the wrong shape, as a failure', async () => {
    const view = await open();
    view.view.flush(statsStreamText(viewAnswer('todayPace', {})));
    await view.settle();
    expect(view.root.querySelector('fc-stats-seasonality .state')!.textContent).toContain(
      'STATS.ERROR.BAD_ANSWER',
    );
    TestBed.resetTestingModule();
    const plainAnswer = await open();
    plainAnswer.view.flush(statsStreamText(statsAnswer({ kpi: statsResult([]) })));
    await plainAnswer.settle();
    expect(plainAnswer.root.querySelector('fc-stats-seasonality .state')!.textContent).toContain(
      'STATS.ERROR.BAD_ANSWER',
    );
    TestBed.resetTestingModule();
    const wrong = await open();
    wrong.view.flush(statsStreamText(viewAnswer('yearSeasonality', { months: 3 })));
    await wrong.settle();
    expect(wrong.root.querySelector('fc-stats-seasonality .state')!.textContent).toContain(
      'STATS.ERROR.BAD_ANSWER',
    );
    expect(wrong.root.querySelector('fc-stats-seasonality fc-stats-table')).toBeNull();
  });

  it('shows a failure of the service with the way to try again', async () => {
    const { root, settle, view } = await open();
    view.flush(JSON.stringify({ error: { code: 'STATS_UNAVAILABLE', message: 'x' } }), {
      status: 503,
      statusText: 'x',
    });
    await settle();
    const state = root.querySelector('fc-stats-seasonality .state')!;
    expect(state.textContent).toContain('STATS.ERROR.UNAVAILABLE');
    state.querySelector('button')!.click();
    await settle();
    failStream(backend(), `/v1/groups/${STATS_GROUP}/stats/views/stream`, 'STATS_UNAVAILABLE');
    await settle();
    expect(root.querySelector('fc-stats-seasonality .state')).not.toBeNull();
  });
});
