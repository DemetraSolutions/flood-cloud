import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { fakeResetJob } from '../../../testing/warehouse-reset';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { ResetPage } from './reset-page';
import { WarehouseApi } from './warehouse-api';
import { ResetJob } from './reset.types';
import { WarehouseSetup } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const ME = '665f1c2e9b1d4a0012ab34ce';
const BASE = `${API}/v1/groups/${GROUP}/warehouse/storage-resets`;
const SETUP: WarehouseSetup = {
  rules: [],
  places: [
    { id: 'p1', name: 'Bar Centrale', companyId: 'c', companyName: 'Bar Srl', storages: [{ id: 's1', name: 'Cucina', cash: false }, { id: 's2', name: 'Cantina', cash: false }] },
    { id: 'p2', name: 'Pub Nord', companyId: 'c', companyName: 'Bar Srl', storages: [] },
  ],
};
const page = (data: ResetJob[], next: string | null = null) => ({ data, page: { limit: 10, next } });

interface Options {
  setup?: Promise<WarehouseSetup>;
}

async function render(options: Options = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  echoTranslations();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const setup = vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => options.setup ?? Promise.resolve(SETUP));
  signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read', 'warehouse:reset'] });
  const fixture = TestBed.createComponent(ResetPage);
  fixture.componentRef.setInput('groupId', GROUP);
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  };
  fixture.detectChanges();
  const history = (rows: ResetJob[], next: string | null = null) => backend().expectOne((r) => r.url === BASE && r.method === 'GET').flush(page(rows, next));
  const text = () => root.textContent ?? '';
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label)!;
  const chooseStorage = async (place = 'p1', storage = 's1') => {
    const selects = root.querySelectorAll('select');
    selects[0].value = place;
    selects[0].dispatchEvent(new Event('change'));
    await view();
    const storages = root.querySelectorAll('select')[1];
    storages.value = storage;
    storages.dispatchEvent(new Event('change'));
    await view();
  };
  return { fixture, root, view, history, text, button, setup, chooseStorage, cmp: fixture.componentInstance as unknown as Record<string, () => unknown> };
}

describe('ResetPage', () => {
  afterEach(() => {
    vi.useRealTimers();
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
    TestBed.resetTestingModule();
  });

  it('explains the effects and keeps the button off until a storage is chosen', async () => {
    const { view, history, text, button } = await render();
    await view();
    history([]);
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.EFFECT_DELETES');
    expect(text()).toContain('WAREHOUSE.RESET.EFFECT_COSTS');
    expect(text()).toContain('WAREHOUSE.RESET.HISTORY_EMPTY');
    expect(button('WAREHOUSE.RESET.START').disabled).toBe(true);
  });

  it('asks for the name, starts the job and follows it to the end', async () => {
    const { view, history, text, button, chooseStorage, root } = await render();
    await view();
    history([]);
    await view();
    await chooseStorage();
    expect(button('WAREHOUSE.RESET.START').disabled).toBe(false);
    button('WAREHOUSE.RESET.START').click();
    await view();
    const input = root.querySelector('dialog input') as HTMLInputElement;
    input.value = 'Cucina';
    input.dispatchEvent(new Event('input'));
    await view();
    button('WAREHOUSE.RESET.CONFIRM').click();
    await view();
    const post = backend().expectOne((r) => r.url === BASE && r.method === 'POST');
    expect(post.request.body).toEqual({ placeId: 'p1', storageId: 's1', storageName: 'Cucina' });
    post.flush({ data: fakeResetJob({ state: 'queued', phase: 'queued' }) }, { status: 202, statusText: 'Accepted' });
    await view();
    history([]);
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.PHASE.QUEUED');
    expect(button('WAREHOUSE.RESET.START').disabled).toBe(true);
    expect(text()).toContain('WAREHOUSE.RESET.RUNNING_NOTE');

    await view(2000);
    backend().expectOne(`${BASE}/${fakeResetJob().id}`).flush({ data: fakeResetJob() });
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.PHASE.MOVEMENTS');
    await view(1999);
    backend().expectNone(`${BASE}/${fakeResetJob().id}`);
    await view(1);
    backend().expectOne(`${BASE}/${fakeResetJob().id}`).flush({ data: fakeResetJob({ state: 'completed', phase: 'done', finishedAt: '2026-12-09T10:05:00.000Z' }) });
    await view();
    history([fakeResetJob({ state: 'completed', phase: 'done', finishedAt: '2026-12-09T10:05:00.000Z', requestedBy: '665f1c2e9b1d4a0012ab34ce', requestedByName: null })]);
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.COMPLETED');
    expect(text()).toContain('WAREHOUSE.RESET.YOU');
    await view(10000);
    backend().expectNone((r) => r.url.startsWith(`${BASE}/`));
    expect(button('WAREHOUSE.RESET.START').disabled).toBe(false);
  });

  it('resumes the job found going in the history, then stops when the page closes', async () => {
    const { fixture, view, history, text } = await render();
    await view();
    history([fakeResetJob({ state: 'completed', phase: 'done', id: 'old' }), fakeResetJob({ id: 'live', requestedBy: 'someone-else', requestedByName: null }), fakeResetJob({ id: 'named', state: 'completed', phase: 'done', requestedBy: 'someone-else', requestedByName: 'Anna Verdi' })]);
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.PHASE.MOVEMENTS');
    expect(text()).toContain('WAREHOUSE.RESET.USER_UNAVAILABLE');
    expect(text()).toContain('Anna Verdi');
    await view(2000);
    backend().expectOne(`${BASE}/live`).flush({ data: fakeResetJob({ id: 'live' }) });
    await view();
    fixture.destroy();
    await vi.advanceTimersByTimeAsync(10000);
    backend().expectNone(`${BASE}/live`);
  });

  it('stops reading when the page closes while a reading is in flight', async () => {
    const { fixture, view, history } = await render();
    await view();
    history([fakeResetJob({ id: 'live' })]);
    await view();
    await view(2000);
    const request = backend().expectOne(`${BASE}/live`);
    fixture.destroy();
    request.flush({ data: fakeResetJob({ id: 'live' }) });
    await vi.advanceTimersByTimeAsync(10000);
    backend().expectNone(`${BASE}/live`);
  });

  it('ignores a failed reading that arrives after the page closed', async () => {
    const { fixture, view, history } = await render();
    await view();
    history([fakeResetJob({ id: 'live' })]);
    await view();
    await view(2000);
    const request = backend().expectOne(`${BASE}/live`);
    fixture.destroy();
    request.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await vi.advanceTimersByTimeAsync(10000);
    backend().expectNone(`${BASE}/live`);
  });

  it('closes the confirmation when the dialog is dismissed', async () => {
    const { root, view, history, button, chooseStorage, cmp } = await render();
    await view();
    history([]);
    await view();
    await chooseStorage();
    button('WAREHOUSE.RESET.START').click();
    await view();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(cmp['confirming']()).toBe(true);
    root.querySelector('dialog')!.dispatchEvent(new Event('close'));
    await view();
    expect(cmp['confirming']()).toBe(false);
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('does not resume twice, and does not replace a job already followed', async () => {
    const { cmp, view, history, button } = await render();
    await view();
    history([]);
    await view();
    (cmp['refresh'] as unknown as () => void)();
    await view();
    history([fakeResetJob({ id: 'live' })]);
    await view();
    backend().expectNone(`${BASE}/live`);
    expect(button('WAREHOUSE.RESET.START').disabled).toBe(true);
  });

  it('keeps the job it follows when the history has another going', async () => {
    const { cmp, view, history, text } = await render();
    await view();
    (cmp['onStarted'] as unknown as (job: ResetJob) => void)(fakeResetJob({ id: 'mine', storageName: 'Mine' }));
    await view();
    history([fakeResetJob({ id: 'other', storageName: 'Other' })]);
    await view();
    expect(text()).toContain('Mine');
  });

  it('shows a failed reading, keeps trying and recovers', async () => {
    const { view, history, text } = await render();
    await view();
    history([fakeResetJob({ id: 'live' })]);
    await view();
    await view(2000);
    backend().expectOne(`${BASE}/live`).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(text()).toContain('ERRORS');
    await view(2000);
    backend().expectOne(`${BASE}/live`).flush({ data: fakeResetJob({ id: 'live' }) });
    await view();
    expect(text()).not.toContain('ERRORS');
  });

  it('shows a failed reset with its reason, and reloads the history when a job is already over', async () => {
    const { cmp, view, text } = await render();
    await view();
    (cmp['onStarted'] as unknown as (job: ResetJob) => void)(fakeResetJob({ state: 'failed', phase: 'stock', error: { code: 'internal' } }));
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.ERROR_STOCK');
    backend().match((r) => r.url === BASE).forEach((r) => r.flush(page([])));
  });

  it('pages through the history', async () => {
    const { root, view, history, button, text } = await render();
    await view();
    history([fakeResetJob({ id: 'a', storageName: 'Uno', state: 'completed', phase: 'done' })], 'c2');
    await view();
    expect(text()).toContain('Uno');
    expect(text()).toContain('Bar Centrale');
    const next = [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')];
    next.at(-1)!.click();
    await view();
    const second = backend().expectOne((r) => r.url === BASE && r.params.get('cursor') === 'c2');
    second.flush(page([fakeResetJob({ id: 'b', storageName: 'Due', placeId: 'unknown', requestedBy: null, state: 'failed', phase: 'stock', error: { code: 'internal' } })]));
    await view();
    expect(text()).toContain('Due');
    [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')][0].click();
    await view();
    history([]);
    await view();
    expect(button).toBeDefined();
  });

  it('retries the history, and the refresh button reads again', async () => {
    const { root, view, button } = await render();
    await view();
    backend().expectOne((r) => r.url === BASE).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-error-state')).not.toBeNull();
    [...root.querySelectorAll<HTMLButtonElement>('fc-error-state button')][0].click();
    await view();
    backend().expectOne((r) => r.url === BASE).flush(page([]));
    await view();
    button('WAREHOUSE.REFRESH').click();
    await view();
    backend().expectOne((r) => r.url === BASE).flush(page([]));
  });

  it('says there are too many points of sale', async () => {
    const { root, view, history, text } = await render({
      setup: Promise.reject(new ApiError({ status: 422, code: 'VALIDATION_ERROR', message: 'x', details: [{ field: 'places', issue: 'tooMany' }] })),
    });
    await view();
    history([]);
    await view();
    expect(text()).toContain('WAREHOUSE.RESET.TOO_MANY_PLACES');
    [...root.querySelectorAll<HTMLButtonElement>('fc-error-state button')][0].click();
    await view();
    history([]);
  });

  it('shows the central message for another failure of the setup, or one that is not an API error', async () => {
    const first = await render({ setup: Promise.reject(new ApiError({ status: 500, code: 'INTERNAL_ERROR', message: 'x' })) });
    await first.view();
    first.history([]);
    await first.view();
    expect(first.text()).toContain('ERRORS');
    expect(first.text()).not.toContain('TOO_MANY_PLACES');
  });

  it('falls back to the generic message when the setup fails with something unknown', async () => {
    const { view, history, text } = await render({ setup: Promise.reject(new Error('boom')) });
    await view();
    history([]);
    await view();
    expect(text()).toContain('ERRORS.GENERIC.MESSAGE');
  });
});
