import { TestBed } from '@angular/core/testing';
import { echoTranslations } from '../../../testing/document-editor';
import { fakeResetJob } from '../../../testing/warehouse-reset';
import { I18nService } from '../../core/i18n/i18n.service';
import { ResetProgress } from './reset-progress';
import { ResetJob } from './reset.types';

function render(job: ResetJob) {
  TestBed.configureTestingModule({});
  echoTranslations();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const fixture = TestBed.createComponent(ResetProgress);
  fixture.componentRef.setInput('job', job);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { root, bar: () => root.querySelector('progress'), text: () => root.textContent ?? '' };
}

describe('ResetProgress', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the phase, a determinate bar and the counts with their estimates', () => {
    const { root, bar, text } = render(fakeResetJob());
    expect(text()).toContain('WAREHOUSE.RESET.PHASE.MOVEMENTS');
    expect(bar()?.getAttribute('value')).toBe('20');
    expect(bar()?.getAttribute('aria-label')).toBe('WAREHOUSE.RESET.PHASE.MOVEMENTS');
    expect(text()).toContain('WAREHOUSE.RESET.PERCENT');
    expect(text()).toContain('WAREHOUSE.RESET.OF_ABOUT');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('PHASE.MOVEMENTS');
  });

  it('shows a determinate bar at zero', () => {
    const { bar } = render(fakeResetJob({ progress: { movementsDeleted: 0, movementsTotal: 10, productsProcessed: 0, productsTotal: null } }));
    expect(bar()?.getAttribute('value')).toBe('0');
  });

  it('shows an indeterminate bar without an estimate, and the bare count', () => {
    const { bar, text } = render(fakeResetJob({ state: 'queued', phase: 'queued', progress: { movementsDeleted: 3, movementsTotal: null, productsProcessed: 0, productsTotal: null } }));
    expect(bar()?.hasAttribute('value')).toBe(false);
    expect(text()).not.toContain('OF_ABOUT');
  });

  it('says it is over, with the time', () => {
    const { bar, text } = render(fakeResetJob({ state: 'completed', phase: 'done', finishedAt: '2026-12-09T10:05:00.000Z' }));
    expect(bar()).toBeNull();
    expect(text()).toContain('WAREHOUSE.RESET.COMPLETED');
    expect(text()).toContain('WAREHOUSE.RESET.STATE.COMPLETED');
  });

  it('says why it failed, in generic words', () => {
    const { root } = render(fakeResetJob({ state: 'failed', error: { code: 'inventoryOpen' } }));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('WAREHOUSE.RESET.ERROR_INVENTORY_OPEN');
  });

  it.each([
    ['featureDisabled', 'movements', 'WAREHOUSE.RESET.ERROR_FEATURE_DISABLED'],
    ['placeGone', 'movements', 'WAREHOUSE.RESET.ERROR_PLACE_GONE'],
    ['internal', 'stock', 'WAREHOUSE.RESET.ERROR_STOCK'],
    ['internal', 'movements', 'WAREHOUSE.RESET.ERROR_INTERNAL'],
  ])('explains the failure %s that stopped in the phase %s', (code, phase, key) => {
    const { root } = render(fakeResetJob({ state: 'failed', phase, error: { code } }));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(key);
  });
});
