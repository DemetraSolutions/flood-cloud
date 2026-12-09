import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { EMPTY } from 'rxjs';
import { API, backend, failStream } from '../../../../testing/api';
import {
  cardControl,
  compareResult,
  compareRow,
  openStatsPage as open,
  plainText as plain,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  tableCells as cells,
  viewAnswer,
  viewCompareAnswer,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { StatsFilters } from '../stats-filters';
import { HeatResult, PlaceHoursResult } from '../stats-views';
import { TimeSlots } from './time-slots';
import { HEAT_MEASURES, TIME_SLOTS_VIEWS } from './time-slots-views';

const BASE = `/groups/${STATS_GROUP}/stats/time-slots`;

/** The perimeter every page sends: the period of the filter bar, as it names it (the filters are the server's). */
const PERIMETER = { period: 'thisMonth' };

/** What `placeHours` derives for these stores (the server does it: the page draws it as it is). */
const sold = (hour: number, revenue: number, salesCount = 2) => ({ hour, revenue, salesCount });
const store = (id: string, revenue: number, hours: ReturnType<typeof sold>[]) => ({
  key: { place: id, placeLabel: `Bar ${id}` },
  revenue,
  hours,
});
const placeHours = (
  places: ReturnType<typeof store>[],
  hours: number[],
  extra: Partial<PlaceHoursResult> = {},
): PlaceHoursResult => ({
  places,
  hours,
  max: Math.max(0, ...places.flatMap((one) => one.hours.map((hour) => hour.revenue))),
  more: 0,
  truncated: false,
  ...extra,
});

describe('TimeSlots', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the hours', async () => {
    const { root, view, settle } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.TIME_SLOTS.TAB.hours',
      'STATS.TIME_SLOTS.TAB.slots',
      'STATS.TIME_SLOTS.TAB.heatmap',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.TIME_SLOTS.TAB.hours',
    );
    view().flush(statsStreamText(viewAnswer('placeHours', null)));
    await settle();
  });

  describe('the hours', () => {
    it('asks the view of the server once, with the tables, and never the plain query or the comparison', async () => {
      const { view } = await open(BASE);
      const sent = view();
      expect(sent.request.method).toBe('POST');
      expect(sent.request.body).toEqual({ view: 'placeHours', ...PERIMETER, tables: true });
      expect(sent.request.body).not.toHaveProperty('filters');
      expect(sent.request.body).not.toHaveProperty('queries');
      backend().expectNone(STATS_QUERY_URL);
      backend().expectNone(STATS_COMPARE_URL);
      sent.flush(statsStreamText(viewAnswer('placeHours', null)));
    });

    it('draws the 24 hours from the opening of the first store, with zeros and totals', async () => {
      const { answerView, section } = await open(BASE);
      await answerView(
        viewAnswer(
          'placeHours',
          null,
          {},
          {
            hours: statsResult(
              [
                { hour: 5, salesCount: 2, averageTicket: 5, revenue: 10 },
                { hour: 0, salesCount: 1, averageTicket: 7, revenue: 7 },
              ],
              { salesCount: 3, averageTicket: 5.67, revenue: 17 },
            ),
          },
        ),
      );
      const block = section('STATS.SECTION.BY_HOUR');
      expect(block.querySelector('fc-chart')).not.toBeNull();
      const rows = cells(block);
      expect(rows).toHaveLength(24);
      expect(rows[0]).toEqual(['05:00', '2', '5,00 €', '10,00 €', '58,8%']);
      expect(rows[1]).toEqual(['06:00', '0', '0,00 €', '0,00 €', '0%']);
      expect(rows[19]).toEqual(['00:00', '1', '7,00 €', '7,00 €', '41,2%']);
      expect(cells(block, 'tfoot')).toEqual([['STATS.TOTAL', '3', '5,67 €', '17,00 €', '100%']]);
    });

    it('with the comparison asks one request with the reference, and draws the reference hours dashed beside the others', async () => {
      const page = await open(`${BASE}?vs=`);
      const sent = page.view();
      expect(sent.request.body).toEqual({
        view: 'placeHours',
        ...PERIMETER,
        reference: 'previous',
        tables: true,
      });
      backend().expectNone(STATS_QUERY_URL);
      backend().expectNone(STATS_COMPARE_URL);
      const hour = (at: number, revenue: [number, number]) =>
        compareRow({ hour: at }, { salesCount: [1, 1], averageTicket: revenue, revenue }, 'both');
      sent.flush(
        statsStreamText(
          viewCompareAnswer(
            'placeHours',
            placeHours([store('a', 30, [sold(5, 10)]), store('b', 300, [sold(5, 80)])], [5]),
            {
              hours: compareResult([hour(5, [10, 20]), hour(0, [5, 7])], {
                salesCount: [2, 2],
                averageTicket: [7.5, 13.5],
                revenue: [15, 27],
              }),
            },
            placeHours([store('a', 20, [sold(5, 5)]), store('b', 50, [sold(5, 40)])], [5]),
          ),
        ),
      );
      await page.settle();
      const block = page.section('STATS.SECTION.BY_HOUR');
      expect(cells(block)[0].slice(0, 3)).toEqual(['05:00', '1 0%', '20,00 €▲ +100%']);
      const option = page.charts.options.at(-1) as {
        series: { name: string; data: (number | null)[]; lineStyle?: { type: string } }[];
      };
      expect(option.series.map((series) => series.name)).toEqual([
        'STATS.COLUMN.revenue',
        'STATS.COMPARISON.SERIES',
      ]);
      expect(option.series[0].data[0]).toBe(20);
      expect(option.series[1].data[0]).toBe(10);
      expect(option.series[1].lineStyle).toEqual({ type: 'dashed' });
      // The one request also carries the stores: the cards of the stores are drawn from it.
      expect(page.root.querySelectorAll('fc-stats-place-hours figure')).toHaveLength(2);
    });
  });

  it('draws the sold by time slot, the sales outside every slot last', async () => {
    const { answer, section } = await open(`${BASE}?tab=slots`);
    await answer(
      statsAnswer({
        slots: statsResult(
          [
            { timeSlot: null, salesCount: 1, averageTicket: 3, revenue: 3 },
            { timeSlot: '06:00-12:00', salesCount: 4, averageTicket: 5, revenue: 20 },
            { timeSlot: '12:00-18:00', salesCount: 2, averageTicket: 5, revenue: 10 },
          ],
          { salesCount: 7, averageTicket: 4.71, revenue: 33 },
        ),
      }),
    );
    const block = section('STATS.SECTION.BY_SLOT');
    expect(block.querySelector('fc-chart')).not.toBeNull();
    expect(cells(block)).toEqual([
      ['06:00-12:00', '4', '5,00 €', '20,00 €', '60,6%'],
      ['12:00-18:00', '2', '5,00 €', '10,00 €', '30,3%'],
      ['STATS.TIME_SLOT.OUTSIDE', '1', '3,00 €', '3,00 €', '9,1%'],
    ]);
  });

  it('asks the time slots as a plain query, not a view', async () => {
    const { request } = await open(`${BASE}?tab=slots`);
    const sent = request();
    expect(sent.request.body).toMatchObject({
      ...PERIMETER,
      queries: TIME_SLOTS_VIEWS.slots.queries,
    });
    expect(sent.request.body).not.toHaveProperty('view');
    backend().expectNone(STATS_VIEW_URL);
    sent.flush(statsStreamText(statsAnswer({})));
  });

  describe('the heat map', () => {
    /** What `weekdayHourHeat` derives for the sales Monday 10:00 (4 sales) and Tuesday 12:00 (none). */
    const matrix = (cells: [number, number, number | null][]) =>
      Array.from({ length: 7 }, (_, weekday) =>
        [10, 11, 12].map(
          (hour) => cells.find(([day, at]) => day === weekday && at === hour)?.[2] ?? null,
        ),
      );
    const HEAT: HeatResult = {
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      hours: [10, 11, 12],
      cells: {
        revenue: matrix([
          [0, 10, 100],
          [1, 12, 0],
        ]),
        salesCount: matrix([
          [0, 10, 4],
          [1, 12, 0],
        ]),
        // A ratio over no sales or no covers is empty, not 0.
        averageTicket: matrix([[0, 10, 25]]),
        covers: matrix([
          [0, 10, 8],
          [1, 12, 0],
        ]),
        averagePerCover: matrix([[0, 10, 12.5]]),
      },
    };

    const grid = (root: HTMLElement) =>
      [...root.querySelectorAll('fc-stats-heat fc-chart tbody tr')].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );

    async function opened(url = `${BASE}?tab=heatmap`, result: HeatResult | null = HEAT) {
      const page = await open(url);
      await page.answerView(viewAnswer('weekdayHourHeat', result));
      return page;
    }

    it('asks the view of the server once, without the comparison even when it is on, and does not offer it', async () => {
      const page = await open(`${BASE}?tab=heatmap&vs=`);
      const sent = page.view();
      expect(sent.request.body).toEqual({ view: 'weekdayHourHeat', ...PERIMETER });
      backend().expectNone(STATS_QUERY_URL);
      backend().expectNone(STATS_COMPARE_URL);
      expect(page.root.textContent).not.toContain('STATS.FILTER.COMPARE');
      sent.flush(statsStreamText(viewAnswer('weekdayHourHeat', HEAT)));
      await page.settle();
    });

    it('draws the sold by default, empty where there is no data', async () => {
      const { root } = await opened();
      expect(root.querySelector('fc-stats-section h2')!.textContent).toBe('STATS.SECTION.HEATMAP');
      const select = cardControl(root, 'STATS.HEATMAP.MEASURE')!;
      expect([...select.options].map((option) => option.textContent!.trim())).toEqual(
        HEAT_MEASURES.map((measure) => `STATS.COLUMN.${measure}`),
      );
      expect(select.value).toBe('revenue');
      expect(
        [...root.querySelectorAll('fc-stats-heat fc-chart thead th')].map((cell) =>
          cell.textContent!.trim(),
        ),
      ).toEqual([
        'CHART.CATEGORY',
        ...[1, 2, 3, 4, 5, 6, 7].map((day) => `STATS.CODE.weekday.${day}`),
      ]);
      expect(grid(root)).toEqual([
        ['10:00', '100,00 €', '–', '–', '–', '–', '–', '–'],
        ['11:00', '–', '–', '–', '–', '–', '–', '–'],
        ['12:00', '–', '0,00 €', '–', '–', '–', '–', '–'],
      ]);
    });

    it('draws the measure of the URL with no new request, a ratio over nothing empty', async () => {
      const { root } = await opened(`${BASE}?tab=heatmap&heat=averageTicket`);
      expect(cardControl(root, 'STATS.HEATMAP.MEASURE')!.value).toBe('averageTicket');
      expect(grid(root)[0].slice(0, 3)).toEqual(['10:00', '25,00 €', '–']);
      expect(grid(root)[2].slice(0, 3)).toEqual(['12:00', '–', '–']);
      backend().expectNone(STATS_VIEW_URL);
    });

    it('draws counts as numbers and the average per cover as an amount', async () => {
      const covers = await opened(`${BASE}?tab=heatmap&heat=covers`);
      expect(grid(covers.root)[0][1]).toBe('8');
      expect(grid(covers.root)[2][2]).toBe('0');
      expect(grid(covers.root)[1][1]).toBe('–');
    });

    it('puts the measure chosen in the URL (nothing for the sold) and redraws from the answer it has', async () => {
      const { root, settle } = await opened();
      const router = TestBed.inject(Router);
      const pick = async (value: string) => {
        const select = cardControl(root, 'STATS.HEATMAP.MEASURE')!;
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
      };
      await pick('averagePerCover');
      expect(router.url).toContain('heat=averagePerCover');
      expect(grid(root)[0].slice(0, 2)).toEqual(['10:00', '12,50 €']);
      // The filters did not change: no new request goes out.
      backend().expectNone(STATS_VIEW_URL);
      await pick('revenue');
      expect(router.url).not.toContain('heat=');
      expect(grid(root)[0].slice(0, 2)).toEqual(['10:00', '100,00 €']);
      backend().expectNone(STATS_VIEW_URL);
      backend().expectNone(STATS_QUERY_URL);
    });

    it('opens on the sold for a measure that does not exist', async () => {
      const { root } = await opened(`${BASE}?tab=heatmap&heat=nope`);
      expect(cardControl(root, 'STATS.HEATMAP.MEASURE')!.value).toBe('revenue');
    });

    it('draws nothing while the answer is not there, nor when the server has nothing to show', async () => {
      const waiting = await open(`${BASE}?tab=heatmap`);
      expect(waiting.root.querySelectorAll('fc-widget-card')).toHaveLength(1);
      expect(grid(waiting.root)).toEqual([]);
      waiting.view().flush(statsStreamText(viewAnswer('weekdayHourHeat', null)));
      await waiting.settle();
      expect(grid(waiting.root)).toEqual([]);
    });

    it('says how few days it read, when the period has fewer than two weeks', async () => {
      const page = await open(`${BASE}?tab=heatmap`);
      await page.answerView({
        ...viewAnswer('weekdayHourHeat', HEAT),
        meta: statsAnswer({}, { period: { from: '2026-11-01', to: '2026-11-07' } }).meta,
      });
      expect(page.root.textContent).toContain('STATS.HEATMAP.FEW_DAYS {"days":7}');
    });

    it('has no note about few days for a longer period', async () => {
      const { root } = await opened();
      expect(root.textContent).not.toContain('STATS.HEATMAP.FEW_DAYS');
    });

    it('shows the failure of the request with "Riprova"', async () => {
      const { root, settle } = await open(`${BASE}?tab=heatmap`);
      failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR');
      await settle();
      expect(root.querySelector('fc-widget-card .error-text')!.textContent).toBe(
        'STATS.ERROR.VALIDATION',
      );
      root.querySelector<HTMLButtonElement>('fc-widget-card .state button')!.click();
      await settle();
      backend()
        .expectOne(STATS_VIEW_URL)
        .flush(statsStreamText(viewAnswer('weekdayHourHeat', HEAT)));
      await settle();
      expect(grid(root)).toHaveLength(3);
    });

    it('carries the table of every measure in the file', async () => {
      const download = vi.fn(() => EMPTY);
      const page = await open(`${BASE}?tab=heatmap`, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await page.answerView(viewAnswer('weekdayHourHeat', HEAT));
      page.root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await page.settle();
      page.root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[1].click();
      await page.settle();
      const [, sent] = download.mock.calls[0] as unknown as [
        string,
        { report: { sections: { columns: { key: string }[] }[] } },
      ];
      expect(sent.report.sections[0].columns.map((column) => column.key)).toEqual([
        'weekday',
        'hour',
        ...HEAT_MEASURES,
      ]);
    });
  });

  describe('the hours by store', () => {
    const HOURS = statsResult([{ hour: 9, salesCount: 1, averageTicket: 1, revenue: 1 }]);
    const TWO = placeHours(
      [
        store('b', 300, [sold(9, 0, 0), sold(10, 80)]),
        store('a', 30, [sold(9, 10), sold(10, 0, 0)]),
      ],
      [9, 10],
    );
    const answerOf = (result: PlaceHoursResult | null) =>
      viewAnswer('placeHours', result, {}, { hours: HOURS });

    const figures = (root: HTMLElement) => [
      ...root.querySelectorAll('fc-stats-place-hours figure'),
    ];

    it('follows the request of the page: the extraction with its cancel, a failure with "Riprova"', async () => {
      const { view, root, settle } = await open(BASE);
      const card = () => root.querySelector('fc-stats-place-hours fc-widget-card');
      const first = view();
      expect(card()!.querySelector('.actions > button')).toBeNull();
      card()!.querySelector<HTMLButtonElement>('fc-stats-extraction-status button')!.click();
      await settle();
      expect(first.cancelled).toBe(true);
      card()!.querySelector<HTMLButtonElement>('.cancelled button')!.click();
      await settle();
      failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR');
      await settle();
      expect(card()!.querySelector('.error-text')!.textContent).toBe('STATS.ERROR.VALIDATION');
      card()!.querySelector<HTMLButtonElement>('.state button')!.click();
      await settle();
      view().flush(statsStreamText(answerOf(null)));
      await settle();
      // With fewer than two stores the server has no result, and there is no card.
      expect(card()).toBeNull();
    });

    it('puts the info button of its guide next to the title, when the server has it', async () => {
      const { answerView, root } = await open(
        BASE,
        [],
        [{ id: 'timeSlots.byPlace', title: 'Per punto vendita', text: 'Che cosa è.', related: [] }],
      );
      await answerView(answerOf(TWO));
      expect(
        root.querySelector('fc-stats-place-hours fc-widget-card fc-stats-guide button'),
      ).not.toBeNull();
    });

    it('is a full card with the period under its title and the CSV of the stores and hours', async () => {
      const saveText = vi.fn();
      const { answerView, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { saveText } },
      ]);
      await answerView(answerOf(TWO));
      const card = root.querySelector('fc-stats-place-hours fc-widget-card')!;
      expect(card.getAttribute('data-span')).toBe('full');
      expect(card.querySelector('.subtitle')!.textContent).toContain('STATS.COMPARISON.RANGE');
      card.querySelector<HTMLButtonElement>('.actions button')!.click();
      await settle();
      const [text, type, name] = saveText.mock.calls[0] as [string, string, string];
      expect(type).toBe('text/csv;charset=utf-8');
      expect(name).toBe('stats-time-slots-by-place-title-2026-11-01_2026-11-30.csv');
      const lines = text.split('\r\n');
      expect(lines).toContain(
        '"STATS.COLUMN.place";"STATS.COLUMN.hour";"STATS.COLUMN.revenue";"STATS.COLUMN.salesCount"',
      );
      expect(lines).toContain('"Bar b";"10:00";80,00;2');
      expect(lines).toContain('"Bar a";"09:00";10,00;2');
    });

    it('has the subtitle of the page under its title, and no period in its file while the filters have none', async () => {
      const saveText = vi.fn();
      const { answerView, harness, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { saveText } },
      ]);
      await answerView(answerOf(TWO));
      harness.fixture.debugElement
        .query(By.directive(TimeSlots))
        .injector.get(StatsFilters)
        .showResolved(null);
      await settle();
      const card = root.querySelector('fc-stats-place-hours fc-widget-card')!;
      expect(card.querySelector('.subtitle')!.textContent).toBe(
        root.querySelector('fc-stats-section .subtitle')!.textContent,
      );
      card.querySelector<HTMLButtonElement>('.actions button')!.click();
      const [text, , name] = saveText.mock.calls[0] as [string, string, string];
      expect(name).toBe('stats-time-slots-by-place-title.csv');
      expect(text).not.toContain('STATS.CARD.CSV_PERIOD');
    });

    it('draws a chart per store, in the order of the server, on the same scale', async () => {
      const { answerView, root } = await open(BASE);
      await answerView(
        answerOf(
          placeHours(
            [
              store('b', 300, [sold(9, 40), sold(10, 80)]),
              store('a', 30, [sold(9, 10), sold(10, 20)]),
            ],
            [9, 10],
          ),
        ),
      );
      expect(root.querySelector('fc-stats-place-hours h2')!.textContent).toBe(
        'STATS.TIME_SLOTS.BY_PLACE.TITLE',
      );
      expect(root.querySelector('fc-stats-place-hours .note')!.textContent).toContain(
        'STATS.TIME_SLOTS.BY_PLACE.NOTE',
      );
      const [first, second] = figures(root);
      expect(first.querySelector('strong')!.textContent).toBe('Bar b');
      expect(first.querySelector('figcaption span')!.textContent).toContain('300,00');
      expect(first.querySelector('svg')!.getAttribute('aria-label')).toContain(
        'STATS.TIME_SLOTS.BY_PLACE.LABEL',
      );
      const heights = (figure: Element) =>
        [...figure.querySelectorAll('rect')].map((rect) => Number(rect.getAttribute('height')));
      // The largest hour of any store (80) fills the chart; the others are in proportion to it.
      expect(heights(first)).toEqual([40, 80]);
      expect(heights(second)).toEqual([10, 20]);
      expect(second.querySelector('rect title')!.textContent).toContain('09:00');
      expect(first.querySelector('.span')!.textContent).toBe('09:00 – 10:00');
      expect(
        [...first.querySelectorAll('tbody tr')].map((row) =>
          [...row.children].map((cell) => plain(cell.textContent!.trim())),
        ),
      ).toEqual([
        ['09:00', '40,00 €', '2'],
        ['10:00', '80,00 €', '2'],
      ]);
      expect(root.querySelector('fc-stats-place-hours .note + .grid')).not.toBeNull();
    });

    it('draws the stores of the result and says how many are left out, and that some hours may be missing', async () => {
      const { answerView, root } = await open(BASE);
      const ids = Array.from({ length: 12 }, (_, index) => `p${13 - index}`);
      await answerView(
        answerOf(
          placeHours(
            ids.map((id) => store(id, Number(id.slice(1)), [sold(9, 5)])),
            [9],
            { more: 2, truncated: true },
          ),
        ),
      );
      expect(figures(root)).toHaveLength(12);
      const notes = [...root.querySelectorAll('fc-stats-place-hours .note')].map(
        (note) => note.textContent,
      );
      expect(notes[1]).toBe('STATS.TIME_SLOTS.BY_PLACE.TRUNCATED');
      expect(notes.at(-1)).toBe('STATS.TIME_SLOTS.BY_PLACE.MORE {"count":2}');
    });

    it('has no note about stores left out when all are drawn', async () => {
      const { answerView, root } = await open(BASE);
      await answerView(
        answerOf(placeHours([store('a', 3, [sold(9, 3)]), store('b', 2, [sold(9, 2)])], [9])),
      );
      expect(root.querySelectorAll('fc-stats-place-hours .note')).toHaveLength(1);
    });

    it('has the peak of a store at its earliest hour, and the bars of no height where nothing sold', async () => {
      const { answerView, root } = await open(BASE);
      await answerView(
        answerOf(
          placeHours(
            [store('a', 6, [sold(9, 5), sold(10, 1)]), store('b', 0, [sold(9, 0), sold(10, 0, 0)])],
            [9, 10],
          ),
        ),
      );
      const [first, second] = figures(root);
      expect(first.querySelector('svg')!.getAttribute('aria-label')).toContain('"hour":"09:00"');
      const quiet = root.querySelectorAll('fc-stats-place-hours rect');
      expect([...quiet].map((rect) => rect.getAttribute('height'))).toEqual(['80', '16', '0', '0']);
      expect(second.querySelectorAll('rect')).toHaveLength(2);
    });

    it('draws bars of no height, not a division by zero, when no store sold anything', async () => {
      const { answerView, root } = await open(BASE);
      await answerView(
        answerOf(placeHours([store('a', 0, [sold(9, 0)]), store('b', 0, [sold(9, 0)])], [9])),
      );
      expect(
        [...root.querySelectorAll('fc-stats-place-hours rect')].map((rect) =>
          rect.getAttribute('height'),
        ),
      ).toEqual(['0', '0']);
    });

    it('is hidden when the server has no stores to compare (fewer than two)', async () => {
      const { answerView, root } = await open(BASE);
      await answerView(answerOf(null));
      expect(root.querySelector('fc-stats-place-hours fc-widget-card')).toBeNull();
    });

    it('is not on the other tabs', async () => {
      const { answer, root } = await open(`${BASE}?tab=slots`);
      await answer(statsAnswer({}));
      expect(root.querySelector('fc-stats-place-hours')).toBeNull();
    });
  });

  it('opens on the hours for a tab that does not exist', async () => {
    const { view } = await open(`${BASE}?tab=nope`);
    const sent = view();
    expect(sent.request.body).toMatchObject({ view: 'placeHours' });
    sent.flush(statsStreamText(viewAnswer('placeHours', null)));
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answerView } = await open(BASE);
    await answerView(viewAnswer('placeHours', null));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('slots');
  });
});
