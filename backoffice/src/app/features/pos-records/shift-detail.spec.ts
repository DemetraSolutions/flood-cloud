import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ShiftDetail, ShiftMovement } from './pos-records.types';
import { ShiftDetailPage } from './shift-detail';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const USER = '665f1c2e9b1d4a0012ab34e1';
const ID = '665f1c2e9b1d4a0012ab3601';
const BASE = `${API}/v1/groups/${GROUP}`;
const URL = `${BASE}/shifts/${ID}`;
const CURRENCIES = `${BASE}/lookup/currencies`;

const MOVEMENTS: ShiftMovement[] = [
  { date: '2026-11-20T11:00:00.000Z', description: 'Float', type: 'entry', value: 50, printed: true },
  { date: '2026-11-20T12:00:00.000Z', description: '<b>Supplier</b>', type: 'exit', value: 20, printed: false },
  { date: null, description: null, type: 'other', value: 5, printed: false },
  { date: '2026-11-20T13:00:00.000Z', description: 'Mystery', type: null, value: 1, printed: true },
];

function shift(over: Partial<ShiftDetail> = {}): ShiftDetail {
  return {
    id: ID,
    start: '2026-11-20T08:00:00.000Z',
    end: '2026-11-20T18:00:00.000Z',
    closed: true,
    companyId: COMPANY,
    placeId: BAR,
    cashDesk: { id: 'd1', name: 'Cassa 1', serialNumber: 'SN-77', driver: 'epson' },
    operator: { id: USER, name: 'Mario Verdi' },
    startCashFound: 100,
    cashFound: 400,
    endCashFound: 450,
    entries: 50,
    exits: 20,
    others: 5,
    cashCounted: 449,
    movements: MOVEMENTS,
    movementsCount: MOVEMENTS.length,
    cashCounts: [
      { denomination: 50, count: 3, amount: 150 },
      { denomination: 20, count: 5, amount: 100 },
    ],
    ...over,
  };
}

async function render(names: 'ok' | 'none' = 'ok', noApi = false) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(noApi ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(
        [
          { path: 'groups/:groupId/documents/shifts/:recordId', component: ShiftDetailPage },
          { path: 'groups/:groupId/documents/shifts', children: [] },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const reference = TestBed.inject(ReferenceApi);
  vi.spyOn(reference, 'companyNames').mockResolvedValue(names === 'ok' ? { [COMPANY]: 'Azienda Uno' } : {});
  vi.spyOn(reference, 'placeNames').mockResolvedValue(names === 'ok' ? { [BAR]: 'Bar Centrale' } : {});
  signIn({ role: 'SA', groupId: GROUP, permissions: ['shifts:read'] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/documents/shifts/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const read = () => backend().expectOne((r) => r.url === URL);
  const flush = async (body: ShiftDetail) => {
    read().flush({ data: body });
    backend()
      .match((r) => r.url === CURRENCIES)
      .forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
    await view();
  };
  const dd = (label: string) => {
    const term = [...root.querySelectorAll('dt')].find((t) => t.textContent?.trim() === label)!;
    return term.nextElementSibling as HTMLElement;
  };
  const text = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const table = (title: string) => {
    const section = [...root.querySelectorAll('section.block')].find((s) => text(s.querySelector('h2')) === title)!;
    return {
      section,
      rows: [...section.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('th, td')].map((c) => text(c))),
    };
  };
  const button = (label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label);
  return { root, view, read, flush, dd, text, table, button };
}

describe('ShiftDetailPage', () => {
  afterEach(() => {
    for (const request of backend().match(() => true)) {
      if (!request.cancelled) {
        request.flush({ data: [] });
      }
    }
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows a loading message and the generic heading before the shift is read', async () => {
    const { root, text, view } = await render();
    await view();
    expect(text(root.querySelector('[role=status]'))).toBe('COMMON.LOADING');
    expect(text(root.querySelector('h1'))).toBe('POS.SHIFTS.DETAIL_PAGE_TITLE');
    expect(root.querySelector('fc-status-badge')).toBeNull();
  });

  describe('summary', () => {
    it('shows a closed shift with a neutral badge and its amounts', async () => {
      const { flush, root, dd, text } = await render();
      await flush(shift());
      const badge = root.querySelector('.page-header fc-status-badge')!;
      expect(text(badge)).toBe('POS.STATUS.CLOSED');
      expect(badge.getAttribute('data-tone')).toBe('neutral');
      expect(text(root.querySelector('h1'))).toContain('POS.SHIFTS.DETAIL_TITLE');
      expect(text(dd('POS.COLUMN.START'))).toContain('2026');
      expect(text(dd('POS.COLUMN.END'))).toContain('2026');
      expect(text(dd('POS.COLUMN.PLACE'))).toBe('Bar Centrale');
      expect(text(dd('POS.COLUMN.COMPANY'))).toBe('Azienda Uno');
      expect(text(dd('POS.COLUMN.CASH_DESK'))).toBe('Cassa 1');
      expect(text(dd('POS.COLUMN.OPERATOR'))).toBe('Mario Verdi');
      expect(text(dd('POS.COLUMN.START_CASH'))).toMatch(/100,00\s€/);
      expect(text(dd('POS.SHIFTS.CASH_FOUND'))).toMatch(/400,00\s€/);
      expect(text(dd('POS.COLUMN.ENTRIES'))).toMatch(/50,00\s€/);
      expect(text(dd('POS.COLUMN.EXITS'))).toMatch(/20,00\s€/);
      expect(text(dd('POS.SHIFTS.OTHERS'))).toMatch(/5,00\s€/);
      expect(text(dd('POS.COLUMN.END_CASH'))).toMatch(/450,00\s€/);
      expect(text(dd('POS.SHIFTS.COUNTED'))).toMatch(/449,00\s€/);
    });

    it('says an open shift is open, with a warning badge', async () => {
      const { flush, root, dd, text } = await render();
      await flush(shift({ end: null, closed: false }));
      const badge = root.querySelector('.page-header fc-status-badge')!;
      expect(text(badge)).toBe('POS.STATUS.OPEN');
      expect(badge.getAttribute('data-tone')).toBe('warning');
      expect(text(dd('POS.COLUMN.END'))).toBe('POS.STATUS.OPEN');
    });

    it('falls back to the short id and to dashes', async () => {
      const { flush, dd, root, text } = await render('none');
      await flush(shift({ start: null, operator: { id: USER, name: null }, cashDesk: null }));
      expect(dd('POS.COLUMN.START').textContent?.trim()).toBe('—');
      expect(dd('POS.COLUMN.PLACE').textContent?.trim()).toBe('…ab34b3');
      expect(dd('POS.COLUMN.COMPANY').textContent?.trim()).toBe('…ab34c1');
      expect(dd('POS.COLUMN.CASH_DESK').textContent?.trim()).toBe('—');
      expect(dd('POS.COLUMN.OPERATOR').textContent?.trim()).toBe('…ab34e1');
      expect(text(root.querySelector('h1'))).toContain('"date":"—"');
    });

    it('shows dashes when the shift has no store, company or operator', async () => {
      const { flush, dd } = await render();
      await flush(shift({ placeId: null, companyId: null, operator: null }));
      expect(dd('POS.COLUMN.PLACE').textContent?.trim()).toBe('—');
      expect(dd('POS.COLUMN.COMPANY').textContent?.trim()).toBe('—');
      expect(dd('POS.COLUMN.OPERATOR').textContent?.trim()).toBe('—');
    });
  });

  describe('cash counts', () => {
    it('lists denomination, count and amount', async () => {
      const { flush, table } = await render();
      await flush(shift());
      const rows = table('POS.SHIFTS.COUNTS').rows;
      expect(rows).toHaveLength(2);
      expect(rows[0][0]).toMatch(/50,00\s€/);
      expect(rows[0][1]).toBe('3');
      expect(rows[0][2]).toMatch(/150,00\s€/);
      expect(table('POS.SHIFTS.COUNTS').section.querySelector('.totals')?.textContent).toMatch(/449,00\s€/);
    });

    it('shows an empty state without counts', async () => {
      const { flush, table } = await render();
      await flush(shift({ cashCounts: [] }));
      const counts = table('POS.SHIFTS.COUNTS');
      expect(counts.section.textContent).toContain('POS.COUNT.EMPTY');
      expect(counts.section.textContent).toContain('POS.COUNT.EMPTY_MESSAGE');
    });
  });

  describe('movements', () => {
    it('lists each movement with its type, description, value and whether it was printed', async () => {
      const { flush, table, root } = await render();
      await flush(shift());
      const rows = table('POS.SHIFTS.MOVEMENTS').rows;
      expect(rows).toHaveLength(4);
      expect(rows[0][0]).toContain('2026');
      expect(rows[0].slice(1, 3)).toEqual(['POS.MOVEMENT.TYPE_ENTRY', 'Float']);
      expect(rows[0][3]).toMatch(/50,00\s€/);
      expect(rows[0][4]).toBe('COMMON.YES');
      expect(rows[1][1]).toBe('POS.MOVEMENT.TYPE_EXIT');
      expect(rows[1][2]).toBe('<b>Supplier</b>');
      expect(rows[1][4]).toBe('COMMON.NO');
      expect(root.querySelector('tbody b')).toBeNull();
      expect(rows[2][0]).toBe('—');
      expect(rows[2][1]).toBe('POS.MOVEMENT.TYPE_OTHER');
      expect(rows[2][2]).toBe('—');
      expect(rows[3][1]).toBe('—');
    });

    it('shows an empty state without movements', async () => {
      const { flush, table } = await render();
      await flush(shift({ movements: [], movementsCount: 0 }));
      const movements = table('POS.SHIFTS.MOVEMENTS');
      expect(movements.section.textContent).toContain('POS.MOVEMENT.EMPTY');
      expect(movements.section.textContent).toContain('POS.MOVEMENT.EMPTY_MESSAGE');
    });

    it('warns when the shift has more movements than the ones shown', async () => {
      const { flush, root } = await render();
      await flush(shift({ movementsCount: 900 }));
      expect(root.querySelector('.note[role=status]')?.textContent).toContain(
        'POS.SHIFTS.MOVEMENTS_TRUNCATED {"shown":4,"total":900}',
      );
    });

    it('does not warn when all the movements are shown', async () => {
      const { flush, root } = await render();
      await flush(shift());
      expect(root.querySelector('.note[role=status]')).toBeNull();
    });
  });

  describe('navigation and refresh', () => {
    it('leads back to the list', async () => {
      const { flush, root } = await render();
      await flush(shift());
      expect(root.querySelector('a')!.getAttribute('href')).toBe(`/groups/${GROUP}/documents/shifts`);
    });

    it('reads the shift again on request', async () => {
      const { flush, button, view, read, dd } = await render();
      await flush(shift());
      button('DOCUMENTS.REFRESH')!.click();
      await view();
      expect(button('DOCUMENTS.REFRESH')!.getAttribute('aria-busy')).toBe('true');
      read().flush({ data: shift({ endCashFound: 999 }) });
      await view();
      expect(dd('POS.COLUMN.END_CASH').textContent).toMatch(/999,00\s€/);
    });
  });

  describe('errors', () => {
    it('says the shift is not there, with a link back and no refresh button', async () => {
      const { read, view, root, button } = await render();
      read().flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      await view();
      const gone = root.querySelector('.gone')!;
      expect(gone.getAttribute('role')).toBe('alert');
      expect(gone.textContent).toContain('POS.NOT_FOUND');
      expect(gone.querySelector('a')!.getAttribute('href')).toBe(`/groups/${GROUP}/documents/shifts`);
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(button('DOCUMENTS.REFRESH')).toBeUndefined();
    });

    it('explains another error and reads again on retry', async () => {
      const { read, view, root, flush, dd } = await render();
      read().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('POS.DETAIL_LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(root.querySelector('.gone')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      await flush(shift());
      expect(dd('POS.COLUMN.PLACE').textContent?.trim()).toBe('Bar Centrale');
    });

    it('shows the generic message for a failure that is not an API error', async () => {
      const { view, root } = await render('ok', true);
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('POS.DETAIL_LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });
  });
});
