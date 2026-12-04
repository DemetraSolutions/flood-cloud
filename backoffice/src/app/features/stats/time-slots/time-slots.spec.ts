import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { EMPTY } from 'rxjs';
import { API, backend, failStream } from '../../../../testing/api';
import {
  cardControl,
  openStatsPage as open,
  plainText as plain,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { StatsFilters } from '../stats-filters';
import { TimeSlots } from './time-slots';
import { HEAT_MEASURES, TIME_SLOTS_VIEWS } from './time-slots-views';

const BASE = `/groups/${STATS_GROUP}/stats/time-slots`;

describe('TimeSlots', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the hours', async () => {
    const { root, request } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.TIME_SLOTS.TAB.hours',
      'STATS.TIME_SLOTS.TAB.slots',
      'STATS.TIME_SLOTS.TAB.heatmap',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.TIME_SLOTS.TAB.hours',
    );
    const sent = request();
    expect(sent.request.body).toMatchObject({ queries: TIME_SLOTS_VIEWS.hours.queries });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the 24 hours from the opening of the first store, with zeros and totals', async () => {
    const { answer, section } = await open(BASE);
    await answer(
      statsAnswer({
        hours: statsResult(
          [
            { hour: 5, salesCount: 2, averageTicket: 5, revenue: 10 },
            { hour: 0, salesCount: 1, averageTicket: 7, revenue: 7 },
          ],
          { salesCount: 3, averageTicket: 5.67, revenue: 17 },
        ),
      }),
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

  describe('the heat map', () => {
    const HEAT = statsResult([
      {
        weekday: 1,
        hour: 10,
        revenue: 100,
        salesCount: 4,
        averageTicket: 25,
        covers: 8,
        averagePerCover: 12.5,
      },
      {
        weekday: 2,
        hour: 12,
        revenue: 0,
        salesCount: 0,
        averageTicket: 0,
        covers: 0,
        averagePerCover: 0,
      },
    ]);

    const grid = (root: HTMLElement) =>
      [...root.querySelectorAll('fc-stats-heat fc-chart tbody tr')].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );

    async function opened(url = `${BASE}?tab=heatmap`) {
      const page = await open(url);
      await page.answer(statsAnswer({ heat: HEAT }));
      return page;
    }

    it('asks every measure once and draws the sold by default, empty where there is no data', async () => {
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
      const { root, request } = await opened(`${BASE}?tab=heatmap&heat=averageTicket`);
      expect(cardControl(root, 'STATS.HEATMAP.MEASURE')!.value).toBe('averageTicket');
      expect(grid(root)[0].slice(0, 3)).toEqual(['10:00', '25,00 €', '–']);
      expect(grid(root)[2].slice(0, 3)).toEqual(['12:00', '–', '–']);
      expect(() => request()).toThrow();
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
      backend().expectNone(STATS_QUERY_URL);
      await pick('revenue');
      expect(router.url).not.toContain('heat=');
      expect(grid(root)[0].slice(0, 2)).toEqual(['10:00', '100,00 €']);
      backend().expectNone(STATS_QUERY_URL);
    });

    it('opens on the sold for a measure that does not exist', async () => {
      const { root } = await opened(`${BASE}?tab=heatmap&heat=nope`);
      expect(cardControl(root, 'STATS.HEATMAP.MEASURE')!.value).toBe('revenue');
    });

    it('draws nothing while the answer is not there', async () => {
      const { root, request } = await open(`${BASE}?tab=heatmap`);
      expect(root.querySelectorAll('fc-widget-card')).toHaveLength(1);
      expect(grid(root)).toEqual([]);
      request().flush(statsStreamText(statsAnswer({})));
    });

    it('carries the table of every measure in the file', async () => {
      const download = vi.fn(() => EMPTY);
      const page = await open(`${BASE}?tab=heatmap`, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await page.answer(statsAnswer({ heat: HEAT }));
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
    const place = (id: string, revenue: number) => ({
      place: id,
      placeLabel: `Bar ${id}`,
      revenue,
    });
    const hour = (id: string, at: number, revenue: number) => ({
      place: id,
      hour: at,
      revenue,
      salesCount: 2,
    });
    const HOURS = statsResult([{ hour: 9, salesCount: 1, averageTicket: 1, revenue: 1 }]);

    const figures = (root: HTMLElement) => [
      ...root.querySelectorAll('fc-stats-place-hours figure'),
    ];

    it('follows the request of the page: the extraction with its cancel, a failure with "Riprova"', async () => {
      const { request, root, settle } = await open(BASE);
      const card = () => root.querySelector('fc-stats-place-hours fc-widget-card');
      const first = request();
      expect(card()!.querySelector('.actions > button')).toBeNull();
      card()!.querySelector<HTMLButtonElement>('fc-stats-extraction-status button')!.click();
      await settle();
      expect(first.cancelled).toBe(true);
      card()!.querySelector<HTMLButtonElement>('.cancelled button')!.click();
      await settle();
      failStream(backend(), STATS_QUERY_URL.slice(API.length), 'VALIDATION_ERROR');
      await settle();
      expect(card()!.querySelector('.error-text')!.textContent).toBe('STATS.ERROR.VALIDATION');
      card()!.querySelector<HTMLButtonElement>('.state button')!.click();
      await settle();
      request().flush(statsStreamText(statsAnswer({ hours: HOURS })));
      await settle();
      // With fewer than two stores there is no card.
      expect(card()).toBeNull();
    });

    it('puts the info button of its guide next to the title, when the server has it', async () => {
      const { answer, root } = await open(
        BASE,
        [],
        [{ id: 'timeSlots.byPlace', title: 'Per punto vendita', text: 'Che cosa è.', related: [] }],
      );
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 30), place('b', 300)]),
          placeHours: statsResult([hour('a', 9, 10), hour('b', 10, 80)]),
        }),
      );
      expect(
        root.querySelector('fc-stats-place-hours fc-widget-card fc-stats-guide button'),
      ).not.toBeNull();
    });

    it('is a full card with the period under its title and the CSV of the stores and hours', async () => {
      const saveText = vi.fn();
      const { answer, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { saveText } },
      ]);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 30), place('b', 300)]),
          placeHours: statsResult([hour('a', 9, 10), hour('b', 10, 80)]),
        }),
      );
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
    });

    it('has the subtitle of the page under its title, and no period in its file while the filters have none', async () => {
      const saveText = vi.fn();
      const { answer, harness, root, settle } = await open(BASE, [
        { provide: StatsExportApi, useValue: { saveText } },
      ]);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 30), place('b', 300)]),
          placeHours: statsResult([hour('a', 9, 10), hour('b', 10, 80)]),
        }),
      );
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

    it('draws a chart per store, the ones that sold the most first, on the same scale', async () => {
      const { answer, root } = await open(BASE);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 30), place('b', 300)]),
          placeHours: statsResult([
            hour('a', 9, 10),
            hour('a', 10, 20),
            hour('b', 10, 80),
            hour('b', 9, 40),
          ]),
        }),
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

    it('draws the 12 stores that sold the most and says how many are left out', async () => {
      const { answer, root } = await open(BASE);
      const ids = Array.from({ length: 14 }, (_, index) => `p${index}`);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult(ids.map((id, index) => place(id, index + 1))),
          placeHours: statsResult(
            ids.map((id) => hour(id, 9, 5)),
            {},
            true,
          ),
        }),
      );
      expect(figures(root)).toHaveLength(12);
      const notes = [...root.querySelectorAll('fc-stats-place-hours .note')].map(
        (note) => note.textContent,
      );
      expect(notes[1]).toBe('STATS.TIME_SLOTS.BY_PLACE.TRUNCATED');
      expect(notes.at(-1)).toBe('STATS.TIME_SLOTS.BY_PLACE.MORE {"count":2}');
    });

    it('has no note about stores left out when all are drawn', async () => {
      const { answer, root } = await open(BASE);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 3), place('b', 2)]),
          placeHours: statsResult([hour('a', 9, 3), hour('b', 9, 2)]),
        }),
      );
      expect(root.querySelectorAll('fc-stats-place-hours .note')).toHaveLength(1);
    });

    it('has the peak of a store at its earliest hour, and the bars of no height where nothing sold', async () => {
      const { answer, root } = await open(BASE);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 6), place('b', 0)]),
          placeHours: statsResult([hour('a', 9, 5), hour('a', 10, 1), hour('b', 9, 0)]),
        }),
      );
      const [first, second] = figures(root);
      expect(first.querySelector('svg')!.getAttribute('aria-label')).toContain('"hour":"09:00"');
      const quiet = root.querySelectorAll('fc-stats-place-hours rect');
      expect([...quiet].map((rect) => rect.getAttribute('height'))).toEqual(['80', '16', '0', '0']);
      expect(second.querySelectorAll('rect')).toHaveLength(2);
    });

    it('draws bars of no height, not a division by zero, when no store sold anything', async () => {
      const { answer, root } = await open(BASE);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 0), place('b', 0)]),
          placeHours: statsResult([hour('a', 9, 0), hour('b', 9, 0)]),
        }),
      );
      expect(
        [...root.querySelectorAll('fc-stats-place-hours rect')].map((rect) =>
          rect.getAttribute('height'),
        ),
      ).toEqual(['0', '0']);
    });

    it('is hidden with one store only', async () => {
      const { answer, root } = await open(BASE);
      await answer(
        statsAnswer({
          hours: HOURS,
          byPlace: statsResult([place('a', 3)]),
          placeHours: statsResult([hour('a', 9, 3)]),
        }),
      );
      expect(root.querySelector('fc-stats-place-hours fc-widget-card')).toBeNull();
    });

    it('is not on the other tabs', async () => {
      const { answer, root } = await open(`${BASE}?tab=slots`);
      await answer(statsAnswer({}));
      expect(root.querySelector('fc-stats-place-hours')).toBeNull();
    });
  });

  it('opens on the hours for a tab that does not exist', async () => {
    const { request } = await open(`${BASE}?tab=nope`);
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('hours');
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answer } = await open(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('slots');
  });
});
