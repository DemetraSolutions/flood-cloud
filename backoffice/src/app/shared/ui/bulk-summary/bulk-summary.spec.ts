import { TestBed } from '@angular/core/testing';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BulkResult } from '../../bulk/bulk.types';
import { BulkSummary } from './bulk-summary';

function render(results: BulkResult[], failure: string | null = null, names?: ReadonlyMap<string, string>) {
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(BulkSummary);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('results', results);
  set('okOutcome', 'trashed');
  set('text', 'THINGS.BULK.TRASH');
  set('failure', failure);
  set('open', true);
  if (names !== undefined) {
    set('names', names);
  }
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('BulkSummary', () => {
  it('counts the elements done and gives no reasons when nothing was skipped', () => {
    const { root } = render([{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'trashed' }]);
    expect(root.textContent).toContain('THINGS.BULK.TRASH.DONE {"count":2}');
    expect(root.textContent).not.toContain('BULK.SUMMARY.SKIPPED');
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('says how many were skipped with the reason of each', () => {
    const { root } = render(
      [
        { id: 'a', outcome: 'trashed' },
        { id: 'b', outcome: 'skipped', issue: 'forbidden' },
      ],
      null,
      new Map([['b', 'Bi']]),
    );
    expect(root.textContent).toContain('THINGS.BULK.TRASH.DONE {"count":1}');
    expect(root.textContent).toContain('BULK.SUMMARY.SKIPPED {"count":1}');
    expect(root.querySelector('li')?.textContent).toContain('Bi');
  });

  it('announces a run that stopped on a failure', () => {
    const { root } = render([{ id: 'a', outcome: 'trashed' }], 'Servizio non disponibile');
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'BULK.SUMMARY.INTERRUPTED Servizio non disponibile',
    );
  });

  it('closes with the button of the heading', () => {
    const { fixture, root } = render([{ id: 'a', outcome: 'trashed' }]);
    root.querySelector<HTMLButtonElement>('header button')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('closes with the close button', () => {
    const { fixture, root } = render([{ id: 'a', outcome: 'trashed' }]);
    [...root.querySelectorAll<HTMLButtonElement>('footer button')]
      .find((b) => b.textContent?.trim() === 'COMMON.CLOSE')!
      .click();
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
