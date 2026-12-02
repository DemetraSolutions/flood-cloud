import { computed, inject, Service, signal } from '@angular/core';
import { ThemeService } from './theme.service';

/** The two palettes the interface can show. */
export type Scheme = 'light' | 'dark';

/**
 * The scheme the page is showing now: the choice of the user (see {@link ThemeService}) or, with
 * "automatic", the one the operating system asks for (`prefers-color-scheme`, followed live). It
 * exists for the code that cannot lean on CSS custom properties alone (a chart draws with the
 * resolved colors and has to redraw when the scheme changes).
 */
@Service()
export class ColorScheme {
  private readonly theme = inject(ThemeService);
  private readonly systemDark = signal(false);

  /** `light` or `dark`; it changes without a reload. */
  readonly scheme = computed<Scheme>(() => {
    const choice = this.theme.choice();
    if (choice === 'system') {
      return this.systemDark() ? 'dark' : 'light';
    }
    return choice;
  });

  constructor() {
    const query =
      typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    if (query !== null) {
      this.systemDark.set(query.matches);
      query.addEventListener('change', (event) => this.systemDark.set(event.matches));
    }
  }
}
