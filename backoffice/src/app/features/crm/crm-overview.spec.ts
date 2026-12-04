import { HttpEventType } from '@angular/common/http';
import { EMPTY } from 'rxjs';
import { API, backend, failStream, errorBody } from '../../../testing/api';
import {
  answerGuides,
  STATS_CURRENCIES_URL,
  STATS_GUIDES_URL,
  statsStreamText,
} from '../../../testing/stats';
import {
  CRM_GROUP,
  CRM_PLACE,
  crmLoyalty,
  crmMeta,
  crmOverview,
  crmUrl,
  openCrm,
  squash,
  crmGuide,
  guideButton,
} from '../../../testing/crm';
import { StatsExportApi } from '../stats/stats-export-api';
import { Guide } from '../stats/stats-guides';
import { CrmOverviewAnswer } from './crm.types';

const BASE = `/groups/${CRM_GROUP}/crm`;
const OVERVIEW = 'overview/stream';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';

async function open(
  url = BASE,
  options: {
    answer?: CrmOverviewAnswer;
    permissions?: string[];
    export?: boolean;
    guides?: Guide[];
  } = {},
) {
  const download = vi.fn(() => EMPTY);
  const page = await openCrm(url, {
    permissions: options.permissions,
    guides: options.guides,
    providers: options.export ? [{ provide: StatsExportApi, useValue: { download } }] : [],
  });
  if (options.answer !== undefined) {
    await page.answer(OVERVIEW, options.answer);
  }
  const block = (id: string) => page.root.querySelector(`section[aria-labelledby="${id}"]`)!;
  const cells = (id: string, part: 'tbody' | 'tfoot' = 'tbody') =>
    [...block(id).querySelectorAll(`fc-stats-table ${part} tr`)].map((row) =>
      [...row.children].map((cell) => squash(cell)),
    );
  const figures = (id: string) =>
    [...block(id).querySelectorAll('.figure')].map((figure) =>
      [...figure.children].map((part) => squash(part)),
    );
  return { ...page, download, block, cells, figures };
}

describe('CrmOverview', () => {
  afterEach(() => {
    answerGuides();
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('asks for the period and the stores of the filters, never for the hours', async () => {
    const { request } = await open(
      `${BASE}?period=lastWeek&places=${CRM_PLACE}&fromTime=08:00&toTime=20:00`,
    );
    const sent = request(OVERVIEW);
    expect(sent.request.method).toBe('POST');
    expect(sent.request.headers.get('Authorization')).toBeNull();
    expect(sent.request.body).toEqual({ period: 'lastWeek', places: [CRM_PLACE] });
    sent.flush('');
  });

  it('sends nothing while the custom period is not valid', async () => {
    const { root } = await open(`${BASE}?from=2026-11-10&to=2026-11-01`);
    backend().expectNone(crmUrl(OVERVIEW));
    expect(root.querySelector('.issue')!.textContent).toContain('STATS.ISSUE.ORDER');
  });

  it('shows a skeleton and the progress bar while it waits, then the blocks', async () => {
    const { request, root, settle } = await open();
    expect(root.querySelector('fc-skeleton')).not.toBeNull();
    expect(root.querySelector('fc-crm-state .content')!.getAttribute('aria-busy')).toBe('true');
    const sent = request(OVERVIEW);
    const line = `${JSON.stringify({ type: 'progress', done: 1, total: 3 })}\n`;
    sent.event({ type: HttpEventType.DownloadProgress, loaded: line.length, partialText: line });
    await settle();
    expect(squash(root.querySelector('fc-stats-progress-bar'))).toContain(
      'STATS.PROGRESS.BLOCK {"current":2,"total":3}',
    );
    sent.flush(`${line}${JSON.stringify({ type: 'result', data: crmOverview() })}\n`);
    await settle();
    expect(root.querySelector('fc-skeleton')).toBeNull();
    expect(root.querySelector('fc-stats-progress-bar')).toBeNull();
    expect(root.querySelectorAll('section.section')).toHaveLength(8);
  });

  it('tells the horizons of the numbers: the window and the history since the first sale', async () => {
    const { block } = await open(BASE, { answer: crmOverview() });
    expect([...block('crm-horizons').querySelectorAll('p')].map((p) => squash(p))).toEqual([
      'CRM.OVERVIEW.HORIZON_WINDOW {"months":12,"from":"1 dic 2025","to":"30 nov 2026"}',
      'CRM.OVERVIEW.HORIZON_HISTORY {"since":"15 mar 2024"}',
    ]);
    expect(
      [...block('crm-horizons').querySelectorAll('details dt')].map((dt) => squash(dt)),
    ).toEqual([
      'CRM.DEFINITION.VISIT_TERM',
      'CRM.DEFINITION.WINDOW_TERM',
      'CRM.DEFINITION.STATUS_TERM',
      'CRM.DEFINITION.COHORT_TERM',
      'CRM.DEFINITION.RFM_TERM',
    ]);
  });

  it('says so when the group has no sale with a customer yet', async () => {
    const { block } = await open(BASE, {
      answer: crmOverview({ meta: crmMeta({ dataSince: null }) }),
    });
    expect(squash(block('crm-horizons').querySelectorAll('p')[1])).toBe(
      'CRM.OVERVIEW.HORIZON_HISTORY_NONE',
    );
  });

  it('shows the active, new, returning and dormant customers, with revenue and the day of the dormant ones', async () => {
    const { figures } = await open(BASE, { answer: crmOverview() });
    expect(figures('crm-customers')).toEqual([
      ['CRM.OVERVIEW.FIGURE.active', '120'],
      ['CRM.OVERVIEW.FIGURE.new', '30', '1500,50 €'],
      ['CRM.OVERVIEW.FIGURE.returning', '60', '4200,00 €'],
      ['CRM.OVERVIEW.FIGURE.dormant', '25', 'CRM.OVERVIEW.DORMANT_AS_OF {"day":"30 nov 2026"}'],
    ]);
  });

  it('links to the birthdays with their count, keeping the filters', async () => {
    const { block, query } = await open(`${BASE}?period=today`, { answer: crmOverview() });
    const link = block('crm-customers').querySelector('a')!;
    expect(squash(link.closest('p'))).toBe(
      'CRM.OVERVIEW.BIRTHDAYS {"count":3,"days":7} CRM.OVERVIEW.BIRTHDAYS_LINK',
    );
    expect(link.getAttribute('href')).toBe(`${BASE}/birthdays`);
    expect(query()['period']).toBe('today');
  });

  it('says nothing of the birthdays when the server sends none', async () => {
    const { block } = await open(BASE, { answer: crmOverview({ birthdays: null }) });
    expect(block('crm-customers').querySelector('a')).toBeNull();
  });

  it('shows how often the customers came, as a chart and a table with unknown shares as dashes', async () => {
    const { cells, block, charts } = await open(BASE, { answer: crmOverview() });
    expect(cells('crm-frequency')).toEqual([
      ['CRM.OVERVIEW.BUCKET.1', '50', '900,00 €', '20%'],
      ['CRM.OVERVIEW.BUCKET.2-3', '40', '1800,00 €', '40%'],
      ['CRM.OVERVIEW.BUCKET.4-9', '20', '2000,00 €', '–'],
      ['CRM.OVERVIEW.BUCKET.10+', '10', '1000,50 €', '10%'],
    ]);
    expect(
      [...block('crm-frequency').querySelectorAll('fc-stats-table thead th')].map((th) =>
        squash(th),
      ),
    ).toEqual([
      'CRM.OVERVIEW.COLUMN.BUCKET',
      'CRM.OVERVIEW.COLUMN.CUSTOMERS',
      'CRM.OVERVIEW.COLUMN.REVENUE',
      'CRM.OVERVIEW.COLUMN.SHARE',
    ]);
    expect(block('crm-frequency').querySelector('fc-chart')).not.toBeNull();
    expect(JSON.stringify(charts.options)).toContain('CRM.OVERVIEW.BUCKET.4-9');
  });

  it('shows the concentration of the revenue, the shares unknown as dashes', async () => {
    const { figures } = await open(BASE, { answer: crmOverview() });
    expect(figures('crm-concentration')).toEqual([
      ['CRM.OVERVIEW.CONCENTRATION_FIGURE.CUSTOMERS', '120'],
      ['CRM.OVERVIEW.CONCENTRATION_FIGURE.REVENUE', '5700,50 €'],
      [
        'CRM.OVERVIEW.CONCENTRATION_FIGURE.TOP10',
        '33,3%',
        'CRM.OVERVIEW.TOP_NOTE {"customers":10,"revenue":"1900,00 €"}',
      ],
      [
        'CRM.OVERVIEW.CONCENTRATION_FIGURE.TOP10_PERCENT',
        '–',
        'CRM.OVERVIEW.TOP_NOTE {"customers":12,"revenue":"2500,00 €"}',
      ],
    ]);
  });

  it('shows the identified sales month by month, the months without sales as dashes, and the totals', async () => {
    const { cells, block, charts } = await open(BASE, { answer: crmOverview() });
    expect(cells('crm-identification')).toEqual([
      ['ott 2026', '200', '80', '40%', '50%', '3'],
      ['nov 2026', '0', '0', '–', '–', '0'],
    ]);
    expect(cells('crm-identification', 'tfoot')).toEqual([
      ['STATS.TOTAL', '200', '80', '40%', '50%', '3'],
    ]);
    expect(
      [...block('crm-identification').querySelectorAll('fc-stats-table thead th')].map((th) =>
        squash(th),
      ),
    ).toEqual([
      'CRM.OVERVIEW.COLUMN.MONTH',
      'CRM.OVERVIEW.COLUMN.SALES',
      'CRM.OVERVIEW.COLUMN.IDENTIFIED_SALES',
      'CRM.OVERVIEW.COLUMN.SALES_SHARE',
      'CRM.OVERVIEW.COLUMN.REVENUE_SHARE',
      'CRM.OVERVIEW.COLUMN.COPIES',
    ]);
    const drawn = JSON.stringify(charts.options);
    expect(drawn).toContain('CRM.OVERVIEW.COLUMN.SALES_SHARE');
    expect(drawn).toContain('nov 2026');
  });

  it('shows the cohorts with their return, a heat from the rate, the incomplete ones marked and the rate of a small cohort hidden', async () => {
    const { block, cells } = await open(BASE, { answer: crmOverview() });
    expect([...block('crm-cohorts').querySelectorAll('thead th')].map((th) => squash(th))).toEqual([
      'CRM.OVERVIEW.COLUMN.COHORT',
      'CRM.OVERVIEW.COLUMN.CUSTOMERS',
      'CRM.OVERVIEW.COHORT_AFTER {"months":1}',
      'CRM.OVERVIEW.COHORT_AFTER {"months":3}',
      'CRM.OVERVIEW.COHORT_AFTER {"months":6}',
      'CRM.OVERVIEW.COHORT_AFTER {"months":12}',
    ]);
    const rows = [...block('crm-cohorts').querySelectorAll('tbody tr')].map((row) =>
      [...row.children].map((cell) => squash(cell)),
    );
    expect(rows).toEqual([
      ['mag 2026', '40', '40% (16)', '50% (20)', '60% (24)', '0% (0) CRM.OVERVIEW.INCOMPLETE'],
      [
        'ott 2026',
        '8',
        '3 (–)',
        '0 (–) CRM.OVERVIEW.INCOMPLETE',
        '0 (–) CRM.OVERVIEW.INCOMPLETE',
        '0 (–) CRM.OVERVIEW.INCOMPLETE',
      ],
    ]);
    const heats = [...block('crm-cohorts').querySelectorAll<HTMLElement>('td.heat')].map((td) =>
      td.style.getPropertyValue('--heat'),
    );
    expect(heats).toEqual(['0.4', '0.5', '0.6', '0', '0', '0', '0', '0']);
    expect(block('crm-cohorts').querySelectorAll('.mark')).toHaveLength(4);
    expect(block('crm-cohorts').querySelector('[role=region]')!.getAttribute('tabindex')).toBe('0');
    expect(cells('crm-cohorts')).toEqual([]);
  });

  it('says so when there is no cohort', async () => {
    const { block } = await open(BASE, { answer: crmOverview({ cohorts: [] }) });
    expect(block('crm-cohorts').querySelector('table')).toBeNull();
    expect(squash(block('crm-cohorts').querySelectorAll('p')[1])).toBe(
      'CRM.OVERVIEW.COHORTS_EMPTY',
    );
  });

  it('shows the RFM segments with the method, and the meaning of each segment', async () => {
    const { block, cells } = await open(BASE, { answer: crmOverview() });
    expect(squash(block('crm-rfm').querySelector('p'))).toBe(
      'CRM.OVERVIEW.RFM_NOTE {"count":110,"method":"CRM.RFM.METHOD.quintiles"}',
    );
    expect(block('crm-rfm').querySelector('[role=note]')).toBeNull();
    expect(cells('crm-rfm')).toEqual([
      ['CRM.SEGMENT.champions', '20', '3000,00 €', '50%'],
      ['CRM.SEGMENT.lost', '30', '100,00 €', '–'],
    ]);
    const meaning = block('crm-rfm').querySelectorAll('details dt');
    expect(meaning).toHaveLength(11);
    expect(squash(meaning[0])).toBe('CRM.SEGMENT.champions');
    expect(squash(meaning[0].nextElementSibling)).toBe('CRM.SEGMENT_MEANING.champions');
    expect(squash(meaning[10])).toBe('CRM.SEGMENT.lost');
  });

  it('warns that the score does not tell customers apart, naming the dimensions', async () => {
    const { block } = await open(BASE, {
      answer: crmOverview({
        rfm: {
          ...crmOverview().rfm,
          method: 'terciles',
          discriminating: { recency: false, frequency: true, monetary: false },
        },
      }),
    });
    expect(squash(block('crm-rfm').querySelector('[role=note]'))).toBe(
      'CRM.OVERVIEW.RFM_BLUNT {"dimensions":"CRM.RFM.DIMENSION.recency, CRM.RFM.DIMENSION.monetary"}',
    );
    expect(squash(block('crm-rfm').querySelector('p'))).toContain('CRM.RFM.METHOD.terciles');
  });

  it('shows the loyalty cards of the whole group with their balances', async () => {
    const { block, figures } = await open(BASE, { answer: crmOverview() });
    expect(squash(block('crm-loyalty').querySelector('p'))).toBe('CRM.OVERVIEW.LOYALTY_NOTE');
    expect(figures('crm-loyalty')).toEqual([
      ['CRM.OVERVIEW.LOYALTY_FIGURE.pointsEarned', '1000'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.pointsUsed', '400'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.creditLoaded', '500,50 €'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.creditUsed', '200,00 €'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.activeCards', '75'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.prepaidInCirculation', '1234,50 €'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.pointsHeld', '600'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.cardHolders', '90'],
    ]);
  });

  it('shows only the movements of the stores of a perimeter, never the balances', async () => {
    const { block, figures } = await open(BASE, {
      answer: crmOverview({
        loyalty: crmLoyalty({
          scope: 'perimeter',
          prepaidInCirculation: null,
          pointsHeld: null,
          cardHolders: null,
        }),
      }),
    });
    expect(squash(block('crm-loyalty').querySelector('p'))).toBe('CRM.OVERVIEW.LOYALTY_PERIMETER');
    expect(figures('crm-loyalty').map(([name]) => name)).toEqual([
      'CRM.OVERVIEW.LOYALTY_FIGURE.pointsEarned',
      'CRM.OVERVIEW.LOYALTY_FIGURE.pointsUsed',
      'CRM.OVERVIEW.LOYALTY_FIGURE.creditLoaded',
      'CRM.OVERVIEW.LOYALTY_FIGURE.creditUsed',
      'CRM.OVERVIEW.LOYALTY_FIGURE.activeCards',
    ]);
  });

  it('shows a balance the group did not send as a dash', async () => {
    const { figures } = await open(BASE, {
      answer: crmOverview({
        loyalty: crmLoyalty({ prepaidInCirculation: null, pointsHeld: null, cardHolders: null }),
      }),
    });
    expect(figures('crm-loyalty').slice(5)).toEqual([
      ['CRM.OVERVIEW.LOYALTY_FIGURE.prepaidInCirculation', '–'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.pointsHeld', '–'],
      ['CRM.OVERVIEW.LOYALTY_FIGURE.cardHolders', '–'],
    ]);
  });

  it('leaves the loyalty block out when the caller may not see the cards', async () => {
    const { root } = await open(BASE, { answer: crmOverview({ loyalty: null }) });
    expect(root.querySelector('#crm-loyalty')).toBeNull();
    expect(root.querySelectorAll('section.section')).toHaveLength(7);
  });

  it('publishes the days of the period the server resolved to the filter bar', async () => {
    const { root } = await open(BASE, { answer: crmOverview() });
    expect(squash(root.querySelector('.resolved'))).toContain('STATS.FILTER.RESOLVED');
    expect(squash(root.querySelector('.resolved'))).toContain('1 nov 2026');
  });

  describe('guides', () => {
    /** The guide of every block, by the id of its title. */
    const GUIDES = {
      'crm-horizons': 'crm.window',
      'crm-customers': 'crm.customers',
      'crm-frequency': 'crm.frequency',
      'crm-concentration': 'crm.concentration',
      'crm-identification': 'crm.identification',
      'crm-cohorts': 'crm.cohorts',
      'crm-rfm': 'crm.rfm',
      'crm-loyalty': 'crm.loyalty',
    };

    it('puts the info button of its guide next to the title of every block, when the server has it', async () => {
      const { block } = await open(BASE, {
        answer: crmOverview(),
        guides: Object.values(GUIDES).map(crmGuide),
      });
      for (const [title, id] of Object.entries(GUIDES)) {
        expect(guideButton(block(title).querySelector('.heading')!)).toBe(
          `STATS.GUIDE.READ {"title":"${id}"}`,
        );
      }
    });

    it('draws no info button and shows no error when the guides cannot be read', async () => {
      const { request, root, settle } = await open();
      request(OVERVIEW).flush(statsStreamText(crmOverview() as never));
      await settle();
      backend()
        .match(STATS_CURRENCIES_URL)
        .forEach((sent) => sent.flush({ data: [{ code: 'EUR' }] }));
      backend()
        .expectOne(STATS_GUIDES_URL)
        .flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
      await settle();
      expect(root.querySelectorAll('section.section')).toHaveLength(8);
      expect(root.querySelector('fc-stats-guide button')).toBeNull();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });
  });

  describe('export', () => {
    it('is offered only to who holds crm:export', async () => {
      const without = await open(BASE, { answer: crmOverview() });
      expect(without.root.querySelector('fc-stats-export')).toBeNull();
    });

    it('sends the filters, without hours, to the export of the overview once there is an answer', async () => {
      const { root, settle, download, request } = await open(
        `${BASE}?period=today&places=${CRM_PLACE}&fromTime=08:00`,
        { permissions: ['crm:read', 'crm:export'], export: true },
      );
      expect(root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(true);
      request(OVERVIEW).flush(`${JSON.stringify({ type: 'result', data: crmOverview() })}\n`);
      await settle();
      const button = root.querySelector<HTMLButtonElement>('fc-stats-export button')!;
      expect(button.disabled).toBe(false);
      button.click();
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export .entries button')!.click();
      await settle();
      expect(download).toHaveBeenCalledWith(
        CRM_GROUP,
        { query: { period: 'today', places: [CRM_PLACE] }, format: 'csv' },
        'crm/overview/export',
      );
    });
  });

  describe('failures', () => {
    it('explains a failure, gives the request id and reads again on retry', async () => {
      const { root, settle, request } = await open();
      failStream(backend(), `/v1/groups/${CRM_GROUP}/crm/${OVERVIEW}`, 'STATS_TOO_HEAVY', {
        headers: { 'X-Request-Id': 'req-77' },
      });
      await settle();
      const error = root.querySelector('fc-error-state')!;
      expect(squash(error)).toContain('STATS.ERROR.TOO_HEAVY');
      expect(squash(error)).toContain('req-77');
      expect(root.querySelector('section.section')).toBeNull();
      error.querySelector('button')!.click();
      await settle();
      request(OVERVIEW).flush(`${JSON.stringify({ type: 'result', data: crmOverview() })}\n`);
      await settle();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(root.querySelector('#crm-horizons')).not.toBeNull();
    });

    it('stops the request on "Annulla", says so and asks again on retry', async () => {
      const { root, settle, request } = await open();
      const sent = request(OVERVIEW);
      root.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
      await settle();
      expect(sent.cancelled).toBe(true);
      expect(squash(root.querySelector('fc-error-state'))).toContain('STATS.PROGRESS.CANCELLED');
      root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
      await settle();
      request(OVERVIEW).flush(`${JSON.stringify({ type: 'result', data: crmOverview() })}\n`);
      await settle();
      expect(root.querySelector('#crm-horizons')).not.toBeNull();
    });
  });

  describe('privacy', () => {
    it('does not show the answer of a group once the group in the URL is another', async () => {
      const { root, settle, harness, request } = await open(BASE, { answer: crmOverview() });
      expect(root.querySelector('#crm-horizons')).not.toBeNull();
      await harness.navigateByUrl(`/groups/${OTHER_GROUP}/crm`);
      await settle();
      expect(root.querySelector('#crm-horizons')).toBeNull();
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      expect(backend().match(crmUrl(OVERVIEW)).length).toBe(0);
      const sent = backend().expectOne(crmUrl(OVERVIEW, OTHER_GROUP));
      sent.flush(`${JSON.stringify({ type: 'result', data: crmOverview() })}\n`);
      backend()
        .match(`${API}/v1/groups/${OTHER_GROUP}/lookup/currencies`)
        .forEach((currencies) => currencies.flush({ data: [{ code: 'EUR' }] }));
      await settle();
      expect(root.querySelector('#crm-horizons')).not.toBeNull();
      expect(request).toBeDefined();
    });

    it('keeps nothing of the answer in the browser storage', async () => {
      await open(BASE, { answer: crmOverview() });
      const stored = JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]);
      expect(stored).not.toContain('5700');
      expect(stored).not.toContain('champions');
    });
  });
});
