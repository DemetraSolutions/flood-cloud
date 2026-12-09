import { backend, errorBody } from '../../../../testing/api';
import { crmOverview, crmUrl, crmGuide, guideButton, squash } from '../../../../testing/crm';
import {
  openStats,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsStreamText,
} from '../../../../testing/stats';

const BASE = `/groups/${STATS_GROUP}/stats/customers`;
const PLACE = '665f1c2e9b1d4a0012ab3421';
const OVERVIEW = crmUrl('overview/stream', STATS_GROUP);

async function open(url = BASE, permissions = ['stats:read', 'crm:read']) {
  const page = await openStats(url, { permissions, guides: [crmGuide('crm.identification')] });
  backend()
    .match(STATS_QUERY_URL)
    .forEach((request) => request.flush(statsStreamText(statsAnswer({}))));
  await page.settle();
  const card = () => page.root.querySelector('fc-customers-crm-summary');
  const figures = () =>
    [...page.root.querySelectorAll('fc-customers-crm-summary .figure')].map((figure) =>
      [...figure.children].map((part) => squash(part)),
    );
  const answer = async (data: object) => {
    backend()
      .expectOne(OVERVIEW)
      .flush(statsStreamText(data as never));
    await page.settle();
  };
  return { ...page, card, figures, answer };
}

describe('CustomersCrmSummary', () => {
  afterEach(() => backend().verify());

  it('is not drawn, and asks nothing of the CRM, without crm:read', async () => {
    const { card, root } = await open(BASE, ['stats:read']);
    expect(card()).toBeNull();
    expect(root.querySelector('[role=tabpanel]')).not.toBeNull();
  });

  it('asks the overview with the period and the stores of the filters', async () => {
    const { settle } = await open(
      `${BASE}?period=custom&from=2026-11-01&to=2026-11-30&places=${PLACE}`,
    );
    const request = backend().expectOne(OVERVIEW);
    expect(request.request.body).toEqual({ from: '2026-11-01', to: '2026-11-30', places: [PLACE] });
    request.flush(statsStreamText(crmOverview() as never));
    await settle();
  });

  it('asks a relative period as it is, with no stores for the whole perimeter', async () => {
    const { settle } = await open(`${BASE}?period=thisMonth`);
    const request = backend().expectOne(OVERVIEW);
    expect(request.request.body).toEqual({ period: 'thisMonth' });
    request.flush(statsStreamText(crmOverview() as never));
    await settle();
  });

  it('shows the customers, the shares of the identification, the trend and the link to the CRM', async () => {
    const { answer, figures, card, root } = await open(`${BASE}?period=thisMonth`);
    expect(root.querySelector('fc-customers-crm-summary fc-crm-state .figure')).toBeNull();
    await answer(crmOverview());
    expect(figures()).toEqual([
      ['CRM.OVERVIEW.FIGURE.active', '120'],
      ['CRM.OVERVIEW.FIGURE.new', '30'],
      ['CRM.OVERVIEW.FIGURE.returning', '60'],
      ['CRM.OVERVIEW.COLUMN.REVENUE_SHARE', '50%', 'STATS.CUSTOMERS.CRM_SUMMARY.REVENUE_NOTE'],
      [
        'CRM.OVERVIEW.COLUMN.SALES_SHARE',
        '40%',
        'STATS.CUSTOMERS.CRM_SUMMARY.OF_SALES {"identified":"80","total":"200"}',
      ],
      ['CRM.OVERVIEW.COLUMN.COPIES', '3'],
    ]);
    expect(card()!.querySelector('fc-sparkline svg')!.getAttribute('aria-label')).toBe(
      'STATS.CUSTOMERS.CRM_SUMMARY.TREND {"months":2}',
    );
    const link = card()!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(`/groups/${STATS_GROUP}/crm?period=thisMonth&vs=off`);
    expect(link.textContent).toContain('STATS.CUSTOMERS.CRM_SUMMARY.OPEN');
    expect(guideButton(card()!)).toBeDefined();
    expect(card()!.textContent).not.toContain('Rossi');
  });

  it('shows an unknown share as a dash and draws no trend for a single month', async () => {
    const base = crmOverview();
    const { answer, figures, card } = await open(`${BASE}?period=thisMonth`);
    await answer({
      ...base,
      identification: {
        months: [base.identification.months[0]],
        totals: { ...base.identification.totals, salesShare: null, revenueShare: null },
      },
    });
    expect(figures()[3][1]).toBe('–');
    expect(figures()[4][1]).toBe('–');
    expect(card()!.querySelector('fc-sparkline')).toBeNull();
  });

  it('says there is nothing to share out when the period has no sale', async () => {
    const base = crmOverview();
    const { answer, card } = await open(`${BASE}?period=thisMonth`);
    await answer({
      ...base,
      identification: {
        months: [],
        totals: { ...base.identification.totals, sales: 0, identifiedSales: 0 },
      },
    });
    expect(card()!.querySelector('.figure')).toBeNull();
    expect(squash(card()!.querySelector('.note'))).toBe('STATS.CUSTOMERS.CRM_SUMMARY.EMPTY');
  });

  it('shows the progress while the overview is read', async () => {
    const { card, answer } = await open(`${BASE}?period=thisMonth`);
    expect(card()!.querySelector('fc-stats-progress-bar')).not.toBeNull();
    await answer(crmOverview());
    expect(card()!.querySelector('fc-stats-progress-bar')).toBeNull();
  });

  it('explains a failure with its request id and reads again on retry', async () => {
    const { card, settle, answer } = await open(`${BASE}?period=thisMonth`);
    backend()
      .expectOne(OVERVIEW)
      .flush(JSON.stringify(errorBody('STATS_TOO_HEAVY')), {
        status: 422,
        statusText: 'STATS_TOO_HEAVY',
        headers: { 'X-Request-Id': 'req-5' },
      });
    await settle();
    const error = card()!.querySelector('fc-error-state')!;
    expect(squash(error)).toContain('req-5');
    expect(card()!.querySelector('.figure')).toBeNull();
    error.querySelector('button')!.click();
    await settle();
    await answer(crmOverview());
    expect(card()!.querySelector('fc-error-state')).toBeNull();
    expect(card()!.querySelectorAll('.figure')).toHaveLength(6);
  });

  it('stops the request on "Annulla", says so and asks again on retry', async () => {
    const { card, settle, answer } = await open(`${BASE}?period=thisMonth`);
    const sent = backend().expectOne(OVERVIEW);
    card()!.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
    await settle();
    expect(sent.cancelled).toBe(true);
    expect(squash(card()!.querySelector('fc-error-state'))).toContain('STATS.PROGRESS.CANCELLED');
    card()!.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await settle();
    await answer(crmOverview());
    expect(card()!.querySelectorAll('.figure')).toHaveLength(6);
  });

  it('reads nothing and says why when the filters have an hour of the day', async () => {
    const { card } = await open(`${BASE}?period=thisMonth&fromTime=08:00`);
    expect(squash(card()!.querySelector('.note'))).toBe('STATS.CUSTOMERS.CRM_SUMMARY.HOURS');
    expect(card()!.querySelector('fc-crm-state')).toBeNull();
    expect(card()!.querySelector('a')).not.toBeNull();
  });

  it('also reads nothing for an hour at the end only', async () => {
    const { card } = await open(`${BASE}?period=thisMonth&toTime=18:00`);
    expect(card()!.querySelector('fc-crm-state')).toBeNull();
  });
});
