import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { planText } from './plan-text';

afterEach(() => vi.restoreAllMocks());

describe('planText', () => {
  it.each([
    ['basic', 'PLACES.PLAN.BASIC'],
    ['tgm-secondary', 'PLACES.PLAN.TGM_SECONDARY'],
    ['desk-secondary', 'PLACES.PLAN.DESK_SECONDARY'],
  ])('translates the known plan %s', (plan, key) => {
    const i18n = TestBed.inject(I18nService);
    vi.spyOn(i18n, 't').mockImplementation((k) => `t:${k}`);
    expect(planText(i18n, plan)).toBe(`t:${key}`);
  });

  it.each(['legacy-gold', ''])('shows an unknown plan as stored (%j)', (plan) => {
    const i18n = TestBed.inject(I18nService);
    const t = vi.spyOn(i18n, 't');
    expect(planText(i18n, plan)).toBe(plan);
    expect(t).not.toHaveBeenCalled();
  });
});
