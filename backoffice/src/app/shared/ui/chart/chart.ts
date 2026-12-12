import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { ColorScheme } from '../../../core/theme/color-scheme';
import { TPipe } from '../../../core/i18n/t-pipe';
import { EmptyState } from '../empty-state/empty-state';
import { ErrorState } from '../error-state/error-state';
import { Skeleton } from '../skeleton/skeleton';
import { uniqueId } from '../unique-id';
import { buildChartOption, signedText } from './chart-options';
import { CHART_RUNTIME, ChartInstance } from './chart-runtime';
import { readChartTheme } from './chart-theme';
import { ChartGuide, ChartKind, ChartSeries } from './chart.types';

/**
 * A chart (line, bars, horizontal bars, stacked shares, heat map, treemap, scatter, waterfall) over data that is already prepared: it
 * knows nothing of the domain. The drawing is done by ECharts, loaded on demand, in SVG.
 *
 * - **Theme.** Colors are read from the design tokens (`--color-*`, `--chart-1` … `--chart-6`) on
 *   the element itself, and the chart redraws when the scheme (light, dark, or the system's)
 *   changes, without a reload.
 * - **Size.** It follows its element (`ResizeObserver`); the height is an input.
 * - **Accessibility.** The drawing is an image with the `label` as its name, and the same numbers
 *   are in a table (always there for screen readers, shown on request with a button, which a page
 *   with a table of its own under the chart leaves out: `dataToggle`).
 * - **States.** `loading`, `error` (with a retry) and no data replace the drawing, as in the rest
 *   of the interface.
 *
 * ```html
 * <fc-chart kind="line" [categories]="days()" [series]="series()" [label]="'Venduto per giorno'"
 *   [format]="money" [loading]="query.isLoading()" [error]="query.errorMessage()" />
 * ```
 */
@Component({
  selector: 'fc-chart',
  imports: [EmptyState, ErrorState, Skeleton, TPipe],
  templateUrl: './chart.html',
  styleUrl: './chart.css',
})
export class Chart {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly loader = inject(CHART_RUNTIME);
  private readonly scheme = inject(ColorScheme);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');

  /** Kind of chart. */
  readonly kind = input.required<ChartKind>();
  /** Labels of the categories (already translated). */
  readonly categories = input.required<readonly string[]>();
  /** The series (already translated names). */
  readonly series = input.required<readonly ChartSeries[]>();
  /** What the chart shows, in a sentence: its accessible name and the caption of the data table. */
  readonly label = input.required<string>();
  /** Stacks the series of a line or bar chart. */
  readonly stacked = input(false);
  /** The values are counts: the value axis has no tick between two whole numbers. */
  readonly wholeNumbers = input(false);
  /** Formats a value for axes, tooltips and the data table. */
  readonly format = input<(value: number) => string>((value) => String(value));
  /** Reference lines across the drawing (thresholds, medians); they are not in the data table. */
  readonly guides = input<readonly ChartGuide[]>([]);
  /** The heading of the tooltip of each category of a line or bar chart (the day with its weekday), the category when `null`. */
  readonly titles = input<readonly string[] | null>(null);
  /**
   * Whether the table of the data can be opened with a button: `false` when the page already
   * shows the same numbers in a table of its own under the chart (the table stays for screen
   * readers).
   */
  readonly dataToggle = input(true);
  /** Height of the drawing (a CSS length). */
  readonly height = input('20rem');
  /** The data is being read. */
  readonly loading = input(false);
  /** Message of the failure to read the data (already translated), `null` when there is none. */
  readonly error = input<string | null>(null);
  /** Whether the error state offers a retry. */
  readonly retryable = input(true);
  /** Request id of the failure, for support. */
  readonly requestId = input<string | null>(null);
  /** The user asked to try again after an error. */
  readonly retry = output<void>();

  private readonly instance = signal<ChartInstance | null>(null);
  private destroyed = false;
  private observer: ResizeObserver | null = null;

  /** There is nothing to draw: no category, or no value anywhere. */
  protected readonly empty = computed(
    () =>
      this.categories().length === 0 ||
      this.series().every((series) => series.values.every((value) => value === null)),
  );
  /** Whether the drawing is shown (and not a state in its place). */
  protected readonly ready = computed(
    () => this.error() === null && !this.loading() && !this.empty(),
  );
  protected readonly tableId = uniqueId('fc-chart-data');
  /** Whether the table of the data is open for everybody (it is always there for screen readers). */
  protected readonly tableOpen = signal(false);
  /** Rows of the data table: one per category, each value written with the format of its series. */
  protected readonly rows = computed(() =>
    this.categories().map((category, index) => ({
      category,
      cells: this.series().map((series) => {
        const value = series.values[index] ?? null;
        if (value === null) {
          return '–';
        }
        const format = series.format ?? this.format();
        // The changes of a waterfall carry their sign; its two totals (first and last) do not.
        const change =
          this.kind() === 'waterfall' && index > 0 && index < this.categories().length - 1;
        const text = change ? signedText(value, format) : format(value);
        // A share is read with the amount it stands for.
        const amount = this.kind() === 'area-100' ? series.labels?.[index] : undefined;
        return amount === undefined ? text : `${text} (${amount})`;
      }),
    })),
  );

  private readonly mounted = afterNextRender(() => void this.start());
  private readonly drawn = effect(() => {
    const instance = this.instance();
    if (instance === null || !this.ready()) {
      return;
    }
    // The scheme is read only so that the chart redraws when it changes.
    void this.scheme.scheme();
    instance.setOption(
      buildChartOption({
        kind: this.kind(),
        data: { categories: this.categories(), series: this.series() },
        stacked: this.stacked(),
        wholeNumbers: this.wholeNumbers(),
        format: this.format(),
        guides: this.guides(),
        ...(this.titles() === null ? {} : { titles: this.titles()! }),
        animate: !prefersReducedMotion(),
        theme: readChartTheme(this.host.nativeElement),
      }),
    );
  });
  private readonly cleanup = inject(DestroyRef).onDestroy(() => {
    this.destroyed = true;
    this.observer?.disconnect();
    this.instance()?.dispose();
  });

  protected toggleTable(): void {
    this.tableOpen.update((open) => !open);
  }

  /** Loads the chart library and creates the chart, then follows the size of the element. */
  private async start(): Promise<void> {
    const runtime = await this.loader();
    if (this.destroyed) {
      return;
    }
    const element = this.canvas().nativeElement;
    const instance = runtime.create(element);
    this.observer = new ResizeObserver(() => instance.resize());
    this.observer.observe(element);
    this.instance.set(instance);
  }
}

/** Whether the user asked for less motion. */
function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
