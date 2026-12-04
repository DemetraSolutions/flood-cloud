import { Component, computed, input } from '@angular/core';

/** Width and height of the drawing (it scales with its box), and the margin kept free around the line. */
const WIDTH = 100;
const HEIGHT = 28;
const MARGIN = 2;

/** What is drawn: the path of the line and of the dashed reference, `null` for a series with no point. */
interface Drawing {
  readonly line: string | null;
  readonly reference: string | null;
}

/** A number of a path, with at most two decimals. */
function coordinate(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * A sparkline: the trend of a series as a small line with no axes, and optionally the reference
 * it is compared with, dashed. It is an image (`role="img"`) named by `label`, which must say what
 * the line is (the colors and the dashes are never the only cue). Both series share the scale and
 * the positions (the `n`-th value of each is at the same place), a `null` is a gap in the line, a
 * lone value is a dot. With no value at all nothing is drawn. Colors come from the design tokens,
 * so it follows the light and dark themes.
 *
 * @example
 * <fc-sparkline [values]="[3, 5, null, 8]" [reference]="[2, 4, 6, 7]" label="Incasso per giorno" />
 */
@Component({
  selector: 'fc-sparkline',
  templateUrl: './sparkline.html',
  styleUrl: './sparkline.css',
})
export class Sparkline {
  /** The series, one value per position (`null` where there is none). */
  readonly values = input.required<readonly (number | null)[]>();
  /** The series it is compared with, drawn dashed; none when `null`. */
  readonly reference = input<readonly (number | null)[] | null>(null);
  /** What the drawing shows, in a sentence (already translated): its accessible name. */
  readonly label = input.required<string>();

  protected readonly viewBox = `0 0 ${WIDTH} ${HEIGHT}`;

  protected readonly drawing = computed<Drawing | null>(() => {
    const values = this.values();
    const reference = this.reference();
    const known = [...values, ...(reference ?? [])].filter(
      (value): value is number => value !== null,
    );
    if (known.length === 0) {
      return null;
    }
    const low = Math.min(...known);
    const span = Math.max(...known) - low;
    const count = Math.max(values.length, reference?.length ?? 0);
    const x = (index: number) =>
      count === 1 ? WIDTH / 2 : MARGIN + (index / (count - 1)) * (WIDTH - 2 * MARGIN);
    const y = (value: number) =>
      span === 0 ? HEIGHT / 2 : HEIGHT - MARGIN - ((value - low) / span) * (HEIGHT - 2 * MARGIN);
    const path = (series: readonly (number | null)[]): string | null => {
      let text = '';
      let open = false;
      let drawn = false;
      series.forEach((value, index) => {
        if (value === null) {
          open = false;
          return;
        }
        const point = `${coordinate(x(index))} ${coordinate(y(value))}`;
        // A lone value is a zero-length segment: the round cap makes it a dot.
        text += `${open ? 'L' : 'M'}${point} `;
        if (!open) {
          text += `L${point} `;
        }
        open = true;
        drawn = true;
      });
      return drawn ? text.trim() : null;
    };
    return { line: path(values), reference: reference === null ? null : path(reference) };
  });
}
