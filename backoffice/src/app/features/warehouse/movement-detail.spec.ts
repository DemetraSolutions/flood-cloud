import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { fakeMovementDetail, fakeMovementLine, fakeMovementRow, fakeSetup } from '../../../testing/warehouse';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { MovementDetailPage } from './movement-detail';
import { WarehouseApi } from './warehouse-api';
import { MovementDetail, WarehouseSetup } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const ID = '665f1c2e9b1d4a0012ab3501';
const USER = '665f1c2e9b1d4a0012ab34e1';
const BASE = `${API}/v1/groups/${GROUP}`;
const DETAIL = `${BASE}/warehouse/movements/${ID}`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const READ = ['warehouse:read'];

const routes: Route[] = [
  { path: 'groups/:groupId/warehouse/movements/:movementId', component: MovementDetailPage },
  { path: 'groups/:groupId/warehouse/movements', children: [] },
];

interface Options {
  permissions?: string[];
  noApi?: boolean;
  /** What the read of the setup does (the fake setup by default). */
  setup?: WarehouseSetup | Error;
}

async function render(options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const reference = TestBed.inject(ReferenceApi);
  vi.spyOn(reference, 'lookupNames').mockImplementation((_group, kind) =>
    Promise.resolve<Record<string, string>>(kind === 'suppliers' ? { '665f1c2e9b1d4a0012ab34f1': 'Fornitore Uno' } : { '665f1c2e9b1d4a0012ab34f2': 'Cliente Due' }),
  );
  const setup = options.setup ?? fakeSetup();
  const setupRead = vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (setup instanceof Error ? Promise.reject(setup) : Promise.resolve(setup)));
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/movements/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  /** Answers the detail (and the currency), and the user when asked. */
  const answer = async (detail: MovementDetail, currency: { code: string }[] = [], etag = '"v1"') => {
    await view();
    backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: currency }));
    backend().expectOne(DETAIL).flush({ data: detail }, { headers: { ETag: etag } });
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
  const text = () => (root.textContent ?? '').replace(/\u00a0/g, ' ');
  const hrefs = () => [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  return { harness, root, view, answer, button, text, hrefs, setupRead };
}

describe('MovementDetailPage', () => {
  afterEach(() => {
    backend().match(() => true);
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows the loading state', async () => {
      const { view, root } = await render();
      await view();
      expect(root.querySelector('[role="status"]')?.textContent).toContain('WAREHOUSE.DETAIL.LOADING');
      expect(root.querySelector('h1')?.textContent).toContain('WAREHOUSE.DETAIL.TITLE');
    });

    it('has nothing to show for the computed values while the movement is not read', async () => {
      const { harness, view } = await render();
      await view();
      const page = harness.routeDebugElement!.componentInstance as unknown as Record<string, () => unknown>;
      expect(page['etag']()).toBeNull();
      expect(page['typeText']()).toBe('WAREHOUSE.TYPE.OTHER');
      expect(page['typeTone']()).toBe('neutral');
      expect(page['originText']()).toBe('');
      expect(page['hasTracking']()).toBe(false);
      expect(page['documentText']()).toBe('—');
      expect(page['totals']()).toEqual({ quantity: 0, amount: 0, withTax: null });
    });

    it('says a movement that is not there is not found, without a retry', async () => {
      const { view, root } = await render();
      await view();
      backend().expectOne(DETAIL).flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('WAREHOUSE.DETAIL.NOT_FOUND');
      expect(root.querySelector('fc-error-state button')).toBeNull();
    });

    it('shows the error with the request identifier, and reads again on retry', async () => {
      const { view, root, button } = await render();
      await view();
      backend().expectOne(DETAIL).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-3' } });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('WAREHOUSE.DETAIL.LOAD_ERROR');
      expect(state.textContent).toContain('req-3');
      button('COMMON.RETRY')!.click();
      await view();
      backend().expectOne(DETAIL).flush({ data: fakeMovementDetail() });
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render({ noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });
  });

  describe('the movement', () => {
    it('shows the header, the names, the document, the lines and the totals', async () => {
      const { answer, text, root } = await render({ permissions: [...READ, 'products:read'] });
      await answer(
        fakeMovementDetail({
          customerId: '665f1c2e9b1d4a0012ab34f2',
          note: 'Consegna del mattino',
          totalAmount: 20.25,
          lines: [fakeMovementLine(), fakeMovementLine({ product: { id: 'p2', code: null, name: { it: 'Vino' }, type: 'product', measureLoad: null }, code: 'SC1', quantity: 2.5, price: null, discount1: 0, discount2: null, discount3: null, discountedPrice: null, value: null, amount: null })],
        }),
        [{ code: 'USD' }],
      );
      expect(root.querySelector('h1')?.textContent).toContain('WAREHOUSE.DETAIL.HEADING');
      expect(root.querySelector('h1')?.textContent).toContain('WAREHOUSE.TYPE.L');
      for (const expected of ['Carico da fornitore', 'Azienda Uno', 'Bar Centrale', 'Cucina', 'Fornitore Uno', 'Cliente Due', 'DDT 123', 'Consegna del mattino', 'WAREHOUSE.ORIGIN.MANUAL']) {
        expect(text()).toContain(expected);
      }
      const rows = [...root.querySelectorAll('section[aria-label="WAREHOUSE.DETAIL.SECTION_LINES"] tbody tr')].map((row) => (row.textContent ?? '').replace(/\u00a0/g, ' '));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain('Birra chiara');
      expect(rows[0]).toContain('10%');
      expect(rows[0]).toContain('18,00 USD');
      expect(rows[0]).not.toContain('10,00');
      expect(rows[1]).toContain('Vino');
      expect(rows[1]).toContain('SC1');
      expect(rows[1]).toContain('—');
      expect(text()).toContain('12,5');
      expect(text().replace(/\u00a0/g, ' ')).toContain('20,25 USD');
      expect(text()).toContain('WAREHOUSE.DETAIL.TOTAL_VALUE_WITH_TAX');
      expect(text().replace(/\u00a0/g, ' ')).toContain('21,96 USD');
    });

    it('does not show the total with the tax when no line has a tax rate', async () => {
      const { answer, text } = await render();
      await answer(fakeMovementDetail({ lines: [fakeMovementLine({ tax: null })] }));
      expect(text()).not.toContain('WAREHOUSE.DETAIL.TOTAL_VALUE_WITH_TAX');
    });

    it('counts a line without an amount as nothing and one without a rate as untaxed in the total with the tax', async () => {
      const { answer, text } = await render();
      await answer(fakeMovementDetail({ lines: [fakeMovementLine({ tax: 10, amount: null }), fakeMovementLine({ tax: null, amount: 100 })] }));
      expect(text().replace(/\u00a0/g, ' ')).toContain('100,00');
    });

    it('shows dashes for what is not known and uses euros without a currency', async () => {
      const { answer, text } = await render();
      await answer(fakeMovementDetail({ totalAmount: 0, rule: null, supplierId: null, placeId: null, storageId: null, companyId: null, documentType: null, documentNumber: null, documentDate: null, date: null, insertDate: null, author: { userId: null, storeKeyId: null, name: null }, lines: [] }));
      expect(text()).toContain('WAREHOUSE.DETAIL.NO_LINES');
      expect(text()).toContain('0,00 €');
      expect(text()).not.toContain('WAREHOUSE.COLUMN.SUPPLIER');
      expect(text()).not.toContain('WAREHOUSE.COLUMN.CUSTOMER');
    });

    it('shows a movement without a type, and lines without quantity, product or value', async () => {
      const { answer, text, root } = await render();
      await answer(fakeMovementDetail({ type: null, lines: [fakeMovementLine({ product: { id: null, code: null, name: null, type: null, measureLoad: null }, barcode: '800', name: 'Libera', quantity: null, value: null, amount: null })] }));
      expect(text()).toContain('WAREHOUSE.TYPE.OTHER');
      expect(root.querySelector('section[aria-label="WAREHOUSE.DETAIL.SECTION_LINES"] tbody tr')?.textContent).toContain('Libera');
    });

    it('shows the lot and the serial numbers of the lines, in a column only when a line has them', async () => {
      const { answer, text } = await render();
      await answer(
        fakeMovementDetail({
          lines: [
            fakeMovementLine({ lot: { id: 'l1', code: 'L1', expiry: '2027-03-01' } }),
            fakeMovementLine({ lot: { id: 'l2', code: 'L2', expiry: null }, serials: ['S1', 'S2'] }),
            fakeMovementLine({ lot: { id: 'l3', code: null as unknown as string, expiry: null } }),
            fakeMovementLine({}),
          ],
        }),
      );
      expect(text()).toContain('WAREHOUSE.LOTS.DETAIL.COLUMN');
      expect(text()).toContain('WAREHOUSE.LOTS.DETAIL.LOT');
      expect(text()).toContain('WAREHOUSE.LOTS.DETAIL.SERIALS {"serials":"S1, S2"}');
    });

    it('shows a dash for a movement without a supplier', async () => {
      const { answer, text, harness } = await render({ permissions: [...READ, 'products:read'] });
      await answer(fakeMovementDetail({ supplierId: null }));
      expect(text()).not.toContain('Fornitore Uno');
      expect((harness.routeDebugElement!.componentInstance as unknown as { supplierName(): string | null }).supplierName()).toBeNull();
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const unknown = await render({ permissions: [...READ, 'products:read'] });
      await unknown.answer(fakeMovementDetail({ supplierId: '665f1c2e9b1d4a0012ab34ff' }));
      expect(unknown.text()).not.toContain('Fornitore Uno');
    });

    it('shows a dash for names it cannot read', async () => {
      const { answer, root } = await render({ setup: new Error('boom') });
      await answer(fakeMovementDetail({ customerId: '665f1c2e9b1d4a0012ab34f2' }));
      const facts = [...root.querySelectorAll('dl.facts div')].map((div) => (div.textContent ?? '').replace(/\s+/g, '').trim());
      expect(facts).toContain('WAREHOUSE.COLUMN.SUPPLIER—');
      expect(facts).toContain('WAREHOUSE.COLUMN.CUSTOMER—');
      expect(facts).toContain('WAREHOUSE.COLUMN.COMPANY—');
    });

    it('reads the names of the place, the company and the storage from the setup, with warehouse:read only', async () => {
      const { answer, setupRead, text } = await render();
      await answer(fakeMovementDetail());
      expect(setupRead).toHaveBeenCalledWith(GROUP);
      expect(text()).toContain('Bar Centrale');
      expect(text()).toContain('Azienda Uno');
      expect(text()).toContain('Cucina');
    });

    it('shows no name of the place, the company or the storage when the setup cannot be read', async () => {
      const { answer, text } = await render({ setup: new Error('boom') });
      await answer(fakeMovementDetail());
      for (const name of ['Bar Centrale', 'Azienda Uno', 'Cucina']) {
        expect(text()).not.toContain(name);
      }
    });

    it('shows a dash for the company when the setup gives it empty (a point of sale user does not reach it)', async () => {
      const base = fakeSetup();
      const { answer, root } = await render({ setup: { ...base, places: base.places.map((place) => ({ ...place, companyName: '' })) } });
      await answer(fakeMovementDetail());
      const facts = [...root.querySelectorAll('dl.facts div')].map((div) => (div.textContent ?? '').replace(/\s+/g, '').trim());
      expect(facts).toContain('WAREHOUSE.COLUMN.COMPANY—');
    });

    it('shows no storage name when it is not one of the place', async () => {
      const { answer, text } = await render();
      await answer(fakeMovementDetail({ storageId: 'other' }));
      expect(text()).not.toContain('Cucina');
    });

    it('shows a reversal and a canceled movement with their badges and links', async () => {
      const { answer, root, hrefs, text } = await render();
      await answer(
        fakeMovementDetail({
          canceled: true,
          reversalOf: 'rev0',
          cancellation: { at: '2026-12-05T08:00:00.000Z', userId: USER, reversalId: 'rev1' },
        }),
      );
      expect([...root.querySelectorAll('fc-page-header fc-status-badge')].map((b) => b.textContent?.trim())).toEqual(['WAREHOUSE.TYPE.L', 'WAREHOUSE.STATUS.CANCELED', 'WAREHOUSE.STATUS.REVERSAL']);
      expect(hrefs()).toContain(`/groups/${GROUP}/warehouse/movements/rev0`);
      expect(hrefs()).toContain(`/groups/${GROUP}/warehouse/movements/rev1`);
      expect(text()).toContain('WAREHOUSE.DETAIL.CANCELED_AT');
    });

    it('shows a cancellation without a reversal link', async () => {
      const { answer, text, hrefs } = await render();
      await answer(fakeMovementDetail({ canceled: true, cancellation: { at: null, userId: null, reversalId: null } }));
      expect(text()).toContain('WAREHOUSE.DETAIL.CANCELED_AT');
      expect(hrefs().filter((href) => href?.includes('/movements/'))).toEqual([]);
    });

    it('shows the other movements of an operation, linked, with their state', async () => {
      const { answer, root, text } = await render();
      await answer(
        fakeMovementDetail({
          type: 'LT',
          operation: { id: 'o1', kind: 'transfer' },
          siblings: [fakeMovementRow({ id: 's1', type: 'DT', canceled: true, lineCount: 3 }), fakeMovementRow({ id: 's2', type: 'XX', reversalOf: 'm9', date: null })],
        }),
      );
      expect(text()).toContain('WAREHOUSE.DETAIL.OPERATION_TEXT.TRANSFER');
      expect(text()).not.toContain('Carico da fornitore');
      expect(text()).toContain('WAREHOUSE.OPERATION_RULE.TRANSFER');
      const rows = [...root.querySelectorAll('section[aria-label="WAREHOUSE.DETAIL.SECTION_OPERATION"] tbody tr')];
      expect(rows).toHaveLength(2);
      expect(rows[0].querySelector('a')?.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/movements/s1`);
      expect(rows[0].textContent).toContain('WAREHOUSE.TYPE.DT');
      expect(rows[0].textContent).toContain('WAREHOUSE.STATUS.CANCELED');
      expect(rows[1].textContent).toContain('WAREHOUSE.TYPE.OTHER');
      expect(rows[1].textContent).toContain('WAREHOUSE.STATUS.REVERSAL');
    });

    it('shows an operation without siblings listed, and a movement without an operation', async () => {
      const { answer, root, text } = await render();
      await answer(fakeMovementDetail({ operation: { id: 'o1', kind: null } }));
      expect(root.querySelector('section[aria-label="WAREHOUSE.DETAIL.SECTION_OPERATION"] table')).toBeNull();
      expect(root.querySelector('section[aria-label="WAREHOUSE.DETAIL.SECTION_OPERATION"]')?.textContent).toContain('WAREHOUSE.DETAIL.OPERATION_TEXT.OTHER');
      expect(text()).toContain('Carico da fornitore');
    });

    it.each(['adjustment', 'transfer', 'production'])('has its own sentence and rule name for a %s', async (kind) => {
      const { answer, text } = await render();
      await answer(fakeMovementDetail({ operation: { id: 'o1', kind } }));
      expect(text()).toContain(`WAREHOUSE.DETAIL.OPERATION_TEXT.${kind.toUpperCase()}`);
      expect(text()).toContain(`WAREHOUSE.OPERATION_RULE.${kind.toUpperCase()}`);
    });

    it('has no operation section for a movement that is not part of one', async () => {
      const { answer, root } = await render();
      await answer(fakeMovementDetail());
      expect(root.querySelector('section[aria-label="WAREHOUSE.DETAIL.SECTION_OPERATION"]')).toBeNull();
    });
  });

  describe('the origin', () => {
    it('links the sale to who may read the sales', async () => {
      const { answer, hrefs } = await render({ permissions: [...READ, 'sales:read'] });
      await answer(fakeMovementDetail({ origin: { kind: 'sale', saleId: 'sale1', documentId: null } }));
      expect(hrefs()).toContain(`/groups/${GROUP}/sales/sale1`);
    });

    it('links the document to who may read the documents', async () => {
      const { answer, hrefs, text } = await render({ permissions: [...READ, 'documents:read'] });
      await answer(fakeMovementDetail({ origin: { kind: 'document', saleId: null, documentId: 'doc1' } }));
      expect(text()).toContain('WAREHOUSE.DETAIL.OPEN_DOCUMENT');
      expect(hrefs().some((href) => href?.endsWith('/doc1'))).toBe(true);
    });

    it('opens the document under its own type, and under the first one when the type is not known', async () => {
      const { answer, hrefs } = await render({ permissions: [...READ, 'documents:read'] });
      await answer(fakeMovementDetail({ documentType: 'credit-note', origin: { kind: 'document', saleId: null, documentId: 'doc1' } }));
      expect(hrefs()).toContain(`/groups/${GROUP}/documents/credit-notes/doc1`);
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const other = await render({ permissions: [...READ, 'documents:read'] });
      await other.answer(fakeMovementDetail({ documentType: 'DDT', origin: { kind: 'document', saleId: null, documentId: 'doc1' } }));
      expect(other.hrefs()).toContain(`/groups/${GROUP}/documents/invoices/doc1`);
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const none = await render({ permissions: [...READ, 'documents:read'] });
      await none.answer(fakeMovementDetail({ documentType: null, origin: { kind: 'document', saleId: null, documentId: 'doc1' } }));
      expect(none.hrefs()).toContain(`/groups/${GROUP}/documents/invoices/doc1`);
    });

    it('does not link an origin the user cannot open, or that has no id', async () => {
      const { answer, text } = await render();
      await answer(fakeMovementDetail({ origin: { kind: 'sale', saleId: 'sale1', documentId: null } }));
      expect(text()).not.toContain('WAREHOUSE.DETAIL.OPEN_SALE');
      expect(text()).toContain('WAREHOUSE.ORIGIN.SALE');
    });

    it('does not link a sale or a document without an id', async () => {
      const { answer, text } = await render({ permissions: [...READ, 'sales:read', 'documents:read'] });
      await answer(fakeMovementDetail({ origin: { kind: 'sale', saleId: null, documentId: null } }));
      expect(text()).not.toContain('WAREHOUSE.DETAIL.OPEN_SALE');
    });

    it('does not link a document without an id', async () => {
      const { answer, text } = await render({ permissions: [...READ, 'sales:read', 'documents:read'] });
      await answer(fakeMovementDetail({ origin: { kind: 'document', saleId: null, documentId: null } }));
      expect(text()).not.toContain('WAREHOUSE.DETAIL.OPEN_DOCUMENT');
    });

    it('does not link a legacy movement', async () => {
      const { answer, text } = await render({ permissions: [...READ, 'sales:read', 'documents:read'] });
      await answer(fakeMovementDetail({ origin: { kind: 'legacy', saleId: null, documentId: null } }));
      expect(text()).toContain('WAREHOUSE.ORIGIN.LEGACY');
      expect(text()).not.toContain('WAREHOUSE.DETAIL.OPEN_');
    });
  });

  describe('the author', () => {
    const author = async (detail: MovementDetail) => {
      const ui = await render();
      await ui.answer(detail);
      return ui;
    };

    it('shows the name the server gives, without reading the users', async () => {
      const { text } = await author(fakeMovementDetail());
      expect(text()).toContain('Mario Rossi');
      backend().expectNone(`${BASE}/users/${USER}`);
    });

    it('says a generic user when the user has no name any more', async () => {
      expect((await author(fakeMovementDetail({ author: { userId: USER, storeKeyId: null, name: null } }))).text()).toContain('WAREHOUSE.DETAIL.AUTHOR_USER');
    });

    it('says the point of sale server wrote a movement of a store key', async () => {
      const { text } = await author(fakeMovementDetail({ author: { userId: null, storeKeyId: 'k1', name: null } }));
      expect(text()).toContain('WAREHOUSE.DETAIL.AUTHOR_STORE');
    });

    it('shows a dash when nobody wrote it', async () => {
      const { text } = await author(fakeMovementDetail({ author: { userId: null, storeKeyId: null, name: null } }));
      expect(text()).toContain('WAREHOUSE.DETAIL.AUTHOR—');
    });
  });

  describe('the cancellation', () => {
    const cancelling = async (detail: MovementDetail = fakeMovementDetail(), permissions = [...READ, 'warehouse:write']) => {
      const ui = await render({ permissions });
      await ui.answer(detail);
      return ui;
    };

    it('is offered to who may write, for a manual movement not canceled', async () => {
      const { button } = await cancelling();
      expect(button('WAREHOUSE.CANCEL.ACTION')).toBeDefined();
    });

    it.each([
      ['without warehouse:write', fakeMovementDetail(), READ],
      ['for a movement of a sale', fakeMovementDetail({ origin: { kind: 'sale', saleId: 's', documentId: null } }), [...READ, 'warehouse:write']],
      ['for a canceled movement', fakeMovementDetail({ canceled: true }), [...READ, 'warehouse:write']],
      ['for a reversal', fakeMovementDetail({ reversalOf: 'm1' }), [...READ, 'warehouse:write']],
    ])('is not offered %s', async (_name, detail, permissions) => {
      const { button } = await cancelling(detail, permissions);
      expect(button('WAREHOUSE.CANCEL.ACTION')).toBeUndefined();
    });

    it('asks to confirm, cancels with the version read, tells the user and reads the movement again', async () => {
      const { button, view, root, text } = await cancelling(fakeMovementDetail({ operation: { id: 'o1', kind: 'adjustment' }, siblings: [fakeMovementRow({ id: 's1' })] }));
      button('WAREHOUSE.CANCEL.ACTION')!.click();
      await view();
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
      expect(text()).toContain('WAREHOUSE.CANCEL.OPERATION {"count":2}');
      button('WAREHOUSE.CANCEL.CONFIRM')!.click();
      await settle();
      const request = backend().expectOne(`${DETAIL}/cancellation`);
      expect(request.request.headers.get('If-Match')).toBe('"v1"');
      request.flush({ data: fakeMovementDetail({ canceled: true }) });
      await view();
      expect(root.querySelector('p.notice')?.textContent).toContain('WAREHOUSE.CANCEL.DONE');
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
      backend().expectOne(DETAIL).flush({ data: fakeMovementDetail({ canceled: true, cancellation: { at: '2026-12-05T08:00:00.000Z', userId: USER, reversalId: 'rev1' } }) }, { headers: { ETag: '"v2"' } });
      await view();
      expect(button('WAREHOUSE.CANCEL.ACTION')).toBeUndefined();
      expect(root.textContent).toContain('WAREHOUSE.DETAIL.CANCELED_AT');
    });

    it('reads the movement again when the dialog asks for it', async () => {
      const { button, view } = await cancelling();
      button('WAREHOUSE.CANCEL.ACTION')!.click();
      await view();
      button('WAREHOUSE.CANCEL.CONFIRM')!.click();
      await settle();
      backend().expectOne(`${DETAIL}/cancellation`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      backend().expectOne(DETAIL).flush({ data: fakeMovementDetail() }, { headers: { ETag: '"v2"' } });
      await view();
    });

    it('sends no If-Match when the detail came without a version', async () => {
      const ui = await render({ permissions: [...READ, 'warehouse:write'] });
      await ui.view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      backend().expectOne(DETAIL).flush({ data: fakeMovementDetail() });
      await ui.view();
      ui.button('WAREHOUSE.CANCEL.ACTION')!.click();
      await ui.view();
      ui.button('WAREHOUSE.CANCEL.CONFIRM')!.click();
      await settle();
      expect(backend().expectOne(`${DETAIL}/cancellation`).request.headers.has('If-Match')).toBe(false);
    });
  });
});
