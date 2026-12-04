import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { clockOf, LONG_WAIT_SECONDS, StatsExtractionStatus } from './stats-extraction-status';
import { StatsProgress } from './stats-stream';

async function setup(progress: StatsProgress | null, cancelled = false) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(StatsExtractionStatus);
  fixture.componentRef.setInput('progress', progress);
  fixture.componentRef.setInput('cancelled', cancelled);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const events = { cancel: 0, retry: 0 };
  fixture.componentInstance.cancel.subscribe(() => (events.cancel += 1));
  fixture.componentInstance.retry.subscribe(() => (events.retry += 1));
  return { fixture, root, events, settle: () => fixture.whenStable() };
}

describe('clockOf', () => {
  it('writes minutes and two-digit seconds', () => {
    expect(clockOf(0)).toBe('0:00');
    expect(clockOf(42)).toBe('0:42');
    expect(clockOf(125)).toBe('2:05');
  });
});

describe('StatsExtractionStatus', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
  afterEach(() => vi.useRealTimers());

  it('says the extraction runs, the blocks of the server and "Annulla"', async () => {
    const { root, events } = await setup({ done: 2, total: 5 });
    expect(root.querySelector('[role="status"]')!.textContent).toBe('STATS.EXTRACTION.WAITING');
    expect(root.querySelector('.clock')!.textContent).toBe('0:00');
    const bar = root.querySelector('progress')!;
    expect(bar.getAttribute('value')).toBe('2');
    expect(bar.getAttribute('max')).toBe('5');
    expect(bar.getAttribute('aria-label')).toBe('STATS.PROGRESS.LABEL');
    expect(root.querySelector('.blocks')!.textContent).toBe(
      'STATS.PROGRESS.BLOCK {"current":3,"total":5}',
    );
    expect(root.querySelector('.hint')).toBeNull();
    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(events.cancel).toBe(1);
  });

  it('has an indeterminate bar before the server says how many blocks there are', async () => {
    const { root } = await setup(null);
    expect(root.querySelector('progress')!.hasAttribute('value')).toBe(false);
    expect(root.querySelector('.blocks')).toBeNull();
  });

  it('counts the seconds and explains a long wait', async () => {
    const { root, settle } = await setup(null);
    vi.advanceTimersByTime((LONG_WAIT_SECONDS - 1) * 1000);
    await settle();
    expect(root.querySelector('.clock')!.textContent).toBe('0:04');
    expect(root.querySelector('.time .visually-hidden')!.textContent).toBe(
      'STATS.EXTRACTION.ELAPSED {"time":"0:04"}',
    );
    expect(root.querySelector('.hint')).toBeNull();
    vi.advanceTimersByTime(1000);
    await settle();
    expect(root.querySelector('.hint')!.textContent!.trim()).toBe('STATS.EXTRACTION.LONG_WAIT');
    expect(root.querySelector('.hint')!.getAttribute('role')).toBe('status');
  });

  it('says a cancelled extraction was cancelled, offers "Riprova" and starts the clock again', async () => {
    const { fixture, root, events, settle } = await setup(null, true);
    vi.advanceTimersByTime(3000);
    await settle();
    expect(root.querySelector('progress')).toBeNull();
    const cancelled = root.querySelector('.cancelled')!;
    expect(cancelled.getAttribute('role')).toBe('status');
    expect(cancelled.textContent).toContain('STATS.PROGRESS.CANCELLED');
    cancelled.querySelector<HTMLButtonElement>('button')!.click();
    expect(events.retry).toBe(1);
    fixture.componentRef.setInput('cancelled', false);
    await settle();
    expect(root.querySelector('.clock')!.textContent).toBe('0:00');
  });

  it('announces nothing when another status of the page already does', async () => {
    const { fixture, root, settle } = await setup(null);
    fixture.componentRef.setInput('announce', false);
    vi.advanceTimersByTime(LONG_WAIT_SECONDS * 1000);
    await settle();
    expect(root.querySelector('.hint')).not.toBeNull();
    expect(root.querySelector('[role="status"]')).toBeNull();
    fixture.componentRef.setInput('cancelled', true);
    await settle();
    expect(root.querySelector('.cancelled')!.hasAttribute('role')).toBe(false);
  });

  it('stops its clock when it is removed', async () => {
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { fixture } = await setup(null);
    fixture.destroy();
    expect(clear).toHaveBeenCalled();
  });
});
