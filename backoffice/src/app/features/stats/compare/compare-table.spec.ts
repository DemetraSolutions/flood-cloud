import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CompareTable } from './compare-table';
import { CompareLine } from './compare-views';

const LINE: CompareLine = {
  label: 'Vini',
  a: '10,00 €',
  b: '12,00 €',
  diff: { text: '+2,00 €', trend: 'up', tone: 'good' },
  pct: { text: '–', trend: 'flat', tone: 'none' },
};

function setup(lines: CompareLine[], loading = false) {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(CompareTable);
  fixture.componentRef.setInput('caption', 'Prodotti');
  fixture.componentRef.setInput('heading', 'Prodotto');
  fixture.componentRef.setInput('lines', lines);
  fixture.componentRef.setInput('loading', loading);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('CompareTable', () => {
  it('has the columns A, B, difference and percentage after the name', () => {
    const root = setup([LINE]);
    expect(
      [...root.querySelectorAll('th[scope=col]')].map((node) => node.textContent!.trim()),
    ).toEqual([
      'Prodotto',
      'STATS.COMPARE.A',
      'STATS.COMPARE.B',
      'STATS.COMPARE.DIFF',
      'STATS.COMPARE.PCT',
    ]);
    expect(root.querySelector('[role=region]')!.getAttribute('aria-label')).toBe('Prodotti');
  });

  it('marks the direction with a glyph and the sign, besides the tone', () => {
    const root = setup([LINE]);
    const [diff, pct] = root.querySelectorAll('.delta');
    expect(diff!.textContent!.replace(/\s+/g, ' ').trim()).toBe('▲ +2,00 €');
    expect(diff!.getAttribute('data-tone')).toBe('good');
    expect(diff!.querySelector('[aria-hidden=true]')).not.toBeNull();
    expect(pct!.textContent!.replace(/\s+/g, ' ').trim()).toBe('● –');
  });

  it('writes the other glyph of a fall', () => {
    const root = setup([{ ...LINE, diff: { text: '−2,00 €', trend: 'down', tone: 'bad' } }]);
    expect(root.querySelector('.delta')!.textContent).toContain('▼');
  });

  it('shows a skeleton while loading and an empty state without rows', () => {
    expect(setup([], true).querySelector('fc-skeleton')).not.toBeNull();
    expect(setup([]).querySelector('fc-empty-state')).not.toBeNull();
  });
});
