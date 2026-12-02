import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsProgressBar } from './stats-progress-bar';
import { StatsProgress } from './stats-stream';

function setup(progress: StatsProgress | null) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(StatsProgressBar);
  fixture.componentRef.setInput('progress', progress);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, bar: root.querySelector('progress')! };
}

describe('StatsProgressBar', () => {
  it('shows the block in course out of the total, with a determinate bar', () => {
    const { root, bar } = setup({ done: 3, total: 12 });
    expect(root.getAttribute('role')).toBe('status');
    expect(root.querySelector('.text')?.textContent).toBe(
      'STATS.PROGRESS.BLOCK {"current":4,"total":12}',
    );
    expect(bar.getAttribute('value')).toBe('3');
    expect(bar.getAttribute('max')).toBe('12');
    expect(bar.getAttribute('aria-label')).toBe('STATS.PROGRESS.LABEL');
  });

  it('never goes past the last block', () => {
    const { root } = setup({ done: 12, total: 12 });
    expect(root.querySelector('.text')?.textContent).toContain('"current":12');
  });

  it.each([null, { done: 0, total: 0 }])(
    'is indeterminate while the server has not said how many blocks there are (%o)',
    (progress) => {
      const { root, bar } = setup(progress);
      expect(root.querySelector('.text')?.textContent).toBe('STATS.PROGRESS.STARTING');
      expect(bar.hasAttribute('value')).toBe(false);
    },
  );

  it('emits cancel when "Annulla" is pressed', () => {
    const { fixture, root } = setup(null);
    const cancel = vi.fn();
    fixture.componentInstance.cancel.subscribe(cancel);
    const button = root.querySelector('button')!;
    expect(button.textContent).toContain('STATS.PROGRESS.CANCEL');
    button.click();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
