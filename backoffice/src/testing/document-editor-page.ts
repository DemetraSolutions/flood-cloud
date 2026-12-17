import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from './api';
import { emulateNativeDialog } from './dialog';
import { echoTranslations, fakePreview } from './document-editor';
import { fakeFeatureFlags } from './groups';
import { signIn } from './session';
import { AppConfig } from '../app/core/config/app-config';
import { ReferenceApi, ReferenceItem } from '../app/core/reference/reference-api';
import { SearchCombobox } from '../app/shared/ui/search-combobox/search-combobox';
import { ReferenceStore } from '../app/core/reference/reference-store';
import { Profile } from '../app/core/session/session.types';
import { DOCUMENT_KINDS, DocumentDetail } from '../app/features/documents/documents.types';
import { DocumentEditor, PREVIEW_DEBOUNCE_MS } from '../app/features/documents/editor/document-editor';
import { DocumentPreview, GroupTaxRate } from '../app/features/documents/editor/editor.types';
import { mockReferencePages } from './reference';
import { confirmLeaveGuard } from '../app/shared/util/leave-confirmation';

export const GROUP = '665f1c2e9b1d4a0012ab34a1';
export const COMPANY = '665f1c2e9b1d4a0012ab34c1';
export const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
export const PLACE = '665f1c2e9b1d4a0012ab34b3';
export const PLACE_2 = '665f1c2e9b1d4a0012ab34b4';
export const CONTACT = '665f1c2e9b1d4a0012ab34f1';
export const DOC = '665f1c2e9b1d4a0012ab3401';
export const DOC_2 = '665f1c2e9b1d4a0012ab3402';
export const NEW_DOC = '665f1c2e9b1d4a0012ab3499';
export const BASE = `${API}/v1/groups/${GROUP}`;
export const DOCS = `${BASE}/documents`;

/** Everything a user of the editor may do. */
export const EDITOR_PERMISSIONS = ['documents:read', 'documents:write', 'products:read', 'companies:read', 'places:read', 'groups:read'];

export const TAXES: GroupTaxRate[] = [
  { id: 't22', rate: 22, vatNature: null, description: 'Ordinaria' },
  { id: 't0', rate: 0, vatNature: 'N2.2', description: null },
  { id: 't4', rate: 4, vatNature: null, description: '' },
];

const routes: Route[] = DOCUMENT_KINDS.flatMap((kind) => [
  { path: `groups/:groupId/documents/${kind.slug}/new`, component: DocumentEditor, data: { kind: kind.slug }, canDeactivate: [confirmLeaveGuard] },
  { path: `groups/:groupId/documents/${kind.slug}/:documentId/edit`, component: DocumentEditor, data: { kind: kind.slug }, canDeactivate: [confirmLeaveGuard] },
  { path: `groups/:groupId/documents/${kind.slug}/:documentId`, children: [] },
  { path: `groups/:groupId/documents/${kind.slug}`, children: [] },
]);

/** How a test opens the editor. */
export interface EditorOptions {
  /** The type, by its slug (`invoices`). */
  slug?: string;
  /** `new`, or `<id>/edit`. */
  path?: string;
  query?: string;
  permissions?: string[];
  profile?: Partial<Profile>;
  /** The group has the warehouse module. */
  warehouse?: boolean;
  /** The group tracks the stock by lot and serial number. */
  stockTracking?: boolean;
  places?: ReferenceItem[];
  companies?: ReferenceItem[];
  /** The base URL of the API is not configured. */
  noApi?: boolean;
}

/** What the backend answers to the reads the editor makes while it opens. */
export interface Served {
  source?: DocumentDetail;
  /** The invoice a credit note being changed corrects, read by its id. */
  invoice?: DocumentDetail;
  /** The receipt or charge a summary invoice of sales starts from (`GET …/sales/{id}`). */
  sale?: object;
  /** Error code the read of the source fails with. */
  sourceError?: 'NOT_FOUND' | 'INTERNAL_ERROR';
  etag?: string | null;
  taxes?: GroupTaxRate[];
  /** The price lists of the group (`GET …/lookup/price-lists`). */
  priceLists?: { id: string; name: string; enabled: boolean }[];
  currencies?: { code: string }[];
  company?: object;
  place?: object;
  rules?: object[];
}

const BANKS = { invoiceNumbering: { values: [{ name: 'A' }, { name: 'B' }] }, bankAccounts: [{ iban: 'IT60X0542811101000000123456', name: 'Banca Uno' }, { iban: 'IT00', name: null }, { iban: 'IT01', name: '' }] };

/** Opens the editor on a route of the test application, with the reads of the references mocked. */
export async function renderEditor(options: EditorOptions = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  echoTranslations();
  const places = options.places ?? [
    { id: PLACE, name: 'Bar Centrale', companyId: COMPANY },
    { id: PLACE_2, name: 'Pub Nord', companyId: COMPANY_2 },
  ];
  const companies = options.companies ?? [
    { id: COMPANY, name: 'Azienda Uno' },
    { id: COMPANY_2, name: 'Azienda Due' },
  ];
  mockReferencePages(((_group, kind) => Promise.resolve({ data: kind === 'places' ? places : companies, page: { limit: 100, next: null } })) as ReferenceStore['page']);
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: [{ id: CONTACT, name: 'Mario Rossi' }], page: { limit: 25, next: null } });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? EDITOR_PERMISSIONS, groupFeatures: fakeFeatureFlags(false, { warehouse: options.warehouse === true, stockTracking: options.stockTracking === true }), ...options.profile });
  const harness = await RouterTestingHarness.create();
  const slug = options.slug ?? 'invoices';
  const url = `/groups/${GROUP}/documents/${slug}/${options.path ?? 'new'}${options.query === undefined ? '' : `?${options.query}`}`;
  await harness.navigateByUrl(url);
  const router = TestBed.inject(Router);
  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const view = async (): Promise<void> => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const page = () => harness.routeDebugElement!.componentInstance as DocumentEditor;
  /** The members of the page the template does not reach by their public name. */
  const internals = () => page() as unknown as Record<string, any>;

  const defaults: Served = { place: { storages: { items: [{ id: 's1', name: 'Magazzino' }] } }, rules: [{ id: 'r1', name: 'Scarico', type: 'unload' }, { id: 'r2', name: 'Carico', type: 'load' }] };
  let current: Served = defaults;
  /**
   * Answers the reads of the references and of the source document, until none is left. What it is
   * given is kept for the reads that follow a change of the form (another company, another store).
   */
  const serve = async (served?: Served): Promise<void> => {
    if (served !== undefined) {
      current = { ...defaults, ...served };
    }
    for (let round = 0; round < 4; round++) {
      await view();
      const pending = backend().match((r) => r.method === 'GET' && r.url.startsWith(BASE) && !r.url.includes('/products'));
      if (pending.length === 0) {
        return;
      }
      for (const read of pending) {
        const path = read.request.url.slice(BASE.length);
        if (path === '/lookup/currencies') {
          read.flush({ data: current.currencies ?? [{ code: 'EUR' }] });
        } else if (path === '/lookup/taxes') {
          read.flush({ data: current.taxes ?? TAXES });
        } else if (path === '/lookup/price-lists') {
          read.flush({ data: current.priceLists ?? [] });
        } else if (path.startsWith('/documents/')) {
          if (current.sourceError !== undefined) {
            read.flush(errorBody(current.sourceError), { status: current.sourceError === 'NOT_FOUND' ? 404 : 500, statusText: current.sourceError });
          } else {
            read.flush({ data: current.invoice !== undefined && path === `/documents/${current.invoice.id}` ? current.invoice : current.source }, { headers: current.etag === null ? {} : { ETag: current.etag ?? '"v7"' } });
          }
        } else if (path.startsWith('/sales/')) {
          if (current.sourceError !== undefined) {
            read.flush(errorBody(current.sourceError), { status: current.sourceError === 'NOT_FOUND' ? 404 : 500, statusText: current.sourceError });
          } else {
            read.flush({ data: current.sale });
          }
        } else if (path.startsWith('/companies/')) {
          read.flush({ data: current.company ?? BANKS });
        } else {
          read.flush({ data: path.startsWith('/places/') ? current.place! : current.rules! });
        }
      }
    }
  };

  const controls = (label: string): (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[] =>
    [...root().querySelectorAll('label')]
      .filter((element) => element.textContent?.trim() === label)
      .map((element) => root().querySelector<HTMLInputElement>(`#${element.htmlFor}`) as HTMLInputElement);
  const control = (label: string, at = 0) => {
    return controls(label)[at];
  };
  /** Types into a field (or chooses an option of a select) and lets the form react. */
  const type = async (label: string, value: string, at = 0): Promise<void> => {
    const field = control(label, at);
    field.value = value;
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    await serve();
  };
  const check = async (label: string, on: boolean, at = 0): Promise<void> => {
    const field = control(label, at) as HTMLInputElement;
    field.checked = on;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await serve();
  };
  const buttonOf = (text: string, at = 0): HTMLButtonElement => {
    return [...root().querySelectorAll<HTMLButtonElement>('button')].filter((button) => button.textContent?.trim() === text)[at];
  };
  const click = async (text: string, at = 0): Promise<void> => {
    buttonOf(text, at).click();
    await serve();
  };
  /** Submits the form of the page, as the browser does. */
  const submit = async (): Promise<void> => {
    root().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  /** Leaves every field of the form, as the user does by moving on: what is wrong shows. */
  const blurAll = async (): Promise<void> => {
    root().querySelectorAll('input, select, textarea').forEach((element) => element.dispatchEvent(new Event('blur')));
    await view();
  };
  const text = (): string => root().textContent!.replace(/\s+/g, ' ');
  const errors = (): string[] => [...root().querySelectorAll('.error span')].map((element) => element.textContent!.trim());
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  /** Lets the pause after the last change go by and returns the request of the preview, if one was asked. */
  const previewRequest = async () => {
    await wait(PREVIEW_DEBOUNCE_MS + 60);
    await view();
    return backend().expectOne((r) => r.method === 'POST' && r.url === `${DOCS}/preview`);
  };
  /** Answers the next preview and shows the answer. */
  const previewAnswer = async (preview: DocumentPreview = fakePreview()) => {
    const request = await previewRequest();
    request.flush({ data: preview });
    await view();
    return request;
  };
  /** The search comboboxes of the page (the customer, then one for each line of the catalog). */
  const combos = (): SearchCombobox[] => harness.routeDebugElement!.queryAll(By.directive(SearchCombobox)).map((element) => element.componentInstance as SearchCombobox);
  const noPreview = () => backend().match(`${DOCS}/preview`);
  return { harness, router, root, blurAll, view, page, internals, serve, control, controls, type, check, buttonOf, click, submit, text, errors, wait, previewRequest, previewAnswer, noPreview, combos, lookup, url };
}
