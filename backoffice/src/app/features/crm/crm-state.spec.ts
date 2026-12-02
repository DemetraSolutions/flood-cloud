import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsProgress } from '../stats/stats-stream';
import { CrmState } from './crm-state';

@Component({
  imports: [CrmState],
  template: `
    <fc-crm-state
      [errorMessage]="errorMessage()"
      [requestId]="requestId()"
      [loading]="loading()"
      [progress]="progress()"
      (retry)="retries = retries + 1"
      (cancel)="cancels = cancels + 1"
    >
      <p class="inside">content</p>
    </fc-crm-state>
  `,
})
class Host {
  readonly errorMessage = signal<string | null>(null);
  readonly requestId = signal<string | null>(null);
  readonly loading = signal(false);
  readonly progress = signal<StatsProgress | null>(null);
  retries = 0;
  cancels = 0;
}

function render() {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, host: fixture.componentInstance };
}

describe('CrmState', () => {
  it('shows the content, not busy, when nothing is going on', () => {
    const { root } = render();
    expect(root.querySelector('.inside')!.textContent).toBe('content');
    expect(root.querySelector('.content')!.getAttribute('aria-busy')).toBeNull();
    expect(root.querySelector('fc-stats-progress-bar')).toBeNull();
    expect(root.querySelector('fc-error-state')).toBeNull();
  });

  it('marks the content busy and shows the progress bar while it loads, with "Annulla"', () => {
    const { fixture, root, host } = render();
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('.content')!.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('.inside')).not.toBeNull();
    expect(root.querySelector('fc-stats-progress-bar')!.textContent).toContain(
      'STATS.PROGRESS.STARTING',
    );
    host.progress.set({ done: 1, total: 4 });
    fixture.detectChanges();
    expect(root.querySelector('fc-stats-progress-bar')!.textContent).toContain(
      'STATS.PROGRESS.BLOCK {"current":2,"total":4}',
    );
    root.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
    expect(host.cancels).toBe(1);
  });

  it('shows the failure in place of the content, with the request id and a retry', () => {
    const { fixture, root, host } = render();
    host.loading.set(true);
    host.errorMessage.set('Troppo pesante');
    host.requestId.set('req-9');
    fixture.detectChanges();
    expect(root.querySelector('.inside')).toBeNull();
    expect(root.querySelector('fc-stats-progress-bar')).toBeNull();
    const error = root.querySelector('fc-error-state')!;
    expect(error.textContent).toContain('ERRORS.GENERIC.TITLE');
    expect(error.textContent).toContain('Troppo pesante');
    expect(error.textContent).toContain('req-9');
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    expect(host.retries).toBe(1);
  });
});
