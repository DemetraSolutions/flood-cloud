import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { uniqueId } from '../../shared/ui/unique-id';
import { apiErrorOf } from '../profile/sessions';
import { ExportRoute, ExportSource, PRINT_PAGE, StatsExportApi } from './stats-export-api';
import { statsErrorKey } from './stats-query';
import { StatsFilters } from './stats-filters';
import { StatsProgressBar } from './stats-progress-bar';
import { StatsProgress } from './stats-stream';
import { StatsExportFormat } from './stats.types';

/** The formats of the menu, in order, with the key of their text. */
const FORMATS: readonly { readonly format: StatsExportFormat; readonly label: string }[] = [
  { format: 'csv', label: 'STATS.EXPORT.CSV' },
  { format: 'xlsx', label: 'STATS.EXPORT.XLSX' },
  { format: 'pdf', label: 'STATS.EXPORT.PDF' },
];

/**
 * The "Esporta" button of a page of the statistics: a menu with CSV, Excel and PDF (the file is
 * built by the server from the query of the page and the description of the report, and saved by
 * the browser) and "Stampa". Disabled while the page has nothing to export (`request` is `null`);
 * one export at a time, the button showing it is busy and a progress bar ("Elaborazione: blocco n
 * di m") with "Annulla" under it while the server works. A failure is shown as a toast, in the
 * words of {@link statsErrorKey}. It is a disclosure menu: Esc closes it and gives the focus back
 * to the button, so does leaving it. It is hidden when the page is printed. It must run below the
 * shell of the statistics, which provides {@link StatsFilters} (the group).
 *
 * @example
 * <fc-stats-export [request]="exportSource()" />
 */
@Component({
  selector: 'fc-stats-export',
  imports: [Button, StatsProgressBar, TPipe],
  templateUrl: './stats-export.html',
  styleUrl: './stats-export.css',
  host: {
    '(focusout)': 'onFocusOut($event)',
    '(keydown.escape)': 'onEscape($event)',
  },
})
export class StatsExport {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly trigger = viewChild.required('trigger', { read: ElementRef });
  private readonly api = inject(StatsExportApi);
  private readonly filters = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  private readonly print = inject(PRINT_PAGE);
  private readonly destroyRef = inject(DestroyRef);
  private running: { unsubscribe(): void } | null = null;

  /** What to export: the query of the page and the layout of the report; `null` while there is nothing yet. */
  readonly request = input<ExportSource | null>(null);
  /** Which export route reads it (the generic one, the advanced report's or the comparison's). */
  readonly route = input<ExportRoute>('export');

  protected readonly formats = FORMATS;
  protected readonly panelId = uniqueId('fc-stats-export');
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  /** How far the server is with the running export, `null` before its first line. */
  protected readonly progress = signal<StatsProgress | null>(null);
  protected readonly unavailable = computed(
    () => this.request() === null || this.filters.groupId() === null,
  );

  protected toggle(): void {
    this.open.update((value) => !value);
  }

  /** Exports in the format chosen; ignored while another export runs. */
  protected export(format: StatsExportFormat): void {
    const source = this.request();
    const groupId = this.filters.groupId();
    this.closeAndFocus();
    if (source === null || groupId === null || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.progress.set(null);
    this.running = this.api
      .download(groupId, { ...source, format }, this.route())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (progress) => this.progress.set(progress),
        error: (error: unknown) => {
          const failure = apiErrorOf(error);
          this.toast.error(
            this.i18n.t(failure === null ? 'ERRORS.GENERIC.MESSAGE' : statsErrorKey(failure)),
          );
          this.finish();
        },
        complete: () => this.finish(),
      });
  }

  /** Stops the running export (the request is cancelled, no file is saved). */
  protected cancel(): void {
    this.running?.unsubscribe();
    this.finish();
  }

  private finish(): void {
    this.running = null;
    this.busy.set(false);
    this.progress.set(null);
  }

  /** Opens the print dialog of the browser (the controls are hidden by the print styles). */
  protected printPage(): void {
    this.closeAndFocus();
    this.print();
  }

  protected onEscape(event: Event): void {
    if (this.open()) {
      event.stopPropagation();
      this.closeAndFocus();
    }
  }

  protected onFocusOut(event: FocusEvent): void {
    if (!this.host.nativeElement.contains(event.relatedTarget as Node | null)) {
      this.open.set(false);
    }
  }

  private closeAndFocus(): void {
    this.open.set(false);
    (this.trigger().nativeElement as HTMLElement).focus();
  }
}
