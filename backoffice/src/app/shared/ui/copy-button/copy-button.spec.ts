import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CopyButton } from './copy-button';

@Component({
  imports: [CopyButton],
  template: `<fc-copy-button
    [value]="value()"
    [label]="label()"
    (copied)="copies.set(copies() + 1)"
  />`,
})
class Host {
  readonly value = signal('claude mcp add');
  readonly label = signal<string | null>(null);
  readonly copies = signal(0);
}

function render() {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(Host);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const button = () => root.querySelector('button')!;
  const status = () => root.querySelector('[role=status]')!.textContent!.trim();
  const view = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, root, button, status, view };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('CopyButton', () => {
  it('shows "Copia" with an icon and a named button', async () => {
    const { button, status, view } = render();
    await view();
    expect(button().textContent).toContain('COMMON.COPY');
    expect(button().hasAttribute('aria-label')).toBe(false);
    expect(button().querySelector('.visually-hidden')).toBeNull();
    expect(button().querySelector('svg')).not.toBeNull();
    expect(status()).toBe('');
  });

  it('adds the context as hidden text after the visible one', async () => {
    const { fixture, button, view } = render();
    fixture.componentInstance.label.set('il comando');
    await view();
    expect(button().querySelector('.visually-hidden')?.textContent).toBe(' il comando');
    expect(button().textContent?.trim().startsWith('COMMON.COPY')).toBe(true);
    expect(button().hasAttribute('aria-label')).toBe(false);
  });

  it('copies the value, says so, emits and goes back after two seconds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { fixture, button, status, view } = render();
    await view();
    vi.useFakeTimers();
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('claude mcp add');
    expect(fixture.componentInstance.copies()).toBe(1);
    expect(button().textContent).toContain('COMMON.COPIED');
    expect(button().dataset['state']).toBe('done');
    expect(status()).toBe('COMMON.COPIED');
    await vi.advanceTimersByTimeAsync(2000);
    fixture.detectChanges();
    expect(button().textContent).toContain('COMMON.COPY');
    expect(button().textContent).not.toContain('COMMON.COPIED');
    expect(status()).toBe('');
  });

  it('restarts the feedback timer on a second copy', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { fixture, button, view } = render();
    await view();
    vi.useFakeTimers();
    button().click();
    await vi.advanceTimersByTimeAsync(1500);
    button().click();
    await vi.advanceTimersByTimeAsync(1500);
    fixture.detectChanges();
    expect(button().dataset['state']).toBe('done');
    await vi.advanceTimersByTimeAsync(500);
    fixture.detectChanges();
    expect(button().dataset['state']).toBe('idle');
  });

  it('states the failure visibly and does not emit', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const { fixture, button, status, view } = render();
    await view();
    vi.useFakeTimers();
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(fixture.componentInstance.copies()).toBe(0);
    expect(button().textContent).toContain('COMMON.COPY_FAILED');
    expect(button().dataset['state']).toBe('failed');
    expect(status()).toBe('COMMON.COPY_FAILED');
    await vi.advanceTimersByTimeAsync(2000);
    fixture.detectChanges();
    expect(button().dataset['state']).toBe('idle');
  });

  it('cancels the pending timer when destroyed', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { fixture, button, view } = render();
    await view();
    vi.useFakeTimers();
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    fixture.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
