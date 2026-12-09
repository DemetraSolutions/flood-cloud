import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SessionService } from '../session/session.service';
import { isApplePlatform, SEARCH_APPLE_PLATFORM, SearchLauncher } from './search-launcher';

function setup(apple = false, status = 'authenticated') {
  const sessionStatus = signal(status);
  TestBed.configureTestingModule({
    providers: [
      { provide: SessionService, useValue: { status: sessionStatus } },
      { provide: SEARCH_APPLE_PLATFORM, useValue: apple },
    ],
  });
  return { launcher: TestBed.inject(SearchLauncher), status: sessionStatus };
}

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', { cancelable: true, key: 'k', ...init });
}

describe('isApplePlatform', () => {
  it('reads the user agent data first, then the platform', () => {
    expect(isApplePlatform({ userAgentData: { platform: 'macOS' }, platform: 'Win32' })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe(
      false,
    );
    expect(isApplePlatform({ platform: 'MacIntel' })).toBe(true);
    expect(isApplePlatform({ platform: 'iPhone' })).toBe(true);
    expect(isApplePlatform({ platform: 'Linux x86_64' })).toBe(false);
    expect(isApplePlatform({ userAgentData: {} })).toBe(false);
    expect(isApplePlatform({})).toBe(false);
  });

  it('is detected from the real navigator by default', () => {
    TestBed.configureTestingModule({});
    expect(TestBed.inject(SEARCH_APPLE_PLATFORM)).toBe(isApplePlatform(navigator));
  });
});

describe('SearchLauncher', () => {
  it('shows the hint and the shortcut of the platform', () => {
    expect(setup(false).launcher.hint).toBe('Ctrl K');
    expect(TestBed.inject(SearchLauncher).keyShortcuts).toBe('Control+K');
    TestBed.resetTestingModule();
    const apple = setup(true).launcher;
    expect(apple.hint).toBe('⌘ K');
    expect(apple.keyShortcuts).toBe('Meta+K');
  });

  it('opens, closes and asks an open panel to take the focus back', () => {
    const { launcher } = setup();
    launcher.open();
    expect(launcher.isOpen()).toBe(true);
    expect(launcher.focusRequests()).toBe(0);
    launcher.open();
    expect(launcher.isOpen()).toBe(true);
    expect(launcher.focusRequests()).toBe(1);
    launcher.close();
    expect(launcher.isOpen()).toBe(false);
  });

  it('does not open without a full session', () => {
    const { launcher } = setup(false, 'passwordChangeRequired');
    launcher.open();
    expect(launcher.isOpen()).toBe(false);
  });

  it('closes when the session ends and does not reopen by itself at the next sign-in', () => {
    const { launcher, status } = setup();
    launcher.open();
    TestBed.tick();
    expect(launcher.isOpen()).toBe(true);
    status.set('anonymous');
    TestBed.tick();
    expect(launcher.isOpen()).toBe(false);
    status.set('authenticated');
    TestBed.tick();
    expect(launcher.isOpen()).toBe(false);
  });

  it('takes Ctrl+K on other platforms, and only that', () => {
    const { launcher } = setup(false);
    const taken = key({ ctrlKey: true });
    expect(launcher.handleShortcut(taken)).toBe(true);
    expect(taken.defaultPrevented).toBe(true);
    expect(launcher.isOpen()).toBe(true);
    launcher.close();
    expect(launcher.handleShortcut(key({ ctrlKey: true, key: 'K' }))).toBe(true);
    launcher.close();
    for (const init of [
      { metaKey: true },
      { ctrlKey: true, metaKey: true },
      { ctrlKey: true, altKey: true },
      { ctrlKey: true, shiftKey: true },
      { ctrlKey: true, key: 'j' },
      {},
    ]) {
      const event = key(init);
      expect(launcher.handleShortcut(event)).toBe(false);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(launcher.isOpen()).toBe(false);
  });

  it('takes Cmd+K on Apple platforms and leaves Ctrl+K to the browser', () => {
    const { launcher } = setup(true);
    expect(launcher.handleShortcut(key({ ctrlKey: true }))).toBe(false);
    expect(launcher.handleShortcut(key({ metaKey: true, ctrlKey: true }))).toBe(false);
    expect(launcher.handleShortcut(key({ metaKey: true }))).toBe(true);
    expect(launcher.isOpen()).toBe(true);
  });

  it('ignores the shortcut while composing text or over another open dialog', () => {
    const { launcher } = setup(false);
    const composing = key({ ctrlKey: true });
    Object.defineProperty(composing, 'isComposing', { value: true });
    expect(launcher.handleShortcut(composing)).toBe(false);
    expect(composing.defaultPrevented).toBe(false);

    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    document.body.append(other);
    const blocked = key({ ctrlKey: true });
    expect(launcher.handleShortcut(blocked)).toBe(false);
    expect(blocked.defaultPrevented).toBe(false);
    expect(launcher.isOpen()).toBe(false);
    other.remove();

    // The search panel itself does not count as another dialog.
    const panel = document.createElement('dialog');
    panel.setAttribute('open', '');
    panel.setAttribute('data-search-panel', '');
    document.body.append(panel);
    expect(launcher.handleShortcut(key({ ctrlKey: true }))).toBe(true);
    panel.remove();
  });

  it('ignores events without a key and the shortcut without a full session', () => {
    const { launcher } = setup();
    expect(launcher.handleShortcut(new Event('keydown') as KeyboardEvent)).toBe(false);
    TestBed.resetTestingModule();
    const blocked = setup(false, 'anonymous').launcher;
    const event = key({ ctrlKey: true });
    expect(blocked.handleShortcut(event)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });
});
