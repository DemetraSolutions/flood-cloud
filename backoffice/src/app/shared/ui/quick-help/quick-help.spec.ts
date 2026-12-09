import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { QUICK_HELP, QuickHelp } from '../../../core/help/quick-help';
import { I18nService } from '../../../core/i18n/i18n.service';
import { QuickHelpButton } from './quick-help';

@Component({
  imports: [QuickHelpButton],
  template: `<fc-quick-help [entryId]="id" />`,
})
class Host {
  id = 'trash';
}

const WRITABLE = QUICK_HELP as Record<string, QuickHelp>;

function render(id: string) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? `[${key}]` : `[${key}:${JSON.stringify(params)}]`,
  );
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.id = id;
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('QuickHelpButton', () => {
  afterEach(() => {
    delete WRITABLE['test-entry'];
  });

  it('is a "?" button named after the help, which opens the panel with the title and the text', () => {
    const { fixture, root } = render('trash');
    const button = root.querySelector<HTMLButtonElement>('button')!;
    expect(button.getAttribute('aria-label')).toBe('[HELP.TRIGGER:{"title":"[HELP.TRASH.TITLE]"}]');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    fixture.detectChanges();
    const panel = document.querySelector('.info-tooltip-panel')!;
    expect(panel.querySelector('.info-tooltip-title')?.textContent).toBe('[HELP.TRASH.TITLE]');
    expect(panel.textContent).toContain('[HELP.TRASH.P1]');
    expect(panel.textContent).toContain('[HELP.TRASH.P3]');
  });

  it('offers no link to the manual when the help names no chapter', () => {
    WRITABLE['test-entry'] = { titleKey: 'T.TITLE', bodyKeys: ['T.P1'] };
    const { fixture, root } = render('test-entry');
    root.querySelector('button')!.click();
    fixture.detectChanges();
    expect(document.querySelector('.info-tooltip-panel .manual-link')).toBeNull();
  });

  it('offers "Approfondisci nel manuale" with the chapter and section when the help has them', () => {
    WRITABLE['test-entry'] = {
      titleKey: 'T.TITLE',
      bodyKeys: ['T.P1'],
      manual: { chapter: 'cap', section: 'sez' },
    };
    const { fixture, root } = render('test-entry');
    root.querySelector('button')!.click();
    fixture.detectChanges();
    const link = document.querySelector<HTMLAnchorElement>('.manual-link a')!;
    expect(link.textContent).toBe('[HELP.MANUAL_LINK]');
    expect(link.getAttribute('href')).toBe('/manual/cap#sez');
  });

  it('links to the chapter alone when the help names no section', () => {
    WRITABLE['test-entry'] = {
      titleKey: 'T.TITLE',
      bodyKeys: ['T.P1'],
      manual: { chapter: 'cap' },
    };
    const { fixture, root } = render('test-entry');
    root.querySelector('button')!.click();
    fixture.detectChanges();
    expect(document.querySelector('.manual-link a')?.getAttribute('href')).toBe('/manual/cap');
  });

  it('renders nothing for an entry without a help', () => {
    const { root } = render('no-such-entry');
    expect(root.querySelector('button')).toBeNull();
  });
});
