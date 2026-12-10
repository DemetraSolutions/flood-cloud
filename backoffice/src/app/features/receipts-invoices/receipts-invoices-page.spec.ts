import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { spyOnDownloads } from '../../../testing/documents';
import { block, day, place, report, sampleDay } from '../../../testing/receipts-invoices';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { ReceiptsInvoicesPage } from './receipts-invoices-page';
import { ReceiptsInvoicesReport } from './receipts-invoices.types';
import { mockReferencePages } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const BASE = `${API}/v1/groups/${GROUP}`;
const REPORT = `${BASE}/receipts-invoices`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const NOW = new Date(2026, 11, 4, 12);
const plain = (text: string | null | undefined) => (text ?? '').replace(/[  ]/g, ' ');

const routes: Route[] = [{ path: 'groups/:groupId/documents/receipts-invoices', component: ReceiptsInvoicesPage }];

async function render(query = '', permissions: string[] = ['documents:read'], noApi = false) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), ...(noApi ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []), provideRouter(routes, withComponentInputBinding())] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  mockReferencePages(((_group, kind) =>
    Promise.resolve({
      data:
        kind === 'places'
          ? [
              { id: BAR, name: 'Bar Centro', companyId: COMPANY },
              { id: PUB, name: 'Pub Nord', companyId: COMPANY_2 },
            ]
          : [
              { id: COMPANY, name: 'Azienda Uno' },
              { id: COMPANY_2, name: 'Azienda Due' },
            ],
      page: { limit: 100, next: null },
    })) as ReferenceStore['page']);
  signIn({ role: 'SA', groupId: GROUP, permissions });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/documents/receipts-invoices${query}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const read = () => backend().expectOne((r) => r.url === REPORT);
  const params = (request: ReturnType<typeof read>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const answer = async (data: ReceiptsInvoicesReport | null = report()) => {
    await view();
    backend()
      .match((r) => r.url === CURRENCIES)
      .forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
    if (data !== null) {
      read().flush({ data });
    }
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const instance = () => harness.routeDebugElement!.componentInstance as unknown as { downloadXlsx(): Promise<void> };
  return { harness, root, router, view, answer, read, params, button, control, instance, text: () => plain(root.textContent) };
}

describe('ReceiptsInvoicesPage', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows a skeleton while the report is read', async () => {
      const { view, root, read } = await render();
      await view();
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      expect(root.querySelector('fc-place-report')).toBeNull();
      read().flush({ data: report() });
      await view();
      expect(root.querySelector('fc-skeleton')).toBeNull();
      backend().match((r) => r.url === CURRENCIES);
    });

    it('shows the totals, a table per place and the anomalies', async () => {
      const second = place({ placeId: PUB, name: 'Pub Nord', days: [day('2026-11-02', { rt: { netCents: 500 }, combined: 500 })] });
      const noPlace = place({ placeId: null, name: null, days: [day('2026-11-03')] });
      const data = report({
        places: [place(), second, noPlace],
        totals: sampleDay(),
        anomalyCount: 1,
        anomalies: [{ kind: 'duplicate', closureId: 'c1', placeId: BAR, day: '2026-11-10', date: '2026-11-10T20:03:00.000Z', storedAmountCents: 12200, countedCents: 0, excluded: true, duplicateOf: 'c0' }],
      });
      const { answer, root, text } = await render();
      await answer(data);
      const totals = [...root.querySelectorAll('.totals div')].map((item) => [item.querySelector('dt')?.textContent, plain(item.querySelector('dd')?.textContent)]);
      expect(totals.map(([name]) => name)).toEqual([
        'RECEIPTS_INVOICES.SUMMARY.NET',
        'RECEIPTS_INVOICES.SUMMARY.INVOICES',
        'RECEIPTS_INVOICES.SUMMARY.CREDIT_NOTES',
        'RECEIPTS_INVOICES.SUMMARY.INVOICED_RECEIPTS',
        'RECEIPTS_INVOICES.SUMMARY.COMBINED',
      ]);
      expect(totals[0][1]).toContain('109,80');
      expect(totals[1][1]).toContain('70,00');
      expect(totals[2][1]).toContain('10,00');
      expect(totals[3][1]).toContain('20,00');
      expect(totals[4][1]).toContain('149,80');
      expect(text()).toContain('RECEIPTS_INVOICES.FORMULA');
      expect(text()).toContain('RECEIPTS_INVOICES.ANOMALY_NOTICE {"count":1}');
      const places = [...root.querySelectorAll('fc-place-report h3')].map((h) => h.textContent);
      expect(places).toEqual(['Bar Centro', 'Pub Nord', 'RECEIPTS_INVOICES.NO_PLACE']);
      expect(root.querySelector('fc-anomalies-panel')?.textContent).toContain('Bar Centro');
      expect(root.querySelector('fc-empty-state')).toBeNull();
    });

    it('shows the short id in the anomalies of a place that has no name', async () => {
      const unnamed = place({ placeId: PUB, name: null });
      const data = report({
        places: [unnamed],
        anomalyCount: 1,
        anomalies: [{ kind: 'noReceipts', closureId: 'c1', placeId: PUB, day: '2026-11-10', date: '2026-11-10T20:03:00.000Z', storedAmountCents: 100, countedCents: 100, excluded: false, duplicateOf: null }],
      });
      const { answer, root } = await render();
      await answer(data);
      expect(root.querySelector('fc-place-report h3')?.textContent).toBe('RECEIPTS_INVOICES.UNNAMED_PLACE');
      expect(root.querySelector('fc-anomalies-panel')?.textContent).toContain('…ab34b4');
    });

    it('shows the anomalies panel without a notice when there are none', async () => {
      const { answer, root, text } = await render();
      await answer();
      expect(text()).not.toContain('RECEIPTS_INVOICES.ANOMALY_NOTICE');
      expect(root.querySelector('fc-anomalies-panel')?.textContent).toContain('RECEIPTS_INVOICES.ANOMALIES.NONE');
    });

    it('shows an empty state for a month with nothing', async () => {
      const { answer, root } = await render();
      await answer(report({ places: [], totals: block() }));
      expect(root.querySelector('fc-empty-state')?.textContent).toContain('RECEIPTS_INVOICES.EMPTY');
      expect(root.querySelector('fc-place-report')).toBeNull();
      expect(root.querySelector('.totals')).not.toBeNull();
    });

    it('shows the error with the request id and reads again on retry', async () => {
      const { answer, root, view, read } = await render();
      await answer(null);
      read().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-1' } });
      await view();
      const state = root.querySelector('fc-error-state') as HTMLElement;
      expect(state.textContent).toContain('RECEIPTS_INVOICES.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-1');
      expect(root.querySelector('fc-place-report')).toBeNull();
      [...state.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'COMMON.RETRY')!.click();
      await view();
      read().flush({ data: report() });
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(root.querySelector('fc-place-report')).not.toBeNull();
    });

    it('asks to narrow the filters when the report is too large (413)', async () => {
      const { answer, root, view, read } = await render();
      await answer(null);
      read().flush(errorBody('PAYLOAD_TOO_LARGE'), { status: 413, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('RECEIPTS_INVOICES.TOO_LARGE');
    });

    it('tells that the service is not available (503)', async () => {
      const { answer, root, view, read } = await render();
      await answer(null);
      read().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.API.SERVICE_UNAVAILABLE');
    });

    it('uses the generic message for an error that is not from the backend', async () => {
      const { view, root } = await render('', ['documents:read'], true);
      await view();
      const state = root.querySelector('fc-error-state') as HTMLElement;
      expect(state.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with Refresh', async () => {
      const { answer, button, view, read } = await render();
      await answer();
      button('DOCUMENTS.REFRESH').click();
      await view();
      read().flush({ data: report() });
      await view();
    });
  });

  describe('month and filters', () => {
    it('asks for the current month by default and shows it', async () => {
      const { answer, params, read, control } = await render();
      await answer(null);
      const request = read();
      expect(params(request)).toEqual({ month: '2026-12' });
      expect(control('RECEIPTS_INVOICES.FILTER.MONTH').value).toBe('2026-12');
      expect(control('RECEIPTS_INVOICES.FILTER.MONTH').type).toBe('month');
      request.flush({ data: report() });
    });

    it('sends the valid filters of the URL and drops the others', async () => {
      const { answer, params, read, control } = await render(`?month=2026-10&companyId=${COMPANY}&placeId=${BAR}&stray=1`, ['documents:read', 'companies:read']);
      await answer(null);
      const request = read();
      expect(params(request)).toEqual({ month: '2026-10', companyId: COMPANY, placeId: BAR });
      expect(control('RECEIPTS_INVOICES.FILTER.MONTH').value).toBe('2026-10');
      request.flush({ data: report() });
      await settle();
      expect((control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).value).toBe(COMPANY);
      expect((control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).value).toBe(BAR);
    });

    it('falls back to the current month for an invalid month and an invalid id', async () => {
      const { answer, params, read } = await render('?month=2026-13&placeId=zzz');
      await answer(null);
      const request = read();
      expect(params(request)).toEqual({ month: '2026-12' });
      request.flush({ data: report() });
    });

    it('puts the month the user chooses in the address and reads it', async () => {
      const { answer, router, view, read, params, control } = await render();
      await answer();
      const month = control('RECEIPTS_INVOICES.FILTER.MONTH');
      month.value = '2026-09';
      month.dispatchEvent(new Event('input'));
      await view();
      expect(router.url).toContain('month=2026-09');
      const request = read();
      expect(params(request)['month']).toBe('2026-09');
      request.flush({ data: report() });
      await view();
    });

    it('removes the month when the user clears it, and asks for the current one', async () => {
      const { answer, router, view, read, params, control } = await render('?month=2026-09');
      await answer();
      const month = control('RECEIPTS_INVOICES.FILTER.MONTH');
      month.value = '';
      month.dispatchEvent(new Event('input'));
      await view();
      expect(router.url).not.toContain('month');
      const request = read();
      expect(params(request)['month']).toBe('2026-12');
      request.flush({ data: report() });
      await view();
    });

    it('offers the stores of the company chosen, the companies only to who may read them, and applies a store', async () => {
      const { answer, router, view, read, params, control, text } = await render(`?companyId=${COMPANY_2}`, ['documents:read', 'companies:read']);
      await answer();
      const stores = [...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(stores).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Pub Nord']);
      const companies = [...(control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(companies).toContain('Azienda Uno');
      const place = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      place.value = PUB;
      place.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain(`placeId=${PUB}`);
      const request = read();
      expect(params(request)['placeId']).toBe(PUB);
      request.flush({ data: report() });
      await view();
      expect(text()).toContain('RECEIPTS_INVOICES.FILTER.MONTH');
    });

    it('applies a company the user chooses and removes it when cleared', async () => {
      const { answer, router, view, read, params, control } = await render(`?month=2026-11&placeId=${BAR}`, ['documents:read', 'companies:read']);
      await answer();
      const company = control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement;
      company.value = COMPANY;
      company.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain(`companyId=${COMPANY}`);
      let request = read();
      expect(params(request)).toEqual({ month: '2026-11', companyId: COMPANY, placeId: BAR });
      request.flush({ data: report() });
      await view();
      company.value = '';
      company.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).not.toContain('companyId');
      request = read();
      request.flush({ data: report() });
      await view();
    });

    it('does not submit the search form', async () => {
      const { answer, root } = await render();
      await answer();
      const event = new Event('submit', { cancelable: true });
      root.querySelector('form')!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('does not offer the companies to who cannot read them', async () => {
      const { answer, text } = await render();
      await answer();
      expect(text()).not.toContain('DOCUMENTS.FILTER.COMPANY');
      expect(text()).toContain('DOCUMENTS.FILTER.PLACE');
    });
  });

  describe('XLSX', () => {
    it('downloads the workbook of the month with the filters', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(`?month=2026-10&placeId=${BAR}`);
      await answer();
      button('RECEIPTS_INVOICES.DOWNLOAD_XLSX').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${REPORT}.xlsx`);
      expect(request.request.method).toBe('GET');
      expect(request.request.params.keys().sort()).toEqual(['month', 'placeId']);
      expect(request.request.params.get('month')).toBe('2026-10');
      expect(button('RECEIPTS_INVOICES.DOWNLOAD_XLSX').disabled).toBe(true);
      expect(plain(document.body.textContent)).toContain('DOCUMENTS.DOWNLOADING');
      request.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="receipts-invoices_2026-10.xlsx"' } });
      await view();
      expect(saved.names).toEqual(['receipts-invoices_2026-10.xlsx']);
      expect(button('RECEIPTS_INVOICES.DOWNLOAD_XLSX').disabled).toBe(false);
    });

    it('asks for the current month when the URL has none, and falls back to the default file name', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render();
      await answer();
      button('RECEIPTS_INVOICES.DOWNLOAD_XLSX').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${REPORT}.xlsx`);
      expect(request.request.params.get('month')).toBe('2026-12');
      request.flush(new Blob(['x']));
      await view();
      expect(saved.names).toEqual(['receipts-invoices.xlsx']);
    });

    it.each([
      [413, 'PAYLOAD_TOO_LARGE', 'DOCUMENTS.DOWNLOAD.TOO_LARGE'],
      [429, 'RATE_LIMITED', 'DOCUMENTS.DOWNLOAD.TOO_MANY'],
      [503, 'SERVICE_UNAVAILABLE', 'ERRORS.API.SERVICE_UNAVAILABLE'],
    ])('tells why the workbook failed (%i)', async (status, code, message) => {
      const { answer, button, view, root } = await render();
      await answer();
      button('RECEIPTS_INVOICES.DOWNLOAD_XLSX').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${REPORT}.xlsx`)
        .flush(new Blob([JSON.stringify(errorBody(code))], { type: 'application/json' }), { status, statusText: 'x' });
      await view();
      expect(root.querySelector('p.failure[role="alert"]')?.textContent).toBe(message);
      expect(button('RECEIPTS_INVOICES.DOWNLOAD_XLSX').disabled).toBe(false);
    });
  });
});
