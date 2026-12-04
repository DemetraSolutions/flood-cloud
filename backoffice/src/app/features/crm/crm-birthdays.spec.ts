import { By } from '@angular/platform-browser';
import { EMPTY } from 'rxjs';
import { API, backend, failStream } from '../../../testing/api';
import {
  CRM_CUSTOMER,
  CRM_GROUP,
  CRM_PLACE,
  crmBirthdays,
  crmOverview,
  crmUrl,
  openCrm,
  squash,
  crmGuide,
  guideButton,
} from '../../../testing/crm';
import { findControl } from '../../../testing/forms';
import { answerGuides, statsStreamText } from '../../../testing/stats';
import { StatsExportApi } from '../stats/stats-export-api';
import { Guide } from '../stats/stats-guides';
import { StatsFilters } from '../stats/stats-filters';
import { CrmBirthdays } from './crm-birthdays';
import { CrmShell } from './crm-shell';
import { CrmBirthdaysAnswer } from './crm.types';

const BASE = `/groups/${CRM_GROUP}/crm/birthdays`;
const STREAM = 'birthdays/stream';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';

async function open(
  url = BASE,
  options: { answer?: CrmBirthdaysAnswer | null; permissions?: string[]; guides?: Guide[] } = {},
) {
  const download = vi.fn(() => EMPTY);
  const page = await openCrm(url, {
    permissions: options.permissions ?? ['crm:read', 'contacts:read'],
    guides: options.guides,
    providers: [{ provide: StatsExportApi, useValue: { download } }],
  });
  if (options.answer !== null) {
    await page.answer(STREAM, options.answer ?? crmBirthdays());
  }
  const filters = () =>
    page.harness.fixture.debugElement.query(By.directive(CrmShell)).injector.get(StatsFilters);
  const rows = () =>
    [...page.root.querySelectorAll('tbody tr')].map((row) =>
      [...row.children].map((cell) => squash(cell)),
    );
  return { ...page, download, filters, rows };
}

describe('CrmBirthdays', () => {
  afterEach(() => {
    answerGuides();
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('puts the info button of its guide next to the note of the list, when the server has it', async () => {
    const { root } = await open(BASE, { guides: [crmGuide('crm.birthdays')] });
    expect(guideButton(root.querySelector('.heading')!)).toBe(
      'STATS.GUIDE.READ {"title":"crm.birthdays"}',
    );
  });

  describe('request', () => {
    it('asks for the next seven days, with no period', async () => {
      const { request } = await open(BASE, { answer: null });
      const sent = request(STREAM);
      expect(sent.request.method).toBe('POST');
      expect(sent.request.headers.get('Authorization')).toBeNull();
      expect(sent.request.body).toEqual({ days: 7 });
      sent.flush('');
    });

    it('sends the stores chosen and the days of the URL, never the period nor the hours', async () => {
      const { request } = await open(
        `${BASE}?days=21&places=${CRM_PLACE}&period=today&from=2026-10-01&to=2026-10-02&fromTime=08:00`,
        { answer: null },
      );
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({ days: 21, places: [CRM_PLACE] });
      sent.flush('');
    });

    it.each(['0', '8', '32', 'abc', '', '7.0'])(
      'uses seven days when the URL says "%s"',
      async (days) => {
        const { request } = await open(`${BASE}?days=${days}`, { answer: null });
        const sent = request(STREAM);
        expect(sent.request.body).toEqual({ days: 7 });
        sent.flush('');
      },
    );

    it('sends the request even when the period of the URL is not valid, as the period does not count', async () => {
      const { request } = await open(`${BASE}?from=2026-10-31&to=2026-10-01`, { answer: null });
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({ days: 7 });
      sent.flush('');
    });
  });

  describe('days selector', () => {
    it('offers 7, 14, 21 and 31 days, the one of the URL chosen', async () => {
      const { harness } = await open(`${BASE}?days=14`);
      const select = findControl(harness.fixture, 'CRM.BIRTHDAYS.DAYS') as HTMLSelectElement;
      expect([...select.options].map((option) => [option.value, squash(option)])).toEqual([
        ['7', 'CRM.BIRTHDAYS.NEXT_DAYS {"days":7}'],
        ['14', 'CRM.BIRTHDAYS.NEXT_DAYS {"days":14}'],
        ['21', 'CRM.BIRTHDAYS.NEXT_DAYS {"days":21}'],
        ['31', 'CRM.BIRTHDAYS.NEXT_DAYS {"days":31}'],
      ]);
      expect(select.value).toBe('14');
    });

    it('does not submit the form: Enter in the selector reloads nothing', async () => {
      const { root } = await open();
      const submit = new Event('submit', { cancelable: true });
      root.querySelector('form.filters')!.dispatchEvent(submit);
      expect(submit.defaultPrevented).toBe(true);
    });

    it('shows seven days when the URL has none', async () => {
      const { harness } = await open();
      expect(findControl(harness.fixture, 'CRM.BIRTHDAYS.DAYS').value).toBe('7');
    });

    it('writes the days to the URL and asks again; seven, the default, leaves the URL', async () => {
      const { harness, settle, query, request } = await open();
      const select = findControl(harness.fixture, 'CRM.BIRTHDAYS.DAYS') as HTMLSelectElement;
      select.value = '31';
      select.dispatchEvent(new Event('change'));
      await settle();
      expect(query()).toEqual({ days: '31' });
      const sent = request(STREAM);
      expect(sent.request.body).toEqual({ days: 31 });
      sent.flush(statsStreamText(crmBirthdays({ days: 31 }) as never));
      await settle();
      select.value = '7';
      select.dispatchEvent(new Event('change'));
      await settle();
      expect(query()).toEqual({});
      expect(request(STREAM).request.body).toEqual({ days: 7 });
    });

    it('asks again when the stores change', async () => {
      const { filters, settle, request } = await open();
      filters().setPlaces([CRM_PLACE]);
      await settle();
      expect(request(STREAM).request.body).toEqual({ days: 7, places: [CRM_PLACE] });
    });
  });

  describe('list', () => {
    it('lists the customers with the day and month of the birthday, never the year, and how soon it comes', async () => {
      const { rows, root } = await open();
      expect([...root.querySelectorAll('thead th')].map((th) => squash(th))).toEqual([
        'CRM.BIRTHDAYS.COLUMN.NAME',
        'CRM.BIRTHDAYS.COLUMN.DATE',
        'CRM.BIRTHDAYS.COLUMN.IN',
      ]);
      expect(rows()).toEqual([
        ['Mario Rossi', '30 novembre', 'CRM.BIRTHDAYS.TODAY'],
        ['CRM.CUSTOMERS.UNNAMED', '3 dicembre', 'CRM.BIRTHDAYS.IN_DAYS {"days":3}'],
      ]);
    });

    it('tells the note and the day it counts from', async () => {
      const { root } = await open();
      expect(
        [...root.querySelectorAll('fc-crm-state > .content > p, .content p')].map((p) => squash(p)),
      ).toEqual(['CRM.BIRTHDAYS.NOTE', 'CRM.BIRTHDAYS.TODAY_IS {"day":"30 nov 2026"}']);
    });

    it('links each customer to its card, keeping the stores', async () => {
      const { root } = await open(`${BASE}?places=${CRM_PLACE}&period=today`);
      expect([...root.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'))).toEqual([
        `/groups/${CRM_GROUP}/crm/customers/${CRM_CUSTOMER}?period=today&places=${CRM_PLACE}`,
        `/groups/${CRM_GROUP}/crm/customers/665f1c2e9b1d4a0012ab349a?period=today&places=${CRM_PLACE}`,
      ]);
    });

    it('says so when no customer has a birthday soon', async () => {
      const { rows, root } = await open(BASE, { answer: crmBirthdays({ items: [] }) });
      expect(rows()).toEqual([['CRM.BIRTHDAYS.EMPTY']]);
      expect(root.querySelector('td[colspan="3"]')).not.toBeNull();
    });

    it('has no rows and no day before the answer has arrived', async () => {
      const { harness, request } = await open(BASE, { answer: null });
      const page = harness.fixture.debugElement.query(By.directive(CrmBirthdays))
        .componentInstance as unknown as { rows: () => unknown[]; today: () => string };
      expect(page.rows()).toEqual([]);
      expect(page.today()).toBe('');
      request(STREAM).flush('');
    });

    it('shows nothing of the list while the answer is awaited', async () => {
      const { root, request } = await open(BASE, { answer: null });
      expect(root.querySelector('table')).toBeNull();
      expect(squash(root.querySelector('fc-crm-state'))).toContain('CRM.BIRTHDAYS.NOTE');
      request(STREAM).flush('');
    });
  });

  describe('failures', () => {
    it('says so when the server refuses the list, and reads again on retry', async () => {
      const { root, settle, request } = await open(BASE, { answer: null });
      failStream(backend(), `/v1/groups/${CRM_GROUP}/crm/${STREAM}`, 'FORBIDDEN', {
        headers: { 'X-Request-Id': 'req-403' },
      });
      await settle();
      const error = root.querySelector('fc-error-state')!;
      expect(squash(error)).toContain('ERRORS.API.FORBIDDEN');
      expect(squash(error)).toContain('req-403');
      error.querySelector('button')!.click();
      await settle();
      request(STREAM).flush(statsStreamText(crmBirthdays() as never));
      await settle();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(root.querySelector('tbody a')).not.toBeNull();
    });

    it('explains a list that is too big', async () => {
      const { root, settle } = await open(BASE, { answer: null });
      failStream(backend(), `/v1/groups/${CRM_GROUP}/crm/${STREAM}`, 'STATS_TOO_HEAVY');
      await settle();
      expect(squash(root.querySelector('fc-error-state'))).toContain('STATS.ERROR.TOO_HEAVY');
    });

    it('stops the request on "Annulla"', async () => {
      const { root, settle, request } = await open(BASE, { answer: null });
      const sent = request(STREAM);
      root.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
      await settle();
      expect(sent.cancelled).toBe(true);
      expect(squash(root.querySelector('fc-error-state'))).toContain('STATS.PROGRESS.CANCELLED');
    });
  });

  describe('export', () => {
    it('is offered only to who holds crm:export', async () => {
      const { root } = await open();
      expect(root.querySelector('fc-stats-export')).toBeNull();
    });

    it('sends the days and the stores of the list to the export of the birthdays', async () => {
      const { root, settle, download, request } = await open(
        `${BASE}?days=14&places=${CRM_PLACE}`,
        { permissions: ['crm:read', 'contacts:read', 'crm:export'], answer: null },
      );
      expect(root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(true);
      request(STREAM).flush(statsStreamText(crmBirthdays({ days: 14 }) as never));
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelector<HTMLButtonElement>('fc-stats-export .entries button')!.click();
      await settle();
      expect(download).toHaveBeenCalledWith(
        CRM_GROUP,
        { query: { places: [CRM_PLACE], days: 14 }, format: 'csv' },
        'crm/birthdays/export',
      );
    });
  });

  describe('filters of the section', () => {
    it('shows only the stores in the filter bar while the page is open, and the period again when it is left', async () => {
      const { root, filters, harness, settle, answer } = await open();
      expect(filters().scope()).toBe('places');
      expect(root.querySelector('fc-stats-filter-bar details.places')).not.toBeNull();
      expect(root.querySelector('fc-stats-filter-bar fc-select')).toBeNull();
      await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm`);
      await settle();
      expect(filters().scope()).toBe('period');
      expect(root.querySelector('fc-stats-filter-bar fc-select')).not.toBeNull();
      await answer('overview/stream', crmOverview());
    });
  });

  describe('privacy', () => {
    it('does not show the list of a group once the group in the URL is another', async () => {
      const { root, settle, harness } = await open();
      expect(root.textContent).toContain('Mario Rossi');
      await harness.navigateByUrl(`/groups/${OTHER_GROUP}/crm/birthdays`);
      await settle();
      expect(root.textContent).not.toContain('Mario Rossi');
      expect(root.querySelector('table')).toBeNull();
      backend().expectOne(crmUrl(STREAM, OTHER_GROUP)).flush('');
      backend()
        .match(`${API}/v1/groups/${OTHER_GROUP}/lookup/currencies`)
        .forEach((currencies) => currencies.flush({ data: [{ code: 'EUR' }] }));
    });

    it('keeps nothing of the list in the browser storage', async () => {
      await open();
      const stored = JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]);
      expect(stored).not.toContain('Mario');
      expect(stored).not.toContain(CRM_CUSTOMER);
    });
  });
});
