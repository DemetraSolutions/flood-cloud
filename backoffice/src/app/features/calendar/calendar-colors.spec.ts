import {
  contrastRatio,
  DEFAULT_BACKGROUND,
  DEFAULT_TEXT,
  isHexColor,
  MIN_CONTRAST,
  readableColors,
} from './calendar-colors';

describe('calendar colors', () => {
  it('recognises #rrggbb colors only', () => {
    expect(isHexColor('#0D47A1')).toBe(true);
    expect(isHexColor('#ffffff')).toBe(true);
    expect(isHexColor('#fff')).toBe(false);
    expect(isHexColor('0D47A1')).toBe(false);
    expect(isHexColor('#GGGGGG')).toBe(false);
    expect(isHexColor(123456)).toBe(false);
  });

  it('computes the WCAG contrast ratio, in either order', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#336699', '#336699')).toBe(1);
    // Exercises both branches of the channel function (dark and light channels).
    expect(contrastRatio('#0A0A0A', '#F0F0F0')).toBeGreaterThan(MIN_CONTRAST);
  });

  it('keeps the chosen colors when the text is readable', () => {
    expect(readableColors('#0D47A1', '#FFFFFF')).toEqual({ background: '#0D47A1', text: '#FFFFFF' });
    expect(readableColors('#FFFFFF', '#000000')).toEqual({ background: '#FFFFFF', text: '#000000' });
  });

  it('replaces an unreadable text color with white or black', () => {
    expect(readableColors('#FFFFFF', '#FFFF00')).toEqual({ background: '#FFFFFF', text: '#000000' });
    expect(readableColors('#000000', '#111111')).toEqual({ background: '#000000', text: '#FFFFFF' });
  });

  it('falls back to the defaults for invalid colors', () => {
    expect(readableColors('red', 'blue')).toEqual({ background: DEFAULT_BACKGROUND, text: DEFAULT_TEXT });
    expect(readableColors('#FFFFFF', 'nope')).toEqual({ background: '#FFFFFF', text: '#000000' });
  });
});
