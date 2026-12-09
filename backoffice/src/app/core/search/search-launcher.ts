import { effect, inject, InjectionToken, Service, signal } from '@angular/core';
import { SessionService } from '../session/session.service';

/** The part of `navigator` used to tell the platform apart. */
export interface PlatformSource {
  readonly platform?: string;
  readonly userAgentData?: { readonly platform?: string };
}

/**
 * Whether the keyboard follows the Apple convention (Cmd instead of Ctrl).
 *
 * @param source The `navigator` (or a stand-in).
 * @returns `true` on macOS, iOS and iPadOS.
 */
export function isApplePlatform(source: PlatformSource): boolean {
  const platform = source.userAgentData?.platform ?? source.platform ?? '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** Whether the shortcut of the global search is Cmd+K (`true`) or Ctrl+K; replaceable in tests. */
export const SEARCH_APPLE_PLATFORM = new InjectionToken<boolean>('SEARCH_APPLE_PLATFORM', {
  factory: () => isApplePlatform(navigator),
});

/**
 * Opening state and shortcut of the global search.
 *
 * It is deliberately tiny and knows nothing of the search index: the shell, loaded eagerly,
 * uses it for the trigger button and the Ctrl/Cmd+K shortcut, while the search panel and the
 * index behind it (which pulls in the page constants of the whole backoffice) are lazy-loaded.
 * Because the "open" request is a signal kept here, opening before the panel has loaded works:
 * the panel finds the request pending when it is created.
 */
@Service()
export class SearchLauncher {
  private readonly session = inject(SessionService);
  private readonly apple = inject(SEARCH_APPLE_PLATFORM);

  /** Visible hint of the shortcut, e.g. "Ctrl K". */
  readonly hint = this.apple ? '⌘ K' : 'Ctrl K';
  /** Value of `aria-keyshortcuts` for the trigger. */
  readonly keyShortcuts = this.apple ? 'Meta+K' : 'Control+K';
  /** Whether the search panel is requested open. */
  readonly isOpen = signal(false);
  /** Grows each time the open panel is asked to take the focus back into its field. */
  readonly focusRequests = signal(0);

  constructor() {
    // A user who signs out (or loses the session) leaves nothing open behind.
    effect(() => {
      if (this.session.status() !== 'authenticated') {
        this.isOpen.set(false);
      }
    });
  }

  /** Opens the panel, or asks it to focus its field when already open. Ignored when not signed in. */
  open(): void {
    if (this.session.status() !== 'authenticated') {
      return;
    }
    if (this.isOpen()) {
      this.focusRequests.update((count) => count + 1);
    } else {
      this.isOpen.set(true);
    }
  }

  /** Closes the panel. */
  close(): void {
    this.isOpen.set(false);
  }

  /**
   * Handles the global shortcut: Ctrl+K (Cmd+K on Apple platforms), nothing else. It is ignored
   * while the user is composing text (IME) and while another modal dialog is open.
   *
   * @param event A `keydown` event.
   * @returns `true` when it was the shortcut and it was taken (the default action is prevented).
   */
  handleShortcut(event: KeyboardEvent): boolean {
    const modifier = this.apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    // `key` can be missing on the synthetic events of some browser autofill features.
    if (!modifier || event.altKey || event.shiftKey || event.key?.toLowerCase() !== 'k') {
      return false;
    }
    // Not while an IME composes text, nor over another open dialog (the search panel is the
    // one marked `data-search-panel`): the shortcut must not pull the user out of it.
    if (event.isComposing || document.querySelector('dialog[open]:not([data-search-panel])')) {
      return false;
    }
    if (this.session.status() !== 'authenticated') {
      return false;
    }
    event.preventDefault();
    this.open();
    return true;
  }
}
