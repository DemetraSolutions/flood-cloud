import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BulkResult } from '../../bulk/bulk.types';
import { BulkReasons } from './bulk-reasons';

function render(results: BulkResult[], names?: ReadonlyMap<string, string>) {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(BulkReasons);
  fixture.componentRef.setInput('results', results);
  if (names !== undefined) {
    fixture.componentRef.setInput('names', names);
  }
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

afterEach(() => vi.restoreAllMocks());

describe('BulkReasons', () => {
  it('lists one line per reason with the names of the elements', () => {
    const root = render(
      [
        { id: '1', outcome: 'skipped', issue: 'forbidden' },
        { id: '2', outcome: 'skipped', issue: 'forbidden' },
        { id: '3', outcome: 'skipped', issue: 'conflict' },
        { id: '4', outcome: 'trashed' },
      ],
      new Map([['1', 'Uno']]),
    );
    const lines = [...root.querySelectorAll('li')].map((li) => [...li.children].map((c) => c.textContent?.trim()).join(' '));
    expect(lines).toEqual(['BULK.ISSUE.FORBIDDEN Uno, 2', 'BULK.ISSUE.CONFLICT 3']);
  });

  it('lists nothing when nothing was skipped (names default to none)', () => {
    expect(render([{ id: '1', outcome: 'trashed' }]).querySelectorAll('li')).toHaveLength(0);
  });
});
