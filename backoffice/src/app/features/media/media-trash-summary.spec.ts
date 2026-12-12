import { TestBed } from '@angular/core/testing';
import { provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { I18nService } from '../../core/i18n/i18n.service';
import { MediaTrashSummary } from './media-trash-summary';
import { MediaTrashResult } from './media.types';

async function render(results: MediaTrashResult[], names = new Map<string, string>()) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(MediaTrashSummary);
  fixture.componentRef.setInput('results', results);
  fixture.componentRef.setInput('names', names);
  fixture.componentRef.setInput('open', true);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await settle();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('MediaTrashSummary', () => {
  it('counts what was trashed and lists the skipped images by reason, with their names', async () => {
    const { root } = await render(
      [
        { id: 'a', outcome: 'trashed' },
        { id: 'b', outcome: 'skipped', issue: 'forbidden' },
        { id: 'c', outcome: 'skipped', issue: 'alreadyTrashed' },
        { id: 'd', outcome: 'skipped', issue: 'conflict' },
        { id: 'e', outcome: 'skipped' },
        { id: 'f', outcome: 'skipped', issue: 'forbidden' },
      ],
      new Map([
        ['b', 'Logo'],
        ['c', 'Foto'],
      ]),
    );
    expect(root.textContent).toContain('MEDIA.SUMMARY.TRASHED {"count":1}');
    expect(root.textContent).toContain('MEDIA.SUMMARY.SKIPPED {"count":5}');
    const reasons = [...root.querySelectorAll('.reasons li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(reasons).toEqual([
      'MEDIA.TRASH_ISSUE.FORBIDDENLogo, f',
      'MEDIA.TRASH_ISSUE.ALREADY_TRASHEDFoto',
      'MEDIA.TRASH_ISSUE.CONFLICTd',
      'MEDIA.TRASH_ISSUE.NOT_FOUNDe',
    ]);
  });

  it('closes when the dialog is dismissed', async () => {
    const { root, fixture } = await render([{ id: 'a', outcome: 'trashed' }]);
    root.querySelector<HTMLDialogElement>('dialog')!.close();
    await settle();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('lists nothing skipped when everything went, and closes', async () => {
    const { root, fixture } = await render([{ id: 'a', outcome: 'trashed' }]);
    expect(root.querySelector('.reasons')).toBeNull();
    root.querySelector<HTMLButtonElement>('footer button')!.click();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
