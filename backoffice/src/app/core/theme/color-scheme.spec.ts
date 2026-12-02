import { TestBed } from '@angular/core/testing';
import { ColorScheme } from './color-scheme';
import { ThemeService } from './theme.service';

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A fake `matchMedia` whose single query can fire `change` events. */
function stubMatchMedia(matches: boolean) {
  const listeners: ((event: { matches: boolean }) => void)[] = [];
  const query = {
    matches,
    addEventListener: vi.fn((_type: string, listener: (event: { matches: boolean }) => void) => {
      listeners.push(listener);
    }),
  };
  const matchMediaFn = vi.fn(() => query);
  vi.stubGlobal('matchMedia', matchMediaFn);
  return {
    matchMediaFn,
    query,
    fire: (value: boolean) => listeners.forEach((l) => l({ matches: value })),
  };
}

describe('ColorScheme', () => {
  it('follows a forced choice', () => {
    stubMatchMedia(true);
    const theme = TestBed.inject(ThemeService);
    const scheme = TestBed.inject(ColorScheme);
    theme.select('light');
    expect(scheme.scheme()).toBe('light');
    theme.select('dark');
    expect(scheme.scheme()).toBe('dark');
  });

  it('uses the system preference with the system choice, light first', () => {
    const media = stubMatchMedia(false);
    const scheme = TestBed.inject(ColorScheme);
    expect(media.matchMediaFn).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(scheme.scheme()).toBe('light');
  });

  it('starts dark when the system is dark', () => {
    stubMatchMedia(true);
    expect(TestBed.inject(ColorScheme).scheme()).toBe('dark');
  });

  it('follows the system live without a reload', () => {
    const media = stubMatchMedia(false);
    const scheme = TestBed.inject(ColorScheme);
    expect(media.query.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    media.fire(true);
    expect(scheme.scheme()).toBe('dark');
    media.fire(false);
    expect(scheme.scheme()).toBe('light');
  });

  it('is light when matchMedia is not available', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(TestBed.inject(ColorScheme).scheme()).toBe('light');
  });
});
