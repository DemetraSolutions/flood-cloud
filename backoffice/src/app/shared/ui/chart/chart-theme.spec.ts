import { readChartTheme, resolveColor } from './chart-theme';

const TOKENS = [
  '--color-text',
  '--color-text-muted',
  '--color-border',
  '--color-surface',
  '--color-primary',
  '--color-primary-soft',
  '--chart-1',
  '--chart-2',
  '--chart-3',
  '--chart-4',
  '--chart-5',
  '--chart-6',
];

afterEach(() => {
  vi.restoreAllMocks();
  for (const token of TOKENS) {
    document.documentElement.style.removeProperty(token);
  }
  document.documentElement.style.removeProperty('font-family');
});

/** A fake 2D context that "converts" any color to a fixed pixel. */
function stubCanvas(pixel: number[] | null, alpha = 255) {
  const context =
    pixel === null
      ? null
      : {
          fillStyle: '',
          fillRect: vi.fn(),
          getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([...pixel, alpha]) })),
        };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  return { context, spy };
}

describe('resolveColor', () => {
  it.each(['#ff0000', 'rgb(1, 2, 3)', 'RGBA(1, 2, 3, 0.5)', 'hsl(10 20% 30%)'])(
    'returns %s as it is, without a canvas',
    (css) => {
      const { spy } = stubCanvas([0, 0, 0]);
      expect(resolveColor(css, document)).toBe(css);
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it('converts an oklch color painting it on a canvas', () => {
    const { context, spy } = stubCanvas([12, 34, 56]);
    expect(resolveColor('oklch(0.5 0.1 200)', document)).toBe('rgb(12, 34, 56)');
    expect(spy).toHaveBeenCalledWith('2d', { willReadFrequently: true });
    expect(context!.fillStyle).toBe('oklch(0.5 0.1 200)');
    expect(context!.fillRect).toHaveBeenCalledWith(0, 0, 1, 1);
    expect(context!.getImageData).toHaveBeenCalledWith(0, 0, 1, 1);
  });

  it('keeps the alpha of a translucent color as rgba', () => {
    stubCanvas([255, 255, 255], 26);
    expect(resolveColor('oklch(100% 0 0 / 0.1)', document)).toBe('rgba(255, 255, 255, 0.1)');
  });

  it('returns the value unchanged when there is no 2D canvas', () => {
    stubCanvas(null);
    expect(resolveColor('oklch(0.5 0.1 200)', document)).toBe('oklch(0.5 0.1 200)');
  });
});

/** Makes `getComputedStyle` report the given properties (jsdom does not resolve `font-family` reliably). */
function stubComputedStyle(properties: Record<string, string>) {
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    getPropertyValue: (name: string) => properties[name] ?? '',
  } as CSSStyleDeclaration);
}

describe('readChartTheme', () => {
  it('falls back to the defaults when no token is defined', () => {
    stubCanvas(null);
    stubComputedStyle({});
    const theme = readChartTheme(document.documentElement);
    expect(theme.text).toBe('#1a1f29');
    expect(theme.textMuted).toBe('#4a5160');
    expect(theme.border).toBe('#d9dde4');
    expect(theme.surface).toBe('#ffffff');
    expect(theme.heatHigh).toBe('#2457c5');
    expect(theme.heatLow).toBe('#e3ebfb');
    expect(theme.good).toBe('#2e7d4f');
    expect(theme.bad).toBe('#b03a2f');
    expect(theme.palette).toEqual([
      '#2457c5',
      '#b8651b',
      '#2e7d4f',
      '#b03a8f',
      '#1f7f8a',
      '#a8452f',
    ]);
    expect(theme.fontFamily).toBe('sans-serif');
  });

  it('reads the tokens and the font of the element', () => {
    stubCanvas(null);
    stubComputedStyle({
      '--color-text': '#010101',
      '--color-text-muted': '#020202',
      '--color-border': ' #030303 ',
      '--color-surface': '#040404',
      '--color-primary': '#050505',
      '--color-primary-soft': '#060606',
      '--color-success': '#070707',
      '--color-danger': '#080808',
      '--chart-1': '#111111',
      '--chart-6': '#666666',
      'font-family': ' Custom Font ',
    });
    const theme = readChartTheme(document.documentElement);
    expect(theme).toMatchObject({
      text: '#010101',
      textMuted: '#020202',
      border: '#030303',
      surface: '#040404',
      heatHigh: '#050505',
      heatLow: '#060606',
      good: '#070707',
      bad: '#080808',
      fontFamily: 'Custom Font',
    });
    expect(theme.palette[0]).toBe('#111111');
    expect(theme.palette[1]).toBe('#b8651b');
    expect(theme.palette[5]).toBe('#666666');
  });

  it('reads a custom property set on the document', () => {
    stubCanvas(null);
    document.documentElement.style.setProperty('--color-text', '#123456');
    expect(readChartTheme(document.documentElement).text).toBe('#123456');
  });

  it('resolves OKLCH tokens through the canvas', () => {
    stubCanvas([9, 8, 7]);
    stubComputedStyle({ '--chart-2': 'oklch(0.6 0.1 40)' });
    expect(readChartTheme(document.documentElement).palette[1]).toBe('rgb(9, 8, 7)');
  });
});
