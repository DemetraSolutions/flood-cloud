import { TestBed } from '@angular/core/testing';
import { StatsValue } from './stats-value';

describe('StatsValue', () => {
  it('writes the value, or a dash that screen readers read as not available', async () => {
    const fixture = TestBed.createComponent(StatsValue);
    fixture.componentRef.setInput('text', '1.234,00 €');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toBe('1.234,00 €');
    fixture.componentRef.setInput('text', null);
    await fixture.whenStable();
    expect(root.querySelector('[aria-hidden="true"]')!.textContent).toBe('–');
    expect(root.querySelector('.visually-hidden')!.textContent).toContain(
      'STATS.CARD.NOT_AVAILABLE',
    );
  });
});
