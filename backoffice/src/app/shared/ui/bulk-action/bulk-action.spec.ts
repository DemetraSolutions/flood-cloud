import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../../testing/api';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BulkActionConfig, BulkItem } from '../../bulk/bulk.types';
import { ToastService } from '../toast/toast.service';
import { BulkAction } from './bulk-action';

const URL = '/v1/groups/g/things/bulk-trash';
const CONFIG: BulkActionConfig = { url: URL, limit: 2, text: 'THINGS.BULK.TRASH', okOutcome: 'trashed' };
const ITEMS: BulkItem[] = [
  { id: 'a', label: 'Alfa' },
  { id: 'b', label: 'Beta' },
];

function render(config: BulkActionConfig = CONFIG) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(BulkAction);
  fixture.componentRef.setInput('config', config);
  const done = vi.fn();
  fixture.componentInstance.done.subscribe(done);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const dialogs = () => [...root.querySelectorAll('dialog')];
  const open = () => dialogs().filter((d) => d.hasAttribute('open'));
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find((b) => b.textContent?.trim() === text)!;
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => `${t.kind}: ${t.message}`);
  const start = async (items: readonly BulkItem[] = ITEMS) => {
    fixture.componentInstance.start(items);
    await view();
  };
  return { fixture, root, view, open, button, toasts, start, done };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('BulkAction', () => {
  it('does nothing for an empty selection', async () => {
    const { open, start } = render();
    await start([]);
    expect(open()).toHaveLength(0);
  });

  it('asks for confirmation with the count and the label of the action', async () => {
    const { open, root, start, button } = render();
    await start();
    expect(open()).toHaveLength(1);
    expect(root.querySelector('dialog[open]')?.getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('dialog[open]')?.textContent).toContain('THINGS.BULK.TRASH.TITLE');
    expect(root.querySelector('dialog[open]')?.textContent).toContain('THINGS.BULK.TRASH.CONFIRM {"count":2}');
    expect(button('THINGS.BULK.TRASH.LABEL')).toBeTruthy();
  });

  it('shows the note only when the action has one, and the blocks only above the limit', async () => {
    const plain = render();
    await plain.start();
    expect(plain.root.textContent).not.toContain('THINGS.BULK.TRASH.NOTE');
    expect(plain.root.textContent).not.toContain('BULK.BLOCKS');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const noted = render({ ...CONFIG, note: true });
    await noted.start([...ITEMS, { id: 'c', label: 'Gamma' }]);
    expect(noted.root.querySelector('dialog[open]')?.textContent).toContain('THINGS.BULK.TRASH.NOTE');
    expect(noted.root.querySelector('dialog[open]')?.textContent).toContain(
      'BULK.BLOCKS {"count":3,"blocks":2,"limit":2}',
    );
  });

  it('cancels without calling the server', async () => {
    const { open, start, button, view } = render();
    await start();
    button('COMMON.CANCEL').click();
    await view();
    expect(open()).toHaveLength(0);
  });

  it('closes the confirmation with the button of the heading', async () => {
    const { open, root, start, view } = render();
    await start();
    root.querySelector<HTMLButtonElement>('dialog[open] header button')!.click();
    await view();
    expect(open()).toHaveLength(0);
  });

  it('closes the summary with the button of the heading', async () => {
    const { open, root, start, button, view } = render();
    await start();
    button('THINGS.BULK.TRASH.LABEL').click();
    await view();
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: { results: [{ id: 'a', outcome: 'skipped', issue: 'forbidden' }] } });
    await view();
    root.querySelector<HTMLButtonElement>('dialog[open] header button')!.click();
    await view();
    expect(open()).toHaveLength(0);
  });

  it('does everything: a toast, no summary, and tells the page', async () => {
    const { open, start, button, view, toasts, done } = render();
    await start();
    button('THINGS.BULK.TRASH.LABEL').click();
    await view();
    const request = backend().expectOne(`${API}${URL}`);
    expect(request.request.body).toEqual({ ids: ['a', 'b'] });
    request.flush({ data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'trashed' }] } });
    await view();
    expect(toasts()).toEqual(['success: THINGS.BULK.TRASH.DONE {"count":2}']);
    expect(open()).toHaveLength(0);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('opens the summary with the reasons when something was skipped', async () => {
    const { open, root, start, button, view, toasts, done } = render();
    await start();
    button('THINGS.BULK.TRASH.LABEL').click();
    await view();
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'skipped', issue: 'forbidden' }] } });
    await view();
    expect(toasts()).toEqual([]);
    expect(open()).toHaveLength(1);
    const summary = root.querySelector('dialog[open]')!;
    expect(summary.textContent).toContain('BULK.SUMMARY.SKIPPED {"count":1}');
    expect(summary.querySelector('li')?.textContent).toContain('Beta');
    expect(done).toHaveBeenCalledTimes(1);
    button('COMMON.CLOSE').click();
    await view();
    expect(open()).toHaveLength(0);
  });

  it('keeps what the first blocks did when a later one fails, and says the run stopped', async () => {
    const { open, root, start, button, view, done } = render();
    await start([...ITEMS, { id: 'c', label: 'Gamma' }]);
    button('THINGS.BULK.TRASH.LABEL').click();
    await view();
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'trashed' }] } });
    await view();
    backend().expectOne(`${API}${URL}`).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    await view();
    expect(open()).toHaveLength(1);
    expect(root.querySelector('dialog[open] [role="alert"]')?.textContent).toContain('BULK.SUMMARY.INTERRUPTED');
    expect(root.querySelector('dialog[open]')?.textContent).toContain('THINGS.BULK.TRASH.DONE {"count":2}');
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('does not tell the page when nothing was done', async () => {
    const { open, start, button, view, done } = render();
    await start();
    button('THINGS.BULK.TRASH.LABEL').click();
    await view();
    backend().expectOne(`${API}${URL}`).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    await view();
    expect(open()).toHaveLength(1);
    expect(done).not.toHaveBeenCalled();
  });

  it('blocks the confirmation while the run is going', async () => {
    const { start, button, view } = render();
    await start();
    button('THINGS.BULK.TRASH.LABEL').click();
    await view();
    expect(button('COMMON.CANCEL').disabled).toBe(true);
    backend().expectOne(`${API}${URL}`).flush({ data: { results: [] } });
    await view();
  });
});
