import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { readableColors } from './calendar-colors';
import { customerName, timeRange } from './calendar-format';
import { GridBlock, MIN_BLOCK_MINUTES, Placed } from './calendar-layout';
import { DateString, MINUTES_PER_DAY, minutesOfDay, minutesToTime, snapMinutes } from './calendar-time';

/** A column of the time grid: a day of the day and week views, an operator in the staff view. */
export interface TimeGridColumn {
  /** Unique among the columns. */
  readonly key: string;
  readonly date: DateString;
  /** The heading of the column (already translated). */
  readonly heading: string;
  /** What goes under the heading, such as the name of a holiday (already translated). */
  readonly subheading: string | null;
  /** Whether the column is the day of today. */
  readonly today: boolean;
  /** The operator of the column in the staff view (`null` for the services nobody is assigned to); `undefined` in the other views. */
  readonly staffId: string | null | undefined;
  readonly blocks: readonly Placed<GridBlock>[];
}

/** A block dropped on a column. */
export interface BlockDrop {
  readonly block: GridBlock;
  readonly column: TimeGridColumn;
  /** Minutes from the midnight of the column where the top of the block now is, aligned to the step. */
  readonly minutes: number;
}

/** A click on an empty part of a column. */
export interface GridCreate {
  readonly date: DateString;
  /** Minutes from midnight, aligned to the step. */
  readonly minutes: number;
}

/** Step of the start of a new event when the point of sale has none, in minutes. */
const DEFAULT_STEP = 30;

/**
 * The day grid of the day, week and staff views: 24 hours down the page and one column for each
 * day (or operator). Items are placed by minute and sit side by side when they overlap; the line
 * of the current time crosses today's column. Items are the cells of an ARIA grid with arrow-key
 * movement (up and down in a column, left and right between columns, Home and End) and Enter to
 * open. Appointments can be dragged to another time or column when the user may modify the
 * calendar; the keyboard way to move one is the "Sposta" action of its card.
 */
@Component({
  selector: 'fc-calendar-time-grid',
  imports: [TPipe],
  templateUrl: './calendar-time-grid.html',
  styleUrl: './calendar-time-grid.css',
})
export class CalendarTimeGrid {
  private readonly i18n = inject(I18nService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Accessible name of the grid (already translated). */
  readonly label = input.required<string>();
  readonly columns = input.required<readonly TimeGridColumn[]>();
  /** Zone of the point of sale. */
  readonly timeZone = input.required<string>();
  /** The current time (ms), for the line of now. */
  readonly now = input.required<number>();
  /** Step of the start times of the point of sale, `null` when not set. */
  readonly stepMinutes = input<number | null>(null);
  /** Whether appointments can be dragged. */
  readonly canMove = input(false);
  /** The user opened an item. */
  readonly open = output<string>();
  /** The user clicked an empty part of a column. */
  readonly create = output<GridCreate>();
  /** The user dropped an appointment on a column. */
  readonly drop = output<BlockDrop>();

  protected readonly hours = Array.from({ length: 24 }, (_, hour) => minutesToTime(hour * 60));
  private readonly activeKey = signal<string | null>(null);
  private dragging: { block: GridBlock; grab: number } | null = null;

  /** The line of the current time, as a percentage of the height of a column. */
  protected readonly nowPercent = computed(
    () => (minutesOfDay(this.now(), this.timeZone()) / MINUTES_PER_DAY) * 100,
  );

  protected readonly template = computed(
    () => `var(--axis-width) repeat(${this.columns().length}, minmax(7.5rem, 1fr))`,
  );

  protected readonly cells = computed(() => {
    const zone = this.timeZone();
    const locale = this.i18n.locale();
    const first = this.columns().flatMap((column) => column.blocks)[0]?.key ?? null;
    const active = this.activeKey();
    const exists = this.columns().some((column) => column.blocks.some((block) => block.key === active));
    const tabbable = exists ? active : first;
    return this.columns().map((column) => ({
      column,
      blocks: column.blocks.map((block) => {
        const item = block.service ?? block.event;
        const colors = readableColors(item.backgroundColor, item.textColor);
        const title = block.service === null ? block.event.title : block.service.name;
        const customer = customerName(block.event.customer);
        const detail = block.service === null ? customer : block.event.title;
        const time = timeRange(Date.parse(item.start), Date.parse(item.end), zone, locale);
        const end = Math.max(block.endMin, block.startMin + MIN_BLOCK_MINUTES);
        return {
          block,
          title,
          detail,
          time,
          kind: block.event.kind,
          colors,
          tabbable: block.key === tabbable,
          draggable: block.event.kind === 'appointment',
          top: (block.startMin / MINUTES_PER_DAY) * 100,
          height: ((end - block.startMin) / MINUTES_PER_DAY) * 100,
          left: (block.lane / block.lanes) * 100,
          width: 100 / block.lanes,
        };
      }),
    }));
  });

  constructor() {
    afterNextRender(() => {
      const scroller = this.host.nativeElement.querySelector<HTMLElement>('.scroller')!;
      scroller.scrollTop = (scroller.scrollHeight * 7) / 24;
    });
  }

  protected ariaLabel(kindKey: string, time: string, title: string, detail: string): string {
    return [this.i18n.t(kindKey), time, title, detail].filter((part) => part !== '').join(', ');
  }

  protected onKeydown(event: KeyboardEvent, columnIndex: number, blockKey: string): void {
    const columns = this.columns();
    const blocks = [...columns[columnIndex]!.blocks].sort((a, b) => a.startMin - b.startMin || a.lane - b.lane);
    const index = blocks.findIndex((block) => block.key === blockKey);
    let target: GridBlock | undefined;
    switch (event.key) {
      case 'ArrowDown':
        target = blocks[index + 1];
        break;
      case 'ArrowUp':
        target = blocks[index - 1];
        break;
      case 'Home':
        target = blocks[0];
        break;
      case 'End':
        target = blocks[blocks.length - 1];
        break;
      case 'ArrowRight':
      case 'ArrowLeft':
        target = this.sideways(columnIndex, event.key === 'ArrowRight' ? 1 : -1, blocks[index]!.startMin);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (target !== undefined) {
      this.activeKey.set(target.key);
      this.host.nativeElement
        .querySelector<HTMLElement>(`[data-key="${CSS.escape(target.key)}"]`)
        ?.focus();
    }
  }

  /** The block of the next column that has any whose start is the closest to a time. */
  private sideways(columnIndex: number, step: 1 | -1, startMin: number): GridBlock | undefined {
    const columns = this.columns();
    for (let i = columnIndex + step; i >= 0 && i < columns.length; i += step) {
      const blocks = columns[i]!.blocks;
      if (blocks.length > 0) {
        return blocks.reduce((best, block) =>
          Math.abs(block.startMin - startMin) < Math.abs(best.startMin - startMin) ? block : best,
        );
      }
    }
    return undefined;
  }

  protected onFocus(key: string): void {
    this.activeKey.set(key);
  }

  /** A click on the empty part of a column creates something at that time. */
  protected onColumnClick(event: MouseEvent, column: TimeGridColumn): void {
    if (event.target !== event.currentTarget) {
      return;
    }
    this.create.emit({ date: column.date, minutes: this.floored(this.minutesAt(event)) });
  }

  protected onDragStart(event: DragEvent, block: GridBlock): void {
    const wrapper = event.currentTarget as HTMLElement;
    const columnRect = (wrapper.parentElement as HTMLElement).getBoundingClientRect();
    const blockRect = wrapper.getBoundingClientRect();
    this.dragging = {
      block,
      grab: ((event.clientY - blockRect.top) / columnRect.height) * MINUTES_PER_DAY,
    };
    event.dataTransfer?.setData('text/plain', block.key);
    if (event.dataTransfer !== null) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  protected onDragOver(event: DragEvent): void {
    if (this.dragging !== null) {
      event.preventDefault();
    }
  }

  protected onDragEnd(): void {
    this.dragging = null;
  }

  protected onDrop(event: DragEvent, column: TimeGridColumn): void {
    const dragging = this.dragging;
    if (dragging === null) {
      return;
    }
    event.preventDefault();
    this.dragging = null;
    const step = this.stepMinutes() ?? DEFAULT_STEP;
    const top = this.minutesAt(event) - dragging.grab;
    const minutes = Math.min(Math.max(snapMinutes(top, step), 0), MINUTES_PER_DAY - step);
    this.drop.emit({ block: dragging.block, column, minutes });
  }

  /** Minutes from midnight at the vertical position of a mouse event, inside its column. */
  private minutesAt(event: MouseEvent): number {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return ((event.clientY - rect.top) / rect.height) * MINUTES_PER_DAY;
  }

  /** The minutes aligned down to the step, inside the day. */
  private floored(minutes: number): number {
    const step = this.stepMinutes() ?? DEFAULT_STEP;
    const value = Math.floor(minutes / step) * step;
    return Math.min(Math.max(value, 0), MINUTES_PER_DAY - step);
  }
}
