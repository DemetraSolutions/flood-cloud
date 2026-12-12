/**
 * Colors of the events of the calendar. The user chooses them, so the text on a background can be
 * unreadable: the screen uses the chosen text color only when it reaches the WCAG contrast of
 * normal text, otherwise white or black; the data is never changed.
 * @module
 */

/** Default background of an appointment (the one of the legacy calendar). */
export const DEFAULT_BACKGROUND = '#0D47A1';
/** Default background of a stackable appointment. */
export const STACKABLE_BACKGROUND = '#FF6F00';
/** Default text color. */
export const DEFAULT_TEXT = '#FFFFFF';
/** Lowest contrast ratio of normal text (WCAG 2.2 AA). */
export const MIN_CONTRAST = 4.5;

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Whether a text is a `#rrggbb` color.
 *
 * @param value Any value.
 */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

function channel(value: number): number {
  const unit = value / 255;
  return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance of a `#rrggbb` color. */
function luminance(color: string): number {
  const red = channel(parseInt(color.slice(1, 3), 16));
  const green = channel(parseInt(color.slice(3, 5), 16));
  const blue = channel(parseInt(color.slice(5, 7), 16));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * The WCAG contrast ratio of two colors.
 *
 * @param first A `#rrggbb` color.
 * @param second A `#rrggbb` color.
 * @returns From 1 to 21.
 */
export function contrastRatio(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The colors a block is drawn with. */
export interface BlockColors {
  readonly background: string;
  readonly text: string;
}

/**
 * The colors to draw an event with: the background as chosen (the default when it is not a valid
 * color) and the chosen text color when it is readable on it, otherwise white or black.
 *
 * @param background Background of the event.
 * @param text Text color of the event.
 */
export function readableColors(background: string, text: string): BlockColors {
  const bg = isHexColor(background) ? background : DEFAULT_BACKGROUND;
  const fg = isHexColor(text) ? text : DEFAULT_TEXT;
  if (contrastRatio(bg, fg) >= MIN_CONTRAST) {
    return { background: bg, text: fg };
  }
  const white = '#FFFFFF';
  const black = '#000000';
  return { background: bg, text: contrastRatio(bg, white) >= contrastRatio(bg, black) ? white : black };
}
