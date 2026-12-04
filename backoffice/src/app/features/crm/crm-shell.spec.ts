import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { backend } from '../../../testing/api';
import { answerGuides } from '../../../testing/stats';
import { crmOverview, CRM_GROUP, CRM_PLACE, openCrm, squash } from '../../../testing/crm';
import { StatsFilters } from '../stats/stats-filters';

const BASE = `/groups/${CRM_GROUP}/crm`;
const OVERVIEW = 'overview/stream';

async function open(url: string, permissions?: string[]) {
  const page = await openCrm(url, { permissions });
  await page.answer(OVERVIEW, crmOverview());
  return page;
}

describe('CrmShell', () => {
  afterEach(() => {
    answerGuides();
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('shows the title and the links between the pages, the current one marked', async () => {
    const { root } = await open(BASE);
    expect(root.querySelector('h1')!.textContent).toBe('CRM.TITLE');
    const nav = root.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('CRM.PAGES');
    const links = [...nav.querySelectorAll('a')];
    expect(links.map((link) => squash(link))).toEqual([
      'CRM.OVERVIEW.TITLE',
      'CRM.CUSTOMERS.TITLE',
      'CRM.TAGS.TITLE',
      'CRM.SEGMENTS.TITLE',
      'CRM.BIRTHDAYS.TITLE',
    ]);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      BASE,
      `${BASE}/customers`,
      `${BASE}/tags`,
      `${BASE}/segments`,
      `${BASE}/birthdays`,
    ]);
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([
      'page',
      null,
      null,
      null,
      null,
    ]);
    expect(TestBed.inject(Title).getTitle()).toBe('CRM.OVERVIEW.TITLE');
  });

  it('shows the birthdays link only to who may read contacts', async () => {
    const { root } = await open(BASE, ['crm:read']);
    expect([...root.querySelectorAll('nav a')].map((link) => squash(link))).toEqual([
      'CRM.OVERVIEW.TITLE',
      'CRM.CUSTOMERS.TITLE',
      'CRM.TAGS.TITLE',
      'CRM.SEGMENTS.TITLE',
    ]);
  });

  it('carries the period and the stores to the links, and keeps the overview current with them', async () => {
    const { root } = await open(`${BASE}?period=today&places=${CRM_PLACE}&tab=x`);
    const hrefs = [...root.querySelectorAll('nav a')].map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual([
      `${BASE}?period=today&places=${CRM_PLACE}`,
      `${BASE}/customers?period=today&places=${CRM_PLACE}`,
      `${BASE}/tags?period=today&places=${CRM_PLACE}`,
      `${BASE}/segments?period=today&places=${CRM_PLACE}`,
      `${BASE}/birthdays?period=today&places=${CRM_PLACE}`,
    ]);
    expect(root.querySelector('nav a')!.getAttribute('aria-current')).toBe('page');
  });

  it('shows the period and the stores of the filters, never the hours', async () => {
    const { root, harness } = await open(`${BASE}?fromTime=08:00`);
    const filters = harness.routeDebugElement!.injector.get(StatsFilters);
    expect(filters.scope()).toBe('period');
    expect(root.querySelector('fc-stats-filter-bar fc-select')).not.toBeNull();
    expect(root.querySelector('fc-stats-filter-bar details.places')).not.toBeNull();
    expect(root.querySelector('input[type="time"]')).toBeNull();
  });
});
