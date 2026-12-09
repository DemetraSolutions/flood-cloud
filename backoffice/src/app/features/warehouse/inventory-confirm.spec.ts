import { TestBed } from '@angular/core/testing';
import { settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { echoTranslations } from '../../../testing/document-editor';
import { fakeApiError } from '../../../testing/warehouse';
import { fakeSession } from '../../../testing/warehouse-inventory';
import { InventoryApi } from './inventory-api';
import { InventoryConfirm } from './inventory-confirm';
import { ConfirmationOutcome, InventorySession } from './inventory.types';
import { WriteFailure } from './warehouse-errors';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

interface Options {
  session?: InventorySession;
  etag?: string | null;
}

function render(options: Options = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  emulateNativeDialog();
  const outcome: ConfirmationOutcome = { session: fakeSession({ state: 'confirmed' }), etag: 'W/"v2"', finished: true };
  const confirm = vi.spyOn(TestBed.inject(InventoryApi), 'confirm').mockResolvedValue(outcome);
  const fixture = TestBed.createComponent(InventoryConfirm);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('session', options.session ?? fakeSession());
  fixture.componentRef.setInput('etag', options.etag === undefined ? 'W/"v1"' : options.etag);
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.componentRef.setInput('open', true);
  const done: ConfirmationOutcome[] = [];
  const failed: WriteFailure[] = [];
  fixture.componentInstance.done.subscribe((value) => done.push(value));
  fixture.componentInstance.failed.subscribe((value) => failed.push(value));
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await settle();
      fixture.detectChanges();
    }
  };
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().includes(text))!;
  const choose = async (value: string) => {
    const select = root.querySelector<HTMLSelectElement>('select')!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await view();
  };
  return { fixture, root, view, confirm, done, failed, button, choose, outcome };
}

describe('InventoryConfirm', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows what was counted and what the corrections are worth, with no choice made', async () => {
    const { root, view, button } = render();
    await view();
    const text = root.textContent!;
    expect(text).toContain('WAREHOUSE.INVENTORY.CONFIRM.TITLE');
    expect(text).toContain('12,50');
    expect(text).toContain('4,00');
    expect(root.querySelector<HTMLSelectElement>('select')!.value).toBe('');
    expect(button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').disabled).toBe(true);
  });

  it('shows dashes when the perimeter or the values are not known', async () => {
    const { root, view } = render({ session: fakeSession({ progress: { perimeter: null, counted: 3, withDifference: 0, increaseValue: null, decreaseValue: null } }) });
    await view();
    expect([...root.querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual(['3', '—', '0', '—', '—']);
  });

  it('shows dashes for a count the session does not carry', async () => {
    const { root, view } = render({ session: fakeSession({ progress: { ...fakeSession().progress, counted: null, withDifference: null } }) });
    await view();
    expect([...root.querySelectorAll('dd')].map((dd) => dd.textContent).slice(0, 3)).toEqual(['—', '—', '—']);
  });

  it('never shows a negative number of uncounted products', async () => {
    const { root, view } = render({ session: fakeSession({ progress: { ...fakeSession().progress, perimeter: 2, counted: 5 } }) });
    await view();
    expect(root.querySelectorAll('dd')[1].textContent).toBe('0');
  });

  it('confirms with the choice, the version and a key that stays the same on a retry', async () => {
    const { confirm, done, view, button, choose, outcome } = render();
    await view();
    await choose('keep');
    button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').click();
    await view();
    expect(confirm).toHaveBeenCalledWith(GROUP, fakeSession().id, 'keep', 'W/"v1"', expect.any(String));
    expect(done).toEqual([outcome]);
  });

  it('keeps the key on a retry after a failure and changes it after a success', async () => {
    const { confirm, failed, fixture, view, button, choose } = render();
    await view();
    await choose('zero');
    confirm.mockRejectedValueOnce(fakeApiError(0, 'NETWORK_ERROR'));
    button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').click();
    await view();
    expect(failed).toEqual([{ message: 'WAREHOUSE.INVENTORY.ERROR.UNCERTAIN', reread: true }]);
    expect(fixture.componentInstance.open()).toBe(false);
    fixture.componentRef.setInput('open', true);
    await view();
    button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').click();
    await view();
    expect(confirm.mock.calls[1][4]).toBe(confirm.mock.calls[0][4]);
    fixture.componentRef.setInput('open', true);
    await view();
    button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').click();
    await view();
    expect(confirm.mock.calls[2][4]).not.toBe(confirm.mock.calls[0][4]);
  });

  it('stays open with the choice made after a 429, says when to retry, and sends the same request again', async () => {
    const { confirm, failed, done, fixture, root, view, button, choose } = render();
    await view();
    await choose('zero');
    confirm.mockRejectedValueOnce(fakeApiError(429, 'RATE_LIMITED', [], 30));
    button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').click();
    await view();
    expect(failed).toEqual([]);
    expect(fixture.componentInstance.open()).toBe(true);
    expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.ERROR.RATE_LIMITED_WAIT');
    expect(root.querySelector<HTMLSelectElement>('select')!.value).toBe('zero');
    button('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM').click();
    await view();
    expect(confirm.mock.calls[1]).toEqual(confirm.mock.calls[0]);
    expect(done).toHaveLength(1);
    expect(root.querySelector('fc-form-error')).toBeNull();
  });

  it('resumes a failed session with the choice of the first confirmation, which cannot change', async () => {
    const session = fakeSession({
      state: 'failed',
      confirmation: { uncounted: 'zero', requestedBy: null, requestedAt: null, phase: 'counts', blocks: 1, movements: 2, differences: 3, skipped: 0, finishedAt: null, failures: 5, error: { code: 'internal' } },
    });
    const { root, view, button, confirm } = render({ session });
    await view();
    expect(root.textContent).toContain('WAREHOUSE.INVENTORY.CONFIRM.RESUME_TITLE');
    const select = root.querySelector<HTMLSelectElement>('select')!;
    expect(select.value).toBe('zero');
    expect(select.disabled).toBe(true);
    button('WAREHOUSE.INVENTORY.CONFIRM.RESUME').click();
    await view();
    expect(confirm).toHaveBeenCalledWith(GROUP, session.id, 'zero', 'W/"v1"', expect.any(String));
  });

  it('does not send without a choice, or twice at once', async () => {
    const { fixture, confirm, view, choose } = render();
    await view();
    await (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
    expect(confirm).not.toHaveBeenCalled();
    await choose('keep');
    let release: (value: ConfirmationOutcome) => void = () => undefined;
    confirm.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const page = fixture.componentInstance as unknown as { confirm(): Promise<void> };
    const first = page.confirm();
    await page.confirm();
    expect(confirm).toHaveBeenCalledTimes(1);
    release({ session: fakeSession(), etag: null, finished: false });
    await first;
  });

  it('goes back without sending', async () => {
    const { fixture, view, button, confirm } = render();
    await view();
    button('WAREHOUSE.INVENTORY.CONFIRM.GO_BACK').click();
    await view();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    fixture.componentInstance.open.set(true);
    await view();
    expect(fixture.nativeElement.querySelector('dialog').open).toBe(true);
    fixture.nativeElement.querySelector('dialog').dispatchEvent(new Event('close'));
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
