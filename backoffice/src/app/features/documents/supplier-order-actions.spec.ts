import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDocument, spyOnDownloads } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { DocumentDetail } from './documents.types';
import { SupplierOrderActions } from './supplier-order-actions';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const EXPORT = `${API}/v1/groups/${GROUP}/documents/${DOC}/logista-export`;

const order = (actions: { logistaExport?: boolean; stockLoad?: boolean } | null = { logistaExport: true, stockLoad: true }): DocumentDetail =>
  fakeDocument({ type: 'order', placeId: null, actions: actions === null ? null : { resend: false, edit: false, manual: false, ...actions } });

interface Options {
  document?: DocumentDetail;
  warehouse?: boolean;
  canWrite?: boolean;
}

function render(options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', permissions: ['documents:write'], groupFeatures: fakeFeatureFlags(false, { warehouse: options.warehouse ?? true }) });
  const fixture = TestBed.createComponent(SupplierOrderActions);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('document', options.document ?? order());
  set('etag', '"v1"');
  set('refreshing', false);
  set('canWrite', options.canWrite ?? true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const notices: string[] = [];
  const problems: (string | null)[] = [];
  let rereads = 0;
  fixture.componentInstance.notice.subscribe((value) => notices.push(value));
  fixture.componentInstance.problem.subscribe((value) => problems.push(value));
  fixture.componentInstance.reread.subscribe(() => rereads++);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const labels = () => [...root.querySelectorAll('button')].filter((b) => !b.closest('dialog')).map((b) => b.textContent?.trim());
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  return { fixture, root, notices, problems, rereads: () => rereads, view, labels, button };
}

describe('SupplierOrderActions', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('keeps its slot and stays out of the print', () => {
    const { root } = render();
    expect(root.getAttribute('data-slot')).toBe('supplier-order-actions');
    expect(root.classList.contains('no-print')).toBe(true);
  });

  it('offers both actions when the detail allows them', () => {
    expect(render().labels()).toEqual(['DOCUMENTS.ORDER.LOGISTA', 'DOCUMENTS.ORDER.LOAD']);
  });

  it('offers only what the detail allows', () => {
    const labelsOf = (options: Options) => {
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      return render(options).labels();
    };
    expect(labelsOf({ document: order({ logistaExport: false, stockLoad: true }) })).toEqual(['DOCUMENTS.ORDER.LOAD']);
    expect(labelsOf({ document: order({ logistaExport: true, stockLoad: false }) })).toEqual(['DOCUMENTS.ORDER.LOGISTA']);
    expect(labelsOf({ document: order(null) })).toEqual([]);
    expect(labelsOf({ document: order({}) })).toEqual([]);
  });

  it('offers nothing to who cannot write, and no load without the warehouse', () => {
    expect(render({ canWrite: false }).labels()).toEqual([]);
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    expect(render({ warehouse: false }).labels()).toEqual(['DOCUMENTS.ORDER.LOGISTA']);
  });

  it('opens the confirmation of the load', async () => {
    const { button, view, root } = render();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    button('DOCUMENTS.ORDER.LOAD').click();
    await view();
    backend().match((r) => r.url.includes('/warehouse-rules')).forEach((r) => r.flush({ data: [] }));
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  });

  it('announces the load and reads the order again', async () => {
    const { button, view, notices, rereads, root } = render();
    button('DOCUMENTS.ORDER.LOAD').click();
    await view();
    backend().match((r) => r.url.includes('/warehouse-rules')).forEach((r) => r.flush({ data: [] }));
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === 'DOCUMENTS.ORDER.LOAD_CONFIRM')!.click();
    await view();
    backend().expectOne(`${API}/v1/groups/${GROUP}/documents/${DOC}/stock-load`).flush({ data: {} });
    await view();
    expect(notices).toEqual(['DOCUMENTS.ORDER.LOAD_DONE']);
    expect(rereads()).toBe(1);
  });

  it('passes up the request to read the order again', async () => {
    const { button, view, notices, rereads, root } = render();
    button('DOCUMENTS.ORDER.LOAD').click();
    await view();
    backend().match((r) => r.url.includes('/warehouse-rules')).forEach((r) => r.flush({ data: [] }));
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === 'DOCUMENTS.ORDER.LOAD_CONFIRM')!.click();
    await view();
    backend().expectOne(`${API}/v1/groups/${GROUP}/documents/${DOC}/stock-load`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
    await view();
    expect(rereads()).toBe(1);
    expect(notices).toEqual([]);
  });

  describe('Logista export', () => {
    it('saves the file with the name the server gave and reads the order again', async () => {
      const files = spyOnDownloads();
      const { button, view, notices, problems, rereads } = render();
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      expect(button('DOCUMENTS.ORDER.EXPORTING').disabled).toBe(true);
      backend().expectOne(EXPORT).flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="order_7.xlsx"' } });
      await view();
      expect(files.names).toEqual(['order_7.xlsx']);
      expect(notices).toEqual(['DOCUMENTS.ORDER.EXPORTED']);
      expect(problems).toEqual([null]);
      expect(rereads()).toBe(1);
      expect(button('DOCUMENTS.ORDER.LOGISTA').disabled).toBe(false);
    });

    it('names the lines left out because they have no code, and uses a name of its own when the server gave none', async () => {
      const files = spyOnDownloads();
      const { button, view, notices } = render();
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      backend().expectOne(EXPORT).flush(new Blob(['x']), { headers: { 'X-Skipped-Lines': '2,4' } });
      await view();
      expect(files.names).toEqual(['order.xlsx']);
      expect(notices).toEqual(['DOCUMENTS.ORDER.EXPORTED_SKIPPED {"lines":"2, 4"}']);
    });

    it('does not start a second export while one runs', async () => {
      spyOnDownloads();
      const { fixture, button, view } = render();
      const component = fixture.componentInstance as unknown as { exportFile(): Promise<void> };
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await component.exportFile();
      backend().expectOne(EXPORT).flush(new Blob(['x']));
      await view();
    });

    it('says no line has a code when the server refuses the export', async () => {
      const { button, view, problems, rereads } = render();
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      backend().expectOne(EXPORT).flush(new Blob([JSON.stringify(errorBody('VALIDATION_ERROR', [{ field: 'lines.0.code', issue: 'required' }]))], { type: 'application/json' }), { status: 422, statusText: 'x' });
      await view();
      expect(problems).toEqual([null, 'DOCUMENTS.ORDER.NO_CODES']);
      expect(rereads()).toBe(0);
    });

    it('asks to read the order again when it changed meanwhile', async () => {
      const { button, view, problems, rereads } = render();
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      backend().expectOne(EXPORT).flush(new Blob([JSON.stringify(errorBody('PRECONDITION_FAILED'))], { type: 'application/json' }), { status: 412, statusText: 'x' });
      await view();
      expect(problems).toEqual([null, 'DOCUMENTS.ACTION.STALE']);
      expect(rereads()).toBe(1);
    });

    it('shows the central message of another failure without reading the order again', async () => {
      const { button, view, problems, rereads } = render();
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      backend().expectOne(EXPORT).flush(new Blob([JSON.stringify(errorBody('RATE_LIMITED'))], { type: 'application/json' }), { status: 429, statusText: 'x' });
      await view();
      expect(problems[1]).toEqual(expect.any(String));
      expect(rereads()).toBe(0);
    });
  });
});
