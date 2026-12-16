import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { IntegratorStatusBadge } from './integrator-status-badge';
import { IntegratorStatus } from './integrator.types';

describe('IntegratorStatusBadge', () => {
  it.each([
    ['active', 'success'],
    ['suspended', 'warning'],
    ['revoked', 'danger'],
  ] as [IntegratorStatus, string][])('shows %s with the tone %s', async (status, tone) => {
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    const fixture = TestBed.createComponent(IntegratorStatusBadge);
    fixture.componentRef.setInput('status', status);
    await fixture.whenStable();
    const badge = (fixture.nativeElement as HTMLElement).querySelector('fc-status-badge')!;
    expect(badge.getAttribute('data-tone')).toBe(tone);
    expect(badge.textContent).toContain(`INTEGRATORS.STATUS.${status.toUpperCase()}`);
  });
});
