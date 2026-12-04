import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../i18n/i18n.service';
import { SessionService } from '../session/session.service';
import { SEARCH_APPLE_PLATFORM, SearchLauncher } from './search-launcher';
import { SearchTrigger } from './search-trigger';

function render(apple: boolean) {
  TestBed.configureTestingModule({
    providers: [
      { provide: SessionService, useValue: { status: signal('authenticated') } },
      { provide: SEARCH_APPLE_PLATFORM, useValue: apple },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => `[${key}]`);
  const fixture = TestBed.createComponent(SearchTrigger);
  fixture.detectChanges();
  return {
    button: (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button')!,
    launcher: TestBed.inject(SearchLauncher),
  };
}

describe('SearchTrigger', () => {
  it('is a labelled button that announces its dialog and its shortcut', () => {
    const { button } = render(false);
    expect(button.getAttribute('aria-label')).toBe('[SEARCH.BOX.OPEN]');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+K');
    expect(button.querySelector('.search-hint')?.textContent).toBe('Ctrl K');
  });

  it('shows the Cmd hint on Apple platforms', () => {
    const { button } = render(true);
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Meta+K');
    expect(button.querySelector('.search-hint')?.textContent).toBe('⌘ K');
  });

  it('opens the search when clicked', () => {
    const { button, launcher } = render(false);
    button.click();
    expect(launcher.isOpen()).toBe(true);
  });
});
